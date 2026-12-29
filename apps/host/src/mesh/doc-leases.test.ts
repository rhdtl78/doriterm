import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDocLeases } from "./doc-leases.ts";

function inDir(use: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "doc-leases-"));
  try {
    use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const open = (dir: string) => openDocLeases(dir, () => {});

test("a document stays with its writer against an equal claim, and goes to one with more to show", () =>
  inDir((dir) => {
    const [first, second] = [open(dir), open(dir)];
    expect(first.claim("doc", 1)).toBe(true);
    expect(second.claim("doc", 1)).toBe(false);
    expect(second.holds("doc")).toBe(false);
    expect(second.claim("doc", 2)).toBe(true);
    expect(first.claim("doc", 1)).toBe(false);
    expect(first.holds("doc")).toBe(false);
  }));

test("a released document is the next claimant's, and releasing another's changes nothing", () =>
  inDir((dir) => {
    const [first, second] = [open(dir), open(dir)];
    first.claim("doc", 1);
    second.release("doc");
    expect(second.claim("doc", 0)).toBe(false);
    first.releaseAll();
    expect(second.claim("doc", 0)).toBe(true);
  }));

test("a dead host's claim is void", () =>
  inDir((dir) => {
    const dead = Bun.spawnSync(["true"]).pid;
    writeFileSync(join(dir, "doc"), JSON.stringify({ pid: dead, token: "gone", rank: 9 }));
    expect(open(dir).claim("doc", 0)).toBe(true);
  }));
