import { describe, expect, test } from "bun:test";
import { HcRpcError, type JsonValue, parseJson } from "@doriface/protocol";
import { maintain, parseVaultDoc, writeEntry } from "@doriface/vault";
import { openEvery, SUPERSEDED } from "../../../../packages/vault/src/entries.ts";
import { openTier, resolveVault } from "../../../../packages/vault/src/resolve.ts";
import { contextOf, sealedByNewerBuild, type TestDevice, testDevice } from "../../../../packages/vault/src/testing.ts";
import { memoryStore } from "../storage/idb.ts";
import { MeshVault, type MeshVaultDeps, SONIOX_ENTRY } from "./mesh-vault.ts";
import type { VaultReplica } from "./vault-sync.ts";

function machine(): VaultReplica {
  let held: { value: JsonValue; version: number } = { value: null, version: 0 };
  return {
    on: null,
    get: async () => held,
    set: async (value, version) => {
      if (version !== held.version)
        throw new HcRpcError({ code: -32000, message: "version moved", data: { kind: "conflict" } });
      held = { value, version: version + 1 };
      return { version: held.version };
    },
  };
}

async function device(
  replica: VaultReplica,
  members: () => readonly string[],
  signer?: Awaited<ReturnType<typeof testDevice>>["signer"],
  replicas: readonly VaultReplica[] = [replica],
  removed: () => readonly string[] = () => [],
  vouch: () => Promise<void> = async () => undefined,
) {
  const fresh = await testDevice();
  const me = signer === undefined ? fresh : { ...fresh, signer, signPub: signer.signPub };
  const base = contextOf(me, []);
  const deps: MeshVaultDeps = {
    scope: async () => ({
      member: {
        mesh: base.mesh,
        members: new Set(members()),
        removed: new Set(removed()),
        records: [],
        self: me.signer,
      },
      replicas: async () => [...replicas],
    }),
    key: async () => me.key,
    storage: memoryStore(),
    now: base.now,
    vouch,
  };
  return { me, vault: new MeshVault(deps), startsAgain: () => new MeshVault(deps) };
}

describe("the Soniox entry through the mesh vault", () => {
  test("saved on one device, opened on another once it was wrapped, with no password; settings carry no key", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);

    await laptop.vault.sync();
    await phone.vault.sync();
    await laptop.vault.saveSoniox({ apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });
    expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", model: "stt-rt-v6", openers: 2 });
    expect(JSON.stringify(laptop.vault.snapshot)).not.toContain("sk-live");

    await phone.vault.sync();
    expect(phone.vault.snapshot.soniox.kind).toBe("saved");
    expect((await phone.vault.sonioxKey())?.apiKey).toBe("sk-live");
    expect(SONIOX_ENTRY).toBe("soniox");
  });

  test("a page that never opened Settings still opens the key for its first dictation (#3186)", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub);
    await laptop.vault.saveSoniox({ apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });

    // The same device after a reload: a new vault over the same keys and machine, with no sync run yet.
    const reloaded = new MeshVault({
      scope: async () => ({
        member: {
          mesh: contextOf(laptop.me, []).mesh,
          members: new Set(signPubs),
          removed: new Set<string>(),
          records: [],
          self: laptop.me.signer,
        },
        replicas: async () => [shared],
      }),
      key: async () => laptop.me.key,
      storage: memoryStore(),
      now: contextOf(laptop.me, []).now,
    });
    expect((await reloaded.sonioxKey())?.apiKey).toBe("sk-live");
  });

  test("with no connection the vault says it needs a machine, member or not (#3069)", async () => {
    const signPubs: string[] = [];
    const member = await device(machine(), () => signPubs);
    signPubs.push(member.me.signPub);
    member.vault.offline();
    expect(member.vault.snapshot.phase).toBe("offline");
    const outsider = await device(machine(), () => []);
    outsider.vault.offline();
    expect(outsider.vault.snapshot.phase).toBe("offline");
  });

  test("a connected device outside the mesh cannot use the vault and reads as joining, not as asked to join (#3069)", async () => {
    const outsider = await device(machine(), () => []);
    await outsider.vault.sync();
    expect(outsider.vault.snapshot.phase).toBe("joining");
  });
});

