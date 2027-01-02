import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import { ActionsPaused } from "../device/actions-paused.ts";
import { runAction, useActionHandler } from "./dispatcher.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test.each([false, true])("a pending screen cannot redirect or pause a shortcut (paused=%p)", async (paused) => {
  const root = createRoot(document.createElement("div"));
  const calls: string[] = [];
  const pending = Promise.withResolvers<void>();
  function Screen({ name, wait }: { readonly name: string; readonly wait?: Promise<void> }) {
    useActionHandler("app", () => {
      calls.push(name);
      return true;
    });
    if (wait) use(wait);
    return name;
  }

  try {
    await act(async () =>
      root.render(
        <ActionsPaused value={false}>
          <Screen name="visible" />
        </ActionsPaused>,
      ),
    );
    await act(async () =>
      startTransition(() =>
        root.render(
          <ActionsPaused value={paused}>
            <Screen name="next" wait={pending.promise} />
          </ActionsPaused>,
        ),
      ),
    );
    expect(runAction("tab.new")).toBe(true);
    await act(async () => pending.resolve());
    expect(runAction("tab.new")).toBe(!paused);
    expect(calls).toEqual(paused ? ["visible"] : ["visible", "next"]);
  } finally {
    await act(async () => root.unmount());
  }
  expect(runAction("tab.new")).toBe(false);
});
