import { Listeners } from "../storage/listeners.ts";
import {
  type EntryRead,
  holderMemory,
  strangerMemory,
  recipientPins,
  type Keyholder,
  type KeyProtection,
  maintain,
  mergeVaults,
  openersOf,
  parseVaultDoc,
  type MemberSigner,
  readEntry,
  resolveVault,
  settle,
  type VaultContext,
  type VaultDoc,
  writeEntry,
  type RecipientPinsSnapshot,
} from "@doriface/vault";
import { RevisionLedger } from "typevault/core";
import type { KeyValueStore } from "../storage/idb.ts";
import { syncVault, type VaultReplica, type VaultSync } from "./vault-sync.ts";

export const SONIOX_ENTRY = "soniox";
export const SONIOX_DEFAULTS = { model: "stt-rt-v6", baseUrl: "https://api.soniox.com" } as const;

export interface MeshMember {
  readonly mesh: string;
  /** signPubs of the current members, from this device's verified mesh records. */
  readonly members: ReadonlySet<string>;
  /** signPubs those records revoke. */
  readonly removed: ReadonlySet<string>;
  /** The signed mesh records `members` and `removed` were read from, for a keyholder that checks them itself. */
  readonly records: readonly unknown[];
  readonly self: MemberSigner;
}

/**
 * One membership's vault, taken from one selection: the key that signs for it and the machines that hold its copies
 * (review of #2890). Read separately, the two could name different meshes, and one mesh's signature would reach the other.
 */
export interface VaultScope {
  readonly member: MeshMember;
  readonly replicas: () => Promise<readonly VaultReplica[]>;
}

export interface MeshVaultDeps {
  /** This device's place in the selected machine's mesh, or undefined when it has none there. */
  readonly scope: () => Promise<VaultScope | undefined>;
  readonly key: () => Promise<Keyholder>;
  readonly storage: KeyValueStore;
  readonly now: () => string;
  /**
   * Hands the keyholder the records and the document a round works on before it may wrap anything (the desktop app's
   * main process, #2828); absent where the keyholder trusts the page.
   */
  readonly vouch?: (input: VaultVouch) => Promise<void>;
}

/** What the desktop keyholder checks before a round: the mesh, this member, its signed records and the merged document. */
export interface VaultVouch {
  readonly mesh: string;
  readonly self: string;
  readonly records: readonly unknown[];
  readonly doc: VaultDoc;
}

/** What Settings shows about the Soniox key: never the key itself. */
export type SonioxView =
  | { readonly kind: "none" }
  | { readonly kind: "locked" }
  | { readonly kind: "rolled-back" }
  /** A newer build sealed the vault; `kept`: dictation goes on with the key this device had (#3404). */
  | { readonly kind: "outdated"; readonly kept: boolean }
  | {
      readonly kind: "saved";
      readonly model: string;
      readonly baseUrl: string;
      readonly rev: number;
      /** How many member devices hold a key to it now. */
      readonly openers: number;
      /** A device that could open it was removed: the key should be replaced at Soniox. */
      readonly replace: boolean;
    };

export interface VaultMember {
  readonly signPub: string;
  readonly protection: KeyProtection;
  readonly self: boolean;
  readonly opens: boolean;
}

export interface MeshVaultSnapshot {
  /** `joining`: connected, while this device is not (yet) in the selected machine's mesh (`admission.ts` says why). */
  readonly phase: "loading" | "joining" | "offline" | "ready" | "failed";
  readonly message?: string;
  readonly soniox: SonioxView;
  readonly members: readonly VaultMember[];
  readonly protection: KeyProtection | undefined;
  /** Members whose new vault key waits for the owner to confirm it on a desktop; until then the old key is used. */
  readonly keyChangesWaiting: number;
}

export interface SonioxKey {
  readonly apiKey: string;
  readonly model: string;
  readonly baseUrl: string;
}

const LEDGER = "vault-ledger";
const HOLDERS = "vault-holders";
const STRANGERS = "vault-strangers";
const PINS = "vault-recipient-pins";
const LAST_OPEN = "vault-last-open";
const INITIAL: MeshVaultSnapshot = {
  phase: "loading",
  soniox: { kind: "none" },
  members: [],
  protection: undefined,
  keyChangesWaiting: 0,
};

