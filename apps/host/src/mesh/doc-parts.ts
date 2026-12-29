import {
  isJsonObject,
  type JsonValue,
  MESH_STATUS_DOC,
  type MeshPendingJoin,
  type MeshStatus,
  PAIRED_DEVICES_DOC,
  type PairedDevicesDoc,
  SOLO_JOINS_DOC,
  type SoloJoins,
} from "@doriface/protocol";
import type { DocLeases } from "./doc-leases.ts";
import { type DocStore, patchDoc } from "./status-doc.ts";

/**
 * The lists two hosts on one core add to each other's documents (#5583): the joins waiting for an answer, and who was
 * paired. A document has one writer, so without this what only the other host knows is never shown.
 */

type Item = Readonly<Record<string, JsonValue | undefined>>;

const text = (item: Item, field: string): string => {
  const value = item[field];
  return typeof value === "string" ? value : "";
};

/** The list `field` of a document or of a host's part of one. */
export function listOf(part: JsonValue | undefined, field: string): readonly Item[] {
  if (part === undefined || !isJsonObject(part)) return [];
  const list = part[field];
  return Array.isArray(list) ? list.filter((item): item is Item & JsonValue => isJsonObject(item)) : [];
}

/**
 * One list of many hosts' lists. Every host computes the same one, whichever of them it starts from, so their writes
 * never answer each other. A lone list keeps its own order.
 */
export function union<T extends object>(lists: readonly (readonly T[])[], key: string, order: string): readonly T[] {
  const [first = [], ...rest] = lists.filter((list) => list.length > 0);
  if (rest.length === 0) return first;
  const byKey = new Map<string, T>();
  for (const item of [first, ...rest].flat()) byKey.set(text(item as Item, key), item);
  return [...byKey.values()].toSorted(
    (a, b) =>
      text(a as Item, order).localeCompare(text(b as Item, order)) ||
      text(a as Item, key).localeCompare(text(b as Item, key)),
  );
}

/** What this host has for the documents that carry lists, read afresh at each call. */
export interface OwnDocs {
  readonly status: () => MeshStatus | undefined;
  readonly joins: () => SoloJoins | undefined;
  readonly devices: () => PairedDevicesDoc | undefined;
}

export interface SharedDocs {
  /** Each document as this host writes it: its own, with what only the other hosts of this core know added. */
  status(): MeshStatus | undefined;
  joins(): SoloJoins | undefined;
  devices(): PairedDevicesDoc | undefined;
  /** Leaves this host's lists for the others. */
  share(): void;
  /** Puts a change of this host's lists into the documents another host writes. */
  patch(store: DocStore): Promise<void>;
  waitsElsewhere(nonce: string): boolean;
}

const asJson = (value: unknown): JsonValue | undefined => value as JsonValue | undefined;

const pendingPart = (value: MeshStatus | SoloJoins | undefined): JsonValue | undefined =>
  value === undefined || value.pending.length === 0 ? undefined : asJson({ pending: value.pending });

const pairedPart = (value: PairedDevicesDoc | undefined): JsonValue | undefined =>
  value === undefined || value.devices.length + value.recent.length === 0
    ? undefined
    : asJson({ devices: value.devices, recent: value.recent });

/** `leases` answers undefined until this host has reached its core, and then each document is only this host's own. */
export function sharedDocs(
  own: OwnDocs,
  leases: () => DocLeases | undefined,
  now: () => number = Date.now,
): SharedDocs {
  const unpatched = new Set<string>();
  let heard = "";
  // A host that is paused keeps its part and cannot take it back, so an expired join is dropped by whoever reads it.
  const waits = (join: MeshPendingJoin): boolean => !(Date.parse(join.expiresAt) <= now());
  const theirs = <T extends object>(doc: string, field: string): readonly (readonly T[])[] =>
    (leases()?.others(doc) ?? []).map((part) => listOf(part, field) as unknown as readonly T[]);
  const theirJoins = (docs: readonly string[]): readonly (readonly MeshPendingJoin[])[] =>
    docs.flatMap((doc) => theirs<MeshPendingJoin>(doc, "pending").map((list) => list.filter(waits)));
  const pending = (mine: readonly MeshPendingJoin[], docs: readonly string[]): readonly MeshPendingJoin[] =>
    union([mine, ...theirJoins(docs)], "nonce", "expiresAt");
  const paired = <T extends object>(mine: readonly T[], field: string): readonly T[] =>
    union([mine, ...theirs<T>(PAIRED_DEVICES_DOC, field)], "id", "pairedAt");

  const patched = (name: string, value: Readonly<Record<string, JsonValue | undefined>>): JsonValue => {
    if (name === PAIRED_DEVICES_DOC) {
      const mine = own.devices();
      return {
        ...value,
        devices: asJson(paired(mine?.devices ?? [], "devices")),
        recent: asJson(paired(mine?.recent ?? [], "recent")),
      } as JsonValue;
    }
    const mine = name === MESH_STATUS_DOC ? (own.status() ?? own.joins()) : own.joins();
    const docs = name === MESH_STATUS_DOC ? [MESH_STATUS_DOC, SOLO_JOINS_DOC] : [SOLO_JOINS_DOC];
    return { ...value, pending: asJson(pending(mine?.pending ?? [], docs)) } as JsonValue;
  };

  return {
    status() {
      const mine = own.status();
      return mine && { ...mine, pending: pending(mine.pending, [MESH_STATUS_DOC, SOLO_JOINS_DOC]) };
    },
    joins() {
      const mine = own.joins();
      return mine && { ...mine, pending: pending(mine.pending, [SOLO_JOINS_DOC]) };
    },
    devices() {
      const mine = own.devices();
      return mine && { ...mine, devices: paired(mine.devices, "devices"), recent: paired(mine.recent, "recent") };
    },
    share() {
      const held = leases();
      if (held === undefined) return;
      if (held.share(MESH_STATUS_DOC, pendingPart(own.status()))) unpatched.add(MESH_STATUS_DOC);
      // A status lists the joins of a host in no mesh too.
      if (held.share(SOLO_JOINS_DOC, pendingPart(own.joins()))) unpatched.add(SOLO_JOINS_DOC).add(MESH_STATUS_DOC);
      if (held.share(PAIRED_DEVICES_DOC, pairedPart(own.devices()))) unpatched.add(PAIRED_DEVICES_DOC);
      // Another host's list changes without this one's doing so: a join of its expires, or it stops.
      const listed = theirJoins([MESH_STATUS_DOC, SOLO_JOINS_DOC])
        .flat()
        .map((join) => join.nonce)
        .join(" ");
      if (listed !== heard) unpatched.add(MESH_STATUS_DOC).add(SOLO_JOINS_DOC);
      heard = listed;
    },
    async patch(store) {
      await Promise.all(
        [...unpatched].map(async (name) => {
          // A document that is this host's to write was published whole.
          if (leases()?.holds(name) === false) await patchDoc(store, name, (value) => patched(name, value));
          unpatched.delete(name);
        }),
      );
    },
    waitsElsewhere(nonce) {
      const docs = [MESH_STATUS_DOC, SOLO_JOINS_DOC];
      const mine = [...(own.status()?.pending ?? []), ...(own.joins()?.pending ?? [])];
      return (
        !mine.some((join) => join.nonce === nonce) &&
        theirJoins(docs)
          .flat()
          .some((join) => join.nonce === nonce)
      );
    },
  };
}
