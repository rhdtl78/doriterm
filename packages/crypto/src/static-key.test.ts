import { describe, expect, test } from "bun:test";
import { generateX25519 } from "./identity.ts";
import { rawStaticKey } from "./static-key.ts";

describe("rawStaticKey", () => {
  test("a low-order peer key rejects the returned promise instead of throwing", async () => {
    const key = rawStaticKey(generateX25519());
    let dh: Promise<Uint8Array> | undefined;
    expect(() => {
      dh = key.dh(new Uint8Array(32));
    }).not.toThrow();
    await expect(dh).rejects.toThrow();
  });
});