function ledgerOf(value: unknown): Record<string, number> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((pair): pair is [string, number] => Number.isSafeInteger(pair[1])),
  );
}

function stringsOf(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
  );
}

function pinsOf(value: unknown): RecipientPinsSnapshot {
  if (typeof value !== "object" || value === null) return { pinned: {}, pending: {} };
  const record = value as Record<string, unknown>;
  return { pinned: stringsOf(record["pinned"]), pending: stringsOf(record["pending"]) };
}

function holdersOf(value: unknown): Record<string, string[]> {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([tier, holders]) =>
      Array.isArray(holders) ? [[tier, holders.filter((holder): holder is string => typeof holder === "string")]] : [],
    ),
  );
}

type OpenEntry = EntryRead & { readonly kind: "open" };

/** The last document this device opened, still encrypted, with the members it was read under. */
interface LastOpen {
  readonly mesh: string;
  readonly members: readonly string[];
  readonly doc: VaultDoc;
}

function lastOpenOf(value: unknown): LastOpen | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const mesh: unknown = Reflect.get(value, "mesh");
  const members: unknown = Reflect.get(value, "members");
  if (typeof mesh !== "string" || !Array.isArray(members)) return undefined;
  const named = members.filter((member): member is string => typeof member === "string");
  return { mesh, members: named, doc: parseVaultDoc(Reflect.get(value, "doc")) };
}

const text = (read: OpenEntry, field: string, fallback: string): string => {
  const value = read.payload.fields[field]?.value;
  return typeof value === "string" && value !== "" ? value : fallback;
};

/**
 * One round's own copy of the marks this device keeps of the vault. The round may start a generation; until a machine
 * stored it, keeping its marks would leave this device waiting for a generation nobody has.
 */
function marksOf(held: VaultContext): { readonly ctx: VaultContext; readonly keep: () => void } {
  const ctx = { ...held, ledger: new RevisionLedger(held.ledger.snapshot()) };
  const keep = (): void => {
    for (const [id, rev] of Object.entries(ctx.ledger.snapshot())) held.ledger.accept(id, rev);
  };
  return { ctx, keep };
}

/**
 * This device's view of the mesh vault: syncs the `doriface-vault` document with every reachable machine, keeps the
 * vault (announcing this device, wrapping new members, rotating after a removal), and reads and writes the Soniox entry.
 * Decrypted values are returned to the caller only by `sonioxKey()`; the snapshot never holds one.
 */
export class MeshVault {
  readonly #deps: MeshVaultDeps;
  readonly #listeners = new Listeners();
  #snapshot: MeshVaultSnapshot = INITIAL;
  #doc: VaultDoc | undefined;
  #docMesh: string | undefined;
  /** Rounds in the order they started; one that ends late must not replace what is newer (see `#outdated`). */
  #started = 0;
  #offlineAt = 0;
  #shown: { readonly round: number; readonly mesh: string | undefined } = { round: 0, mesh: undefined };
  #ledger: RevisionLedger | undefined;
  #memory: ReturnType<typeof holderMemory> | undefined;
  #strangers: ReturnType<typeof strangerMemory> | undefined;
  #pins: ReturnType<typeof recipientPins> | undefined;

  constructor(deps: MeshVaultDeps) {
    this.#deps = deps;
  }

  get snapshot(): MeshVaultSnapshot {
    return this.#snapshot;
  }

  readonly subscribe = this.#listeners.subscribe;

  sync(): Promise<void> {
    return this.#round(async (doc, ctx) => maintain(doc, ctx));
  }

  /**
   * With no connection the vault needs a machine, member or not: a paired device becomes a member on its next
   * connection (#3069), so it is never told to join a mesh.
   */
  offline(): void {
    this.#offlineAt = this.#started;
    this.#set({ ...INITIAL, phase: "offline" });
  }

  /** Encrypts the Soniox entry on this device and writes it to every reachable machine; the key never leaves in clear. */
  saveSoniox(key: SonioxKey): Promise<void> {
    const fields = {
      $default: { type: "secret", value: key.apiKey },
      model: { type: "text", value: key.model },
      base_url: { type: "text", value: key.baseUrl },
    } as const;
    return this.#round(async (doc, ctx) => writeEntry(await maintain(doc, ctx), ctx, SONIOX_ENTRY, fields), true);
  }

