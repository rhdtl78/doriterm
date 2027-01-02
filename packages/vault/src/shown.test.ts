import { afterEach, describe, expect, setSystemTime } from "bun:test";
import { EMPTY_VAULT, mergeVaults, type VaultDoc } from "./doc.ts";
import { MESH, type TestDevice, testDevice } from "./testing.ts";
import { type Act, testOften, read, save, settle, startedAnew, upkeep } from "./testing-acts.ts";

afterEach(() => {
  setSystemTime();
});

/**
 * Which key every device shows once two machines that were apart have met: the order released with v0.1.158. Saves are
 * given by their hours. "either": chance, but the same key on every device.
 */
type Shown = "here" | "there" | "either" | "lower vault id";
interface Row {
  readonly here: readonly number[];
  readonly there: readonly number[];
  readonly shown: Shown;
}
const TABLE: Readonly<Record<string, readonly Row[]>> = {
  "one vault, both replace the key in it": [
    { here: [1, 2, 3], there: [4], shown: "here" },
    { here: [4, 5], there: [1], shown: "here" },
    { here: [1], there: [2, 3], shown: "there" },
    { here: [1], there: [2], shown: "either" },
    { here: [1, 2], there: [3, 4], shown: "either" },
  ],
  "one vault, both save its first key": [
    { here: [1], there: [2], shown: "here" },
    { here: [2], there: [1], shown: "there" },
    { here: [1], there: [2, 3, 4], shown: "here" },
    { here: [2, 3, 4], there: [1], shown: "there" },
    { here: [1], there: [1], shown: "either" },
  ],
  "two vaults started apart": [
    { here: [1], there: [2], shown: "lower vault id" },
    { here: [1, 2, 3], there: [4], shown: "lower vault id" },
    { here: [4], there: [1, 2], shown: "lower vault id" },
  ],
  "two vaults, the other one sealed anew after a removal": [
    { here: [1], there: [2], shown: "there" },
    { here: [3, 4, 5], there: [2], shown: "there" },
  ],
};

const among =
  (members: readonly TestDevice[]) =>
  (device: TestDevice, hours: number): Act => ({ device, members, hours });

/** The vault as each side has it before its saves. */
async function starts(where: string) {
  const [laptop, phone, third] = [await testDevice(), await testDevice(), await testDevice()];
  const as = among([laptop, phone, third]);
  const act = (device: TestDevice, hours: number): Act => ({ device, members: [laptop, phone], hours, gone: third });
  const opened = async (first: TestDevice): Promise<VaultDoc> => {
    let doc = await upkeep(EMPTY_VAULT, as(first, 0));
    // oxlint-disable-next-line no-await-in-loop -- one device after the other
    for (const device of [laptop, phone, laptop, phone]) doc = await upkeep(doc, as(device, 0));
    return doc;
  };
  const empty = await opened(laptop);
  if (where.endsWith("replace the key in it")) {
    const held = await save(empty, as(laptop, 0), "sk-before");
    return { laptop, phone, here: held, there: held, hereAs: as, thereAs: as, end: as };
  }
  if (where.endsWith("first key"))
    return { laptop, phone, here: empty, there: empty, hereAs: as, thereAs: as, end: as };
  if (where.endsWith("started apart"))
    return { laptop, phone, here: empty, there: await opened(phone), hereAs: as, thereAs: as, end: as };
  return {
    laptop,
    phone,
    here: empty,
    there: await startedAnew(phone, third, as, act),
    hereAs: as,
    thereAs: act,
    end: act,
  };
}

/** One side's saves at these hours, and the vault it saved into. */
async function saves(doc: VaultDoc, hours: readonly number[], act: (hour: number) => Act, value: string) {
  let next = doc;
  // oxlint-disable-next-line no-await-in-loop -- one save after the other
  for (const hour of hours) next = await save(next, act(hour), value);
  return { doc: next, vault: Object.keys(doc.tiers)[0] ?? "none" };
}

describe("which of two keys saved apart is shown", () => {
  for (const [where, rows] of Object.entries(TABLE))
    for (const { here, there, shown } of rows)
      testOften(
        `${where}: saves at ${here.join(", ")} here and at ${there.join(", ")} there show ${shown}`,
        async () => {
          const at = await starts(where);
          const one = await saves(at.here, here, (hour) => at.hereAs(at.laptop, hour), "here");
          const two = await saves(at.there, there, (hour) => at.thereAs(at.phone, hour), "there");
          const lower = one.vault < two.vault ? "here" : "there";
          const acts = [at.end(at.laptop, 9), at.end(at.phone, 9)] as const;
          const doc = await settle(mergeVaults(one.doc, two.doc, MESH), acts);
          const [onLaptop, onPhone] = [await read(doc, acts[0]), await read(doc, acts[1])];
          expect(onPhone).toBe(onLaptop);
          if (shown === "either") expect(["here", "there"]).toContain(String(onLaptop));
          else expect(onLaptop).toBe(shown === "lower vault id" ? lower : shown);
        },
      );
});