describe("a member's changed vault key on a web-only device (#2828)", () => {
  test("the device keeps the old key and says a desktop has to confirm the change", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const phone = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);
    await phone.vault.sync();
    await laptop.vault.sync();
    expect(laptop.vault.snapshot.keyChangesWaiting).toBe(0);

    const replaced = await device(shared, () => signPubs, phone.me.signer);
    await replaced.vault.sync();
    await laptop.vault.sync();
    expect(laptop.vault.snapshot.keyChangesWaiting).toBe(1);
  });
});

/** A machine whose next read waits until `release`. */
function heldMachine() {
  const shared = machine();
  const asked = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  let hold = true;
  const get: VaultReplica["get"] = async () => {
    const copy = await shared.get();
    if (hold) {
      hold = false;
      asked.resolve();
      await gate.promise;
    }
    return copy;
  };
  return { replica: { ...shared, get }, asked: asked.promise, release: gate.resolve };
}

/** One device in the mesh `selected()` names, whose copy is on that mesh's machine. */
async function selecting(selected: () => { readonly mesh: string; readonly replica: VaultReplica }) {
  const me = await testDevice();
  const base = contextOf(me, [me]);
  return new MeshVault({
    scope: async () => {
      const { mesh, replica } = selected();
      return {
        member: { mesh, members: new Set([me.signPub]), removed: new Set(), records: [], self: base.self },
        replicas: async () => [replica],
      };
    },
    key: async () => base.key,
    storage: memoryStore(),
    now: base.now,
  });
}

const generation = async (replica: VaultReplica) => Object.entries(parseVaultDoc((await replica.get()).value).tiers)[0];

describe("a round whose result no machine stored", () => {
  const KEY = { apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };
  /** Two devices on one machine that refuses writes while \`down\`, and a removal the first one has to act on. */
  async function removalToActOn() {
    const shared = machine();
    let down = false;
    const replica: VaultReplica = {
      ...shared,
      set: (value, version) => (down ? Promise.reject(new Error("connection closed")) : shared.set(value, version)),
    };
    const signPubs: string[] = [];
    const laptop = await device(replica, () => signPubs);
    const phone = await device(replica, () => signPubs);
    signPubs.push(laptop.me.signPub, phone.me.signPub);
    await laptop.vault.saveSoniox(KEY);
    await phone.vault.sync();
    await laptop.vault.sync();
    signPubs.pop();
    const drop = (value: boolean): void => {
      down = value;
    };
    return { vault: laptop.vault, shared, drop };
  }

  test("leaves the key in use, and the next round does the same work again", async () => {
    const { vault, shared, drop } = await removalToActOn();
    const before = await generation(shared);
    drop(true);
    await vault.sync();
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
    drop(false);
    await vault.sync();
    await vault.sync();
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
    expect(await generation(shared)).not.toEqual(before);
  });

  test("is not a saved key: saving says so, and saving again works", async () => {
    const { vault, drop } = await removalToActOn();
    drop(true);
    await expect(vault.saveSoniox({ ...KEY, apiKey: "sk-next" })).rejects.toThrow("no machine could store");
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
    drop(false);
    await vault.saveSoniox({ ...KEY, apiKey: "sk-next" });
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-next");
  });
});

const keyNamed = (apiKey: string) => ({ apiKey, model: "stt-rt-v6", baseUrl: "https://api.soniox.com" });
/** The entries of the vault a machine holds. */
const entries = async (at: VaultReplica) =>
  Object.values(parseVaultDoc((await at.get()).value).entries).flatMap((byTier) => Object.values(byTier));
const keyOf = async (vault: MeshVault) => (await vault.sonioxKey())?.apiKey;

/** Two machines and two devices; each device saved its key while only its own machine was there. */
async function apart() {
  const [one, two] = [machine(), machine()];
  const refusing = new Set<VaultReplica>();
  const reach = (inner: VaultReplica): VaultReplica => ({
    ...inner,
    set: (value, version) =>
      refusing.has(inner) ? Promise.reject(new Error("connection closed")) : inner.set(value, version),
  });
  const signPubs: string[] = [];
  let here: readonly VaultReplica[] = [one, two];
  const all = async () => {
    const made = await device(one, () => signPubs);
    const base = contextOf(made.me, []);
    const scope = async () => ({
      member: {
        mesh: base.mesh,
        members: new Set(signPubs),
        removed: new Set<string>(),
        records: [],
        self: made.me.signer,
      },
      replicas: async () => here.map(reach),
    });
    signPubs.push(made.me.signPub);
    return new MeshVault({ scope, key: async () => made.me.key, storage: memoryStore(), now: base.now });
  };
  const [laptop, phone] = [await all(), await all()];
  const everyone = async (): Promise<void> => {
    for (const vault of [laptop, phone, laptop, phone, laptop])
      // oxlint-disable-next-line no-await-in-loop -- one device after the other
      await vault.sync();
  };
  await everyone();
  here = [one];
  await laptop.saveSoniox(keyNamed("sk-here"));
  here = [two];
  await phone.saveSoniox(keyNamed("sk-there"));
  here = [one, two];
  await everyone();
  return { one, two, refusing, laptop, phone, everyone };
}