  /**
   * The Soniox key in memory, for one dictation; undefined when there is none this device can open. A page that holds
   * no copy for the selected mesh yet (nothing opened Settings since it loaded) syncs one first.
   */
  async sonioxKey(): Promise<SonioxKey | undefined> {
    const before = (await this.#context())?.ctx;
    if (before !== undefined && (this.#doc === undefined || this.#docMesh !== before.mesh)) await this.sync();
    const ctx = (await this.#context())?.ctx;
    // The document read last belongs to the mesh it was synced for; another mesh's selection does not open it.
    if (this.#doc === undefined || ctx === undefined || this.#docMesh !== ctx.mesh) return undefined;
    const current = await readEntry(this.#doc, ctx, SONIOX_ENTRY);
    const read = current.kind === "outdated" ? await this.#lastOpened(ctx) : current;
    if (read?.kind !== "open") return undefined;
    return {
      apiKey: text(read, "$default", ""),
      model: text(read, "model", SONIOX_DEFAULTS.model),
      baseUrl: text(read, "base_url", SONIOX_DEFAULTS.baseUrl),
    };
  }

  /**
   * The Soniox entry as this device last opened it, for a device that a newer build's vault has outgrown (#3404): it
   * keeps what it had until its app is updated. Only a current member gets here (`#context`); the copy is read under the
   * members of its own time, since the one who sealed it may have left since, and with pins of its own, so an old
   * announcement in it never reads as a changed key.
   */
  async #lastOpened(ctx: VaultContext): Promise<OpenEntry | undefined> {
    const last = lastOpenOf(await this.#deps.storage.get(LAST_OPEN));
    if (last === undefined || last.mesh !== ctx.mesh) return undefined;
    const then = { ...ctx, members: new Set(last.members), pins: recipientPins() };
    const read = await readEntry(last.doc, then, SONIOX_ENTRY);
    return read.kind === "open" ? read : undefined;
  }

  async #context(): Promise<{ readonly ctx: VaultContext; readonly scope: VaultScope } | undefined> {
    const scope = await this.#deps.scope();
    const member = scope?.member;
    if (scope === undefined || member === undefined || !member.members.has(member.self.signPub)) return undefined;
    this.#ledger ??= new RevisionLedger(ledgerOf(await this.#deps.storage.get(LEDGER)));
    this.#memory ??= holderMemory(holdersOf(await this.#deps.storage.get(HOLDERS)));
    this.#strangers ??= strangerMemory(stringsOf(await this.#deps.storage.get(STRANGERS)));
    this.#pins ??= recipientPins(pinsOf(await this.#deps.storage.get(PINS)));
    const { records: _records, ...membership } = member;
    const ctx = {
      ...membership,
      key: await this.#deps.key(),
      ledger: this.#ledger,
      memory: this.#memory,
      strangers: this.#strangers,
      pins: this.#pins,
      now: this.#deps.now,
    };
    return { ctx, scope };
  }

  async #round(step: (doc: VaultDoc, ctx: VaultContext) => Promise<VaultDoc>, rethrow = false): Promise<void> {
    this.#started += 1;
    const round = this.#started;
    const before = this.#doc;
    let mesh: string | undefined;
    try {
      const scoped = await this.#context();
      if (scoped === undefined) return this.#show(round, mesh, { ...INITIAL, phase: "joining" });
      const { ctx, scope } = scoped;
      mesh = ctx.mesh;
      const vouch = this.#deps.vouch;
      const { member } = scope;
      const exchange = async (work: typeof step, replicas: readonly VaultReplica[]): Promise<VaultSync> => {
        const marks = marksOf(ctx);
        const act = async (merged: VaultDoc): Promise<VaultDoc> => {
          await vouch?.({ mesh: member.mesh, self: member.self.signPub, records: member.records, doc: merged });
          return work(merged, marks.ctx);
        };
        const outcome = await syncVault(replicas, act, ctx.mesh);
        if (outcome.stored.length > 0) marks.keep();
        return outcome;
      };
      const first = await exchange(step, await scope.replicas());
      if (rethrow && first.stored.length === 0) throw new Error("no machine could store the mesh vault right now");
      // What a lost race brought in is settled at once, so that a key just saved shows. Only among the machines that hold
      // this round's result: what another one holds, perhaps a removed device's access, is not brought to them. And
      // without a new generation: one that not every machine has could lock this device out.
      // The round is stored by now, so whatever stops the exchange does not make it fail: the next round reads the same
      // copies, does this work and shows the error if there still is one.
      const second = first.raced ? await exchange(settle, first.stored).catch(() => first) : first;
      const synced = second.stored.length > 0 ? second : first;
      // A round of this mesh, perhaps a save, ended while this sync ran: the sync may have read the machines before it,
      // so it adds to what is held and never takes it back. A save's own result stands as it is.
      const held = !rethrow && this.#docMesh === mesh && this.#doc !== before ? this.#doc : undefined;
      const doc = held === undefined ? synced.doc : mergeVaults(held, synced.doc, mesh);
      if (!this.#outdated(round, mesh)) {
        this.#doc = doc;
        this.#docMesh = mesh;
      }
      if (this.#ledger?.dirty === true) {
        await this.#deps.storage.put(LEDGER, this.#ledger.snapshot());
        this.#ledger.saved();
      }
      if (this.#memory !== undefined) await this.#deps.storage.put(HOLDERS, this.#memory.snapshot());
      if (this.#strangers !== undefined) await this.#deps.storage.put(STRANGERS, this.#strangers.snapshot());
      if (this.#pins !== undefined) await this.#deps.storage.put(PINS, this.#pins.snapshot());
      const view = await this.#view(doc, ctx);
      // Replaced since: the round that did holds this one's document too, and shows it.
      if (this.#doc === doc) this.#show(round, mesh, view);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      this.#show(round, mesh, { ...this.#snapshot, phase: "failed", message });
      if (rethrow) throw cause;
    }
  }

  async #view(doc: VaultDoc, ctx: VaultContext): Promise<MeshVaultSnapshot> {
    const resolved = resolveVault(doc, ctx);
    const { devices } = resolved;
    const holders = openersOf(doc, ctx, resolved);
    const members = [...devices.values()].map((device) => ({
      signPub: device.signPub,
      protection: device.protection,
      self: device.signPub === ctx.self.signPub,
      opens: holders.has(device.signPub),
    }));
    const read = await readEntry(doc, ctx, SONIOX_ENTRY);
    if (read.kind === "open") {
      const last: LastOpen = { mesh: ctx.mesh, members: [...ctx.members], doc };
      await this.#deps.storage.put(LAST_OPEN, last);
    }
    const soniox: SonioxView =
      read.kind === "open"
        ? {
            kind: "saved",
            model: text(read, "model", SONIOX_DEFAULTS.model),
            baseUrl: text(read, "base_url", SONIOX_DEFAULTS.baseUrl),
            rev: read.rev,
            openers: members.filter((member) => member.opens).length,
            replace: read.payload.needsRotation === true,
          }
        : read.kind === "missing"
          ? { kind: "none" }
          : read.kind === "outdated"
            ? { kind: "outdated", kept: (await this.#lastOpened(ctx)) !== undefined }
            : { kind: read.kind };
    const keyChangesWaiting = ctx.pins?.pending().size ?? 0;
    return { phase: "ready", soniox, members, protection: ctx.key.protection, keyChangesWaiting };
  }

  /**
   * The connection dropped since `round` started, or a later round already showed another mesh. A later round of the
   * same mesh does not outdate it: a save still shows when a sync that read the machines before it ended first.
   */
  #outdated(round: number, mesh: string | undefined): boolean {
    return round <= this.#offlineAt || (round < this.#shown.round && mesh !== this.#shown.mesh);
  }

  #show(round: number, mesh: string | undefined, next: MeshVaultSnapshot): void {
    if (this.#outdated(round, mesh)) return;
    this.#shown = { round: Math.max(round, this.#shown.round), mesh };
    this.#set(next);
  }

  #set(next: MeshVaultSnapshot): void {
    this.#snapshot = next;
    this.#listeners.notify();
  }
}
