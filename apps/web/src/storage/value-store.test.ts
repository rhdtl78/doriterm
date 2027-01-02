import { afterEach, expect, test } from "bun:test";
import { StoredValue, ValueStore } from "./value-store.ts";

test("listeners hear of a new value, and not of the one already held", () => {
  const store = new ValueStore("a");
  const heard: string[] = [];
  const stop = store.subscribe(() => heard.push(store.value));
  store.set("a");
  store.set("b");
  store.set("b");
  stop();
  store.set("c");
  expect(heard).toEqual(["b"]);
});

afterEach(() => void Reflect.deleteProperty(globalThis, "localStorage"));

const open = () =>
  new StoredValue(
    "k",
    (stored) => stored === "on",
    (on) => (on ? "on" : "off"),
  );

test("a stored value is read back by the next store, in the words its writer gave it", () => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    },
  });
  const store = open();
  expect(store.value).toBe(false);
  store.set(true);
  expect(kept.get("k")).toBe("on");
  expect(open().value).toBe(true);
});

test("a stored value holds for this session where storage refuses it", () => {
  const store = new StoredValue("k", (stored) => stored ?? "default");
  let heard = 0;
  store.subscribe(() => (heard += 1));
  store.set("mine");
  expect([store.value, heard]).toEqual(["mine", 1]);
});