describe("two keys saved for the same item on machines that were apart", () => {
  test("stay as they are, in the machines and for every device, when a save reaches no machine", async () => {
    const { one, two, refusing, laptop, phone, everyone } = await apart();
    const [before, shown] = [await entries(one), await keyOf(phone)];
    expect(["sk-here", "sk-there"]).toContain(shown ?? "");
    refusing.add(one).add(two);
    await expect(laptop.saveSoniox(keyNamed("sk-next"))).rejects.toThrow("no machine could store");
    expect(await keyOf(laptop)).toBe(shown);
    refusing.clear();
    await everyone();
    expect(await entries(one)).toEqual(before);
    expect(await entries(two)).toEqual(before);
    expect(await Promise.all([laptop, phone].map(keyOf))).toEqual([shown, shown]);
  });

  test("give way to a save that one of two machines stored; the other one has it after the next round", async () => {
    const { one, two, refusing, laptop, phone, everyone } = await apart();
    refusing.add(two);
    await laptop.saveSoniox(keyNamed("sk-next"));
    expect(await keyOf(laptop)).toBe("sk-next");
    expect(await entries(two)).not.toEqual(await entries(one));
    refusing.clear();
    await everyone();
    expect(await entries(two)).toEqual(await entries(one));
    expect(await Promise.all([laptop, phone].map(keyOf))).toEqual(["sk-next", "sk-next"]);
  });
});

describe("a round that loses a race on one of two machines and then the connection to it", () => {
  test("keeps the key it saved on the other machine in use, and the device goes on saving", async () => {
    const [one, two] = [machine(), machine()];
    const [members, before]: [string[], string[]] = [[], []];
    const phone = await device(two, () => before);
    const gone = await device(two, () => before);
    let writes = 0;
    let armed = false;
    // The two others write between this round's read and its first write there; the connection drops before the second.
    const raced: VaultReplica = {
      ...two,
      set: async (value, version) => {
        writes += armed ? 1 : 0;
        if (armed && writes > 1) throw new Error("connection closed");
        if (armed) await gone.vault.sync();
        if (armed) await phone.vault.sync();
        return two.set(value, version);
      },
    };
    const laptop = await device(one, () => members, undefined, [one, raced]);
    members.push(laptop.me.signPub, phone.me.signPub);
    before.push(...members, gone.me.signPub);
    await laptop.vault.saveSoniox(keyNamed("sk-first"));
    await phone.vault.sync();
    await laptop.vault.sync();

    armed = true;
    await laptop.vault.saveSoniox(keyNamed("sk-next"));
    armed = false;
    expect(writes).toBe(2);
    await laptop.vault.sync();
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-next");
    await laptop.vault.saveSoniox(keyNamed("sk-last"));
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-last");
  });

  test("refuses the older vault once its page starts again, when the new one was stored there", async () => {
    const [one, two] = [machine(), machine()];
    const [members, before]: [string[], string[]] = [[], []];
    const phone = await device(two, () => before);
    const gone = await device(two, () => before);
    const tablet = await device(one, () => members);
    let armed = false;
    const raced: VaultReplica = {
      ...two,
      set: async (value, version) => {
        if (armed) {
          armed = false;
          await gone.vault.sync();
          await phone.vault.sync();
        }
        return two.set(value, version);
      },
    };
    const laptop = await device(one, () => members, undefined, [one, raced]);
    members.push(laptop.me.signPub, phone.me.signPub, tablet.me.signPub);
    before.push(laptop.me.signPub, phone.me.signPub, gone.me.signPub);
    await laptop.vault.saveSoniox(keyNamed("sk-first"));
    await phone.vault.sync();
    await laptop.vault.sync();
    const older = (await one.get()).value;

    // The laptop seals the vault to the tablet, which only the first machine knows, and so writes to both.
    await tablet.vault.sync();
    armed = true;
    await laptop.vault.sync();
    await laptop.vault.sync();
    const sealed = Object.values(parseVaultDoc((await two.get()).value).tiers);
    expect(Math.max(...sealed.map(({ body }) => JSON.parse(body).gen))).toBe(2);

    await one.set(older, (await one.get()).version);
    await two.set(older, (await two.get()).version);
    const page = laptop.startsAgain();
    await page.sync();
    expect(await page.sonioxKey()).toBeUndefined();
  });
});

/** The laptop saves over two machines and knows of the removal; on the second one the others, who do not, write first. */
async function racedSave(first: "stays" | "drops" | "takes no write" | "leaves the list") {
  const inner = [machine(), machine()] as const;
  const [members, before]: [string[], string[]] = [[], []];
  const removed: string[] = [];
  const phone = await device(inner[1], () => before);
  const gone = await device(inner[1], () => before);
  let armed = false;
  let raced = false;
  const one: VaultReplica = {
    ...inner[0],
    get: async () => {
      if (raced && first === "drops") throw new Error("connection closed");
      return inner[0].get();
    },
    set: async (value, version) => {
      if (raced && first === "takes no write") throw new Error("connection closed");
      return inner[0].set(value, version);
    },
  };
  const second: VaultReplica = {
    ...inner[1],
    set: async (value, version) => {
      if (armed) {
        armed = false;
        await gone.vault.sync();
        await phone.vault.sync();
        raced = true;
        if (first === "leaves the list") reachable.shift();
      }
      return inner[1].set(value, version);
    },
  };
  const reachable: VaultReplica[] = [one, second];
  const laptop = await device(
    one,
    () => members,
    undefined,
    reachable,
    () => removed,
  );
  members.push(laptop.me.signPub, phone.me.signPub);
  before.push(...members, gone.me.signPub);
  await laptop.vault.saveSoniox(keyNamed("sk-first"));
  await phone.vault.sync();
  await laptop.vault.sync();
  removed.push(gone.me.signPub);
  armed = true;
  await laptop.vault.saveSoniox(keyNamed("sk-next"));
  raced = false;
  if (first === "leaves the list") reachable.unshift(one);
  return { vault: laptop.vault, reachable, machines: inner, second };
}

const works = async (vault: MeshVault, shown: string, next: string): Promise<void> => {
  await vault.sync();
  expect((await vault.sonioxKey())?.apiKey).toBe(shown);
  await vault.saveSoniox(keyNamed(next));
  expect((await vault.sonioxKey())?.apiKey).toBe(next);
};

describe("a removed device gets the vault's key while a save loses a race on one of two machines", () => {
  for (const first of ["stays", "drops", "takes no write", "leaves the list"] as const) {
    test(`with that machine off the device shows its key and saves; right after the race the first one ${first}`, async () => {
      const { vault, reachable } = await racedSave(first);
      reachable.pop();
      await works(vault, "sk-next", "sk-last");
    });

    test(`with that machine back but emptied the device shows its key and saves; right after the race the first one ${first}`, async () => {
      const { vault, reachable, machines, second } = await racedSave(first);
      reachable.pop();
      await vault.sync();
      await machines[1].set(null, (await machines[1].get()).version);
      reachable.push(second);
      await vault.sync();
      await works(vault, "sk-next", "sk-last");
    });
  }
});

/** The highest generation a machine holds, and whether it is sealed to this device. */
async function highest(at: VaultReplica, who: { readonly signPub: string }) {
  const doc = parseVaultDoc((await at.get()).value);
  const tiers = Object.entries(doc.tiers).map(([id, record]) => ({ id, gen: Number(JSON.parse(record.body).gen) }));
  const top = tiers.toSorted((x, y) => y.gen - x.gen)[0];
  return { gen: top?.gen ?? 0, sealedToIt: doc.wraps[top?.id ?? ""]?.[who.signPub] !== undefined };
}

/** Two machines, a laptop that knows of the removal, and what happens at each of its writes to the second one. */
async function removedOne(onWrite: (gone: MeshVault, write: number) => Promise<void>) {
  const inner = [machine(), machine()] as const;
  const [members, before, removed]: [string[], string[], string[]] = [[], [], []];
  const gone = await device(inner[1], () => before);
  let writes = 0;
  let armed = false;
  const second: VaultReplica = {
    ...inner[1],
    set: async (value, version) => {
      if (armed) await onWrite(gone.vault, (writes += 1));
      return inner[1].set(value, version);
    },
  };
  const laptop = await device(
    inner[0],
    () => members,
    undefined,
    [inner[0], second],
    () => removed,
  );
  members.push(laptop.me.signPub, gone.me.signPub);
  before.push(...members);
  await laptop.vault.saveSoniox(keyNamed("sk-first"));
  await gone.vault.sync();
  await laptop.vault.sync();
  expect(await highest(inner[1], gone.me)).toEqual({ gen: 1, sealedToIt: true });
  members.pop();
  removed.push(gone.me.signPub);
  armed = true;
  return { laptop, gone, inner };
}

describe("a vault that a removed device can open is sealed anew in the next round at the latest", () => {
  test("although the removed device writes first in each of ten rounds", async () => {
    const { laptop, gone, inner } = await removedOne((vault) => vault.sync());
    for (let round = 1; round <= 10; round += 1) {
      /* oxlint-disable no-await-in-loop -- one round after the other */
      if (round % 3 === 0) await laptop.vault.saveSoniox(keyNamed(`sk-${String(round)}`));
      else await laptop.vault.sync();
      for (const at of inner) expect(await highest(at, gone.me)).toEqual({ gen: 2, sealedToIt: false });
      /* oxlint-enable no-await-in-loop */
    }
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-9");
  });

  test("although one machine takes no write in any of ten rounds; that one has it once it takes one", async () => {
    let refuses = true;
    const { laptop, gone, inner } = await removedOne(async () => {
      if (refuses) throw new Error("connection closed");
    });
    for (let round = 1; round <= 10; round += 1) {
      /* oxlint-disable no-await-in-loop -- as above */
      if (round % 3 === 0) await laptop.vault.saveSoniox(keyNamed(`sk-${String(round)}`));
      else await laptop.vault.sync();
      expect(await highest(inner[0], gone.me)).toEqual({ gen: 2, sealedToIt: false });
      /* oxlint-enable no-await-in-loop */
    }
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-9");
    refuses = false;
    await laptop.vault.sync();
    expect(await highest(inner[1], gone.me)).toEqual({ gen: 2, sealedToIt: false });
  });
});

/** A save over three machines: a removed device gets the vault's key on the second, somebody else writes to the third. */
async function savedOverThree(secondTakesIt: boolean) {
  const inner = [machine(), machine(), machine()] as const;
  const [members, before, removed]: [string[], string[], string[]] = [[], [], []];
  const phone = await device(inner[1], () => before);
  const gone = await device(inner[1], () => before);
  let armed = false;
  let writes = 0;
  const second: VaultReplica = {
    ...inner[1],
    set: async (value, version) => {
      if (armed && (writes += 1) === 1) {
        await gone.vault.sync();
        await phone.vault.sync();
      } else if (armed && writes === 2 && !secondTakesIt) throw new Error("connection closed");
      return inner[1].set(value, version);
    },
  };
  let other = true;
  const third: VaultReplica = {
    ...inner[2],
    set: async (value, version) => {
      if (armed && other) {
        other = false;
        const { value: same, version: at } = await inner[2].get();
        await inner[2].set(same, at);
      }
      return inner[2].set(value, version);
    },
  };
  const laptop = await device(
    inner[0],
    () => members,
    undefined,
    [inner[0], second, third],
    () => removed,
  );
  members.push(laptop.me.signPub, phone.me.signPub);
  before.push(...members, gone.me.signPub);
  await laptop.vault.saveSoniox(keyNamed("sk-first"));
  await phone.vault.sync();
  await laptop.vault.sync();
  removed.push(gone.me.signPub);
  armed = true;
  await laptop.vault.saveSoniox(keyNamed("sk-next"));
  expect(writes).toBeGreaterThan(1);
  return { laptop, gone, inner };
}

/** Every entry a machine holds, as its members open it: the key, or that it was replaced, and its revision. */
async function heldBy(
  at: VaultReplica,
  reader: TestDevice,
  members: readonly TestDevice[],
): Promise<readonly string[]> {
  const doc = parseVaultDoc((await at.get()).value);
  const ctx = contextOf(reader, members);
  const { tier } = resolveVault(doc, ctx);
  const handle = tier === undefined ? undefined : await openTier(doc, ctx, tier);
  if (tier === undefined || handle === undefined) throw new Error("this machine holds no vault the device can open");
  const opened = await openEvery(doc, tier, handle);
  return opened
    .map(({ envelope, payload }) => {
      const key = payload.tags.includes(SUPERSEDED) ? "replaced" : String(payload.fields["$default"]?.value);
      return `${key} rev ${envelope.rev}`;
    })
    .toSorted();
}

describe("a round that lost a race", () => {
  test("brings a removed device's access to no machine when the one that holds it did not store the save", async () => {
    const { laptop, gone, inner } = await savedOverThree(false);
    for (const at of [inner[0], inner[2]]) {
      // oxlint-disable-next-line no-await-in-loop -- one machine after the other
      expect(await highest(at, gone.me)).toEqual({ gen: 1, sealedToIt: false });
    }
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-next");
    await laptop.vault.sync();
    await laptop.vault.sync();
    for (const at of inner) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await highest(at, gone.me)).toEqual({ gen: 2, sealedToIt: false });
    }
  });

  test("seals no new vault itself, but leaves that to the rounds after it", async () => {
    const { gone, inner } = await savedOverThree(true);
    for (const at of inner) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect((await highest(at, gone.me)).gen).toBe(1);
    }
  });

  for (const count of [1, 2])
    test(`is a saved key that shows although every connection drops right after it was stored, machines: ${count}`, async () => {
      const inner = Array.from({ length: count }, () => machine());
      const members: string[] = [];
      let armed = false;
      let races = 0;
      let writes = 0;
      const cut = inner.map((at, index): VaultReplica => ({
        ...at,
        get: async () => {
          if (writes >= count) throw new Error("connection closed");
          return at.get();
        },
        set: async (value, version) => {
          if (armed && index === count - 1) {
            armed = false;
            races += 1;
            await phone.vault.saveSoniox(keyNamed("sk-other"));
          }
          const stored = await at.set(value, version);
          if (counting) writes += 1;
          return stored;
        },
      }));
      let counting = false;
      const last = inner.at(-1) ?? machine();
      const phone = await device(last, () => members);
      const laptop = await device(last, () => members, undefined, cut);
      members.push(laptop.me.signPub, phone.me.signPub);
      await laptop.vault.saveSoniox(keyNamed("sk-first"));
      await phone.vault.sync();
      await laptop.vault.sync();
      await phone.vault.sync();
      [armed, counting] = [true, true];
      await laptop.vault.saveSoniox(keyNamed("sk-next"));
      expect(races).toBe(1);
      // The last machine holds both saves; one before it holds this one, until the next round.
      const devices = [laptop.me, phone.me];
      const both = ["replaced rev 2", "sk-next rev 2", "sk-other rev 2"];
      expect(await heldBy(last, laptop.me, devices)).toEqual(both);
      const [firstMachine = last] = inner;
      const own = ["replaced rev 2", "sk-next rev 2"];
      expect(await heldBy(firstMachine, laptop.me, devices)).toEqual(count === 1 ? both : own);
      expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", rev: 2 });
      const shown = (await laptop.vault.sonioxKey())?.apiKey ?? "none";
      expect(["sk-next", "sk-other"]).toContain(shown);
      [counting, writes] = [false, 0];
      await laptop.vault.sync();
      expect(laptop.vault.snapshot).toMatchObject({ phase: "ready", soniox: { kind: "saved", rev: 2 } });
      expect((await laptop.vault.sonioxKey())?.apiKey).toBe(shown);
      expect(await Promise.all(inner.map((at) => heldBy(at, laptop.me, devices)))).toEqual(inner.map(() => both));
    });

  test("stays stored when the keyholder refuses what the race brought in, and the next round shows that error", async () => {
    const shared = machine();
    const members: string[] = [];
    let armed = false;
    let refuses = false;
    const raced: VaultReplica = {
      ...shared,
      set: async (value, version) => {
        if (armed) {
          armed = false;
          await phone.vault.saveSoniox(keyNamed("sk-other"));
          refuses = true;
        }
        return shared.set(value, version);
      },
    };
    const phone = await device(shared, () => members);
    const laptop = await device(
      raced,
      () => members,
      undefined,
      [raced],
      () => [],
      async () => {
        if (refuses) throw new Error("the keyholder refuses this document");
      },
    );
    members.push(laptop.me.signPub, phone.me.signPub);
    await laptop.vault.saveSoniox(keyNamed("sk-first"));
    await phone.vault.sync();
    await laptop.vault.sync();
    await phone.vault.sync();
    armed = true;
    await laptop.vault.saveSoniox(keyNamed("sk-next"));
    expect(refuses).toBe(true);
    const both = ["replaced rev 2", "sk-next rev 2", "sk-other rev 2"];
    expect(await heldBy(shared, laptop.me, [laptop.me, phone.me])).toEqual(both);
    expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", rev: 2 });
    const shown = (await laptop.vault.sonioxKey())?.apiKey ?? "none";
    expect(["sk-next", "sk-other"]).toContain(shown);
    await laptop.vault.sync();
    expect(laptop.vault.snapshot).toMatchObject({ phase: "failed", message: "the keyholder refuses this document" });
    expect(laptop.vault.snapshot.soniox).toMatchObject({ kind: "saved", rev: 2 });
    expect((await laptop.vault.sonioxKey())?.apiKey).toBe(shown);
    expect(await heldBy(shared, laptop.me, [laptop.me, phone.me])).toEqual(both);
  });

  test("shows the first key it saved, whichever of two first vaults is in use", async () => {
    // Which one is in use is drawn with their ids, so a single try would prove little.
    for (let tries = 0; tries < 12; tries += 1) {
      /* oxlint-disable no-await-in-loop -- one try after the other */
      const shared = machine();
      const members: string[] = [];
      let armed = true;
      const raced: VaultReplica = {
        ...shared,
        set: async (value, version) => {
          if (armed) {
            armed = false;
            await twin.sync();
          }
          return shared.set(value, version);
        },
      };
      const laptop = await device(raced, () => members);
      const twin = laptop.startsAgain();
      members.push(laptop.me.signPub);
      await laptop.vault.saveSoniox(keyNamed("sk-first"));
      expect((await laptop.vault.sonioxKey())?.apiKey).toBe("sk-first");
      /* oxlint-enable no-await-in-loop */
    }
  });
});

describe("rounds that overlap", () => {
  const KEY = { apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };

  test("a sync that ends after the connection dropped leaves the vault offline", async () => {
    const { replica, asked, release } = heldMachine();
    const vault = await selecting(() => ({ mesh: "mesh-a", replica }));
    const syncing = vault.sync();
    await asked;
    vault.offline();
    release();
    await syncing;
    expect(vault.snapshot.phase).toBe("offline");
  });

  test("a sync of the mesh selected before ends without replacing the one selected now", async () => {
    const before = heldMachine();
    let selected = { mesh: "mesh-a", replica: before.replica };
    const vault = await selecting(() => selected);
    const syncing = vault.sync();
    await before.asked;
    selected = { mesh: "mesh-b", replica: machine() };
    await vault.saveSoniox(KEY);
    expect(vault.snapshot.soniox.kind).toBe("saved");
    before.release();
    await syncing;
    expect(vault.snapshot.soniox.kind).toBe("saved");
  });

  test("a saved key shows although a sync of the same mesh started and ended during the save", async () => {
    const { replica, asked, release } = heldMachine();
    const vault = await selecting(() => ({ mesh: "mesh-a", replica }));
    const saving = vault.saveSoniox(KEY);
    await asked;
    await vault.sync();
    release();
    await saving;
    expect(vault.snapshot.soniox.kind).toBe("saved");
  });

  for (const [name, earlier] of [
    ["the first key", []],
    ["a key that replaces another", ["sk-before"]],
  ] as const) {
    test(`${name} stays shown and in use when a sync that read the machine before the save ends after it`, async () => {
      const shared = machine();
      let next = shared;
      const vault = await selecting(() => ({ mesh: "mesh-a", replica: { ...shared, get: () => next.get() } }));
      await vault.sync();
      for (const apiKey of earlier) {
        // oxlint-disable-next-line no-await-in-loop -- one save after the other
        await vault.saveSoniox({ ...KEY, apiKey });
      }
      await vault.sync();

      const asked = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      const slow = {
        ...shared,
        get: async () => {
          next = shared;
          const copy = await shared.get();
          asked.resolve();
          await gate.promise;
          return copy;
        },
      };
      next = slow;
      const syncing = vault.sync();
      await asked.promise;
      await vault.saveSoniox(KEY);
      gate.resolve();
      await syncing;
      expect(vault.snapshot).toMatchObject({ phase: "ready", soniox: { kind: "saved" } });
      expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
    });
  }

  test("a saved key stays shown and in use when a sync that started during the save read the machine before it", async () => {
    const shared = machine();
    const reads: PromiseWithResolvers<void>[] = [];
    let hold = false;
    const get: VaultReplica["get"] = async () => {
      const copy = await shared.get();
      if (hold) {
        const gate = Promise.withResolvers<void>();
        reads.push(gate);
        await gate.promise;
      }
      return copy;
    };
    const vault = await selecting(() => ({ mesh: "mesh-a", replica: { ...shared, get } }));
    await vault.saveSoniox({ ...KEY, apiKey: "sk-before" });
    await vault.sync();
    hold = true;
    const saving = vault.saveSoniox(KEY);
    const syncing = vault.sync();
    while (reads.length < 2) {
      // oxlint-disable-next-line no-await-in-loop -- until both rounds have read the machine
      await Promise.resolve();
    }
    reads[0]?.resolve();
    await saving;
    reads[1]?.resolve();
    await syncing;
    expect(vault.snapshot.soniox.kind).toBe("saved");
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
  });

  test("a saved key stays shown when a sync that had already read the machine is still storing what it learned", async () => {
    const shared = machine();
    const me = await testDevice();
    const base = contextOf(me, [me]);
    const storage = memoryStore();
    const storing = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let hold = false;
    const slow: typeof storage = {
      ...storage,
      put: async (key, value) => {
        if (hold) {
          hold = false;
          storing.resolve();
          await gate.promise;
        }
        return storage.put(key, value);
      },
    };
    const vault = new MeshVault({
      scope: async () => ({
        member: { mesh: "mesh-a", members: new Set([me.signPub]), removed: new Set(), records: [], self: base.self },
        replicas: async () => [shared],
      }),
      key: async () => base.key,
      storage: slow,
      now: base.now,
    });
    await vault.saveSoniox({ ...KEY, apiKey: "sk-before" });
    await vault.sync();
    hold = true;
    const syncing = vault.sync();
    await storing.promise;
    await vault.saveSoniox(KEY);
    gate.resolve();
    await syncing;
    expect(vault.snapshot.soniox.kind).toBe("saved");
    expect((await vault.sonioxKey())?.apiKey).toBe("sk-live");
  });
});

/** A newer build on `author` starts a new generation in a format this one cannot open, with a new key in it. */
async function movedOn(shared: VaultReplica, author: Awaited<ReturnType<typeof device>>, members: readonly string[]) {
  const { value, version } = await shared.get();
  const fresh = await testDevice();
  const ctx = {
    ...contextOf(author.me, []),
    members: new Set(members),
    memory: { holders: () => new Set(["a-removed-device"]), remember: () => undefined },
    ledger: fresh.ledger,
  };
  const rotated = await maintain(parseVaultDoc(value), ctx);
  const written = await writeEntry(rotated, ctx, SONIOX_ENTRY, { $default: { type: "secret", value: "sk-next" } });
  await shared.set(parseJson(JSON.stringify(await sealedByNewerBuild(written, author.me))), version);
}

describe("a device whose app is too old for the vault (#3404)", () => {
  const KEY = { apiKey: "sk-live", model: "stt-rt-v6", baseUrl: "https://api.soniox.com" };

  test("it says to update, and dictation keeps the key it had, also after a reload", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, old.me.signPub);
    await laptop.vault.sync();
    await old.vault.sync();
    await laptop.vault.saveSoniox(KEY);
    await old.vault.sync();
    expect((await old.vault.sonioxKey())?.apiKey).toBe("sk-live");

    await movedOn(shared, laptop, signPubs);
    await old.vault.sync();
    expect(old.vault.snapshot.soniox).toEqual({ kind: "outdated", kept: true });
    expect((await old.vault.sonioxKey())?.apiKey).toBe("sk-live");
    expect((await old.startsAgain().sonioxKey())?.apiKey).toBe("sk-live");
    await expect(old.vault.saveSoniox(KEY)).rejects.toThrow("Update Doriterm");
  });

  test("a device that never opened the vault says to update and has no key", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub);
    await laptop.vault.saveSoniox(KEY);
    await movedOn(shared, laptop, signPubs);
    signPubs.push(old.me.signPub);
    await old.vault.sync();
    expect(old.vault.snapshot.soniox).toEqual({ kind: "outdated", kept: false });
    expect(await old.vault.sonioxKey()).toBeUndefined();
  });

  test("the key it had is not used once the device is no longer a member", async () => {
    const shared = machine();
    const signPubs: string[] = [];
    const laptop = await device(shared, () => signPubs);
    const old = await device(shared, () => signPubs);
    signPubs.push(laptop.me.signPub, old.me.signPub);
    await laptop.vault.sync();
    await old.vault.sync();
    await laptop.vault.saveSoniox(KEY);
    await old.vault.sync();
    signPubs.pop();
    await movedOn(shared, laptop, signPubs);
    await old.vault.sync();
    expect(await old.vault.sonioxKey()).toBeUndefined();
  });
});
