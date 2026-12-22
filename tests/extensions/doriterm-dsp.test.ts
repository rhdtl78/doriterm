import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readExtensionSource } from "../../apps/host/src/skill/bundle-macro.ts";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { SUPPORTED_KINDS } from "../../apps/web/src/dsp/kinds.tsx";
import { DspSession } from "../../apps/web/src/dsp/session.ts";

const extensionDir = mkdtempSync(join(tmpdir(), "dh-dsp-ext-"));
for (const file of readExtensionSource("doriterm-dsp")) {
  const target = join(extensionDir, "ext", file.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, file.text);
}
const piAiDir = join(extensionDir, "node_modules", "@earendil-works", "pi-ai");
mkdirSync(piAiDir, { recursive: true });
writeFileSync(
  join(piAiDir, "package.json"),
  JSON.stringify({ name: "@earendil-works/pi-ai", type: "module", main: "index.js" }),
);
writeFileSync(
  join(piAiDir, "index.js"),
  'export const getSupportedThinkingLevels = () => ["off", "low", "medium", "high"];\n',
);

const loaded = (await import(pathToFileURL(join(extensionDir, "ext", "index.ts")).href)) as {
  readonly default: (pi: unknown) => void;
};
const registerDoritermDsp = loaded.default;

afterAll(() => {
  rmSync(extensionDir, { recursive: true, force: true });
});

class FakeTuiEditor {
  #lines: string[] = [""];
  #line = 0;
  #col = 0;

  getText(): string {
    return this.#lines.join("\n");
  }

  getLines(): string[] {
    return [...this.#lines];
  }

  getCursor(): { line: number; col: number } {
    return { line: this.#line, col: this.#col };
  }

  setState(text: string, line: number, col: number): void {
    this.#lines = text.split("\n");
    this.#line = line;
    this.#col = col;
  }

  insert(chunk: string): void {
    const current = this.#lines[this.#line] ?? "";
    const before = current.slice(0, this.#col);
    const after = current.slice(this.#col);
    const parts = chunk.split("\n");
    if (parts.length === 1) {
      this.#lines[this.#line] = `${before}${chunk}${after}`;
      this.#col += chunk.length;
      return;
    }
    const last = parts[parts.length - 1] ?? "";
    this.#lines.splice(this.#line, 1, `${before}${parts[0] ?? ""}`, ...parts.slice(1, -1), `${last}${after}`);
    this.#line += parts.length - 1;
    this.#col = last.length;
  }

  moveLeft(): void {
    if (this.#col > 0) this.#col -= 1;
    else if (this.#line > 0) {
      this.#line -= 1;
      this.#col = (this.#lines[this.#line] ?? "").length;
    }
  }

  moveDown(): void {
    if (this.#line + 1 < this.#lines.length) {
      this.#line += 1;
      this.#col = Math.min(this.#col, (this.#lines[this.#line] ?? "").length);
    }
  }

  backspace(): void {
    if (this.#col > 0) {
      const current = this.#lines[this.#line] ?? "";
      this.#lines[this.#line] = current.slice(0, this.#col - 1) + current.slice(this.#col);
      this.#col -= 1;
    } else if (this.#line > 0) {
      const prev = this.#lines[this.#line - 1] ?? "";
      this.#lines.splice(this.#line - 1, 2, prev + (this.#lines[this.#line] ?? ""));
      this.#line -= 1;
      this.#col = prev.length;
    }
  }
}

interface Harness {
  readonly editor: FakeTuiEditor;
  readonly sendKey: (raw: string, applyToEditor?: () => void) => void;
  readonly sendEvent: (event: Record<string, unknown>) => void;
  readonly waitForEditor: (
    predicate: (props: Record<string, unknown>) => boolean,
    label: string,
  ) => Promise<Record<string, unknown>>;
  readonly fire: (event: string, payload: Record<string, unknown>) => Promise<void>;
  readonly fireBusEvent: (name: string, payload: unknown) => void;
  readonly root: () => DspNode | undefined;
  readonly waitFor: (predicate: (root: DspNode) => boolean, label: string) => Promise<DspNode>;
  readonly setEditorTextCalls: () => readonly string[];
}

function findNode(node: DspNode, id: string): Record<string, unknown> | undefined {
  if (node.id === id) return node.p;
  for (const child of node.c) {
    const hit = findNode(child, id);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function findAllNodes(node: DspNode, predicate: (candidate: DspNode) => boolean): DspNode[] {
  const hits = predicate(node) ? [node] : [];
  for (const child of node.c) hits.push(...findAllNodes(child, predicate));
  return hits;
}

function findOneByKind(node: DspNode, kind: string): DspNode | undefined {
  if (node.k === kind) return node;
  for (const child of node.c) {
    const hit = findOneByKind(child, kind);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

async function openMenu(harness: Harness, token: string): Promise<DspNode> {
  for (const char of token) harness.sendKey(char, () => harness.editor.insert(char));
  return harness.waitFor((node) => findOneByKind(node, "slashMenu") !== undefined, `the menu opens on ${token}`);
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function createHarness(options: {
  readonly exposeFocusedEditor: boolean;
  readonly goalStoreFile?: string;
  readonly commands?: readonly { name: string; description: string }[];
}): Promise<Harness> {
  const editor = new FakeTuiEditor();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const busHandlers = new Map<string, (event: unknown) => void>();
  const setEditorTextCalls: string[] = [];
  let inputListener: ((data: string) => unknown) | null = null;

  const session = new DspSession(
    {
      reply: (bytes) => inputListener?.(decoder.decode(bytes)),
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
    },
    SUPPORTED_KINDS,
  );

  registerDoritermDsp({
    on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler),
    events: {
      on: (name: string, handler: (event: unknown) => void) => {
        busHandlers.set(name, handler);
        return () => busHandlers.delete(name);
      },
    },
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    setModel: async () => true,
    setThinkingLevel: () => undefined,
    getCommands: () => options.commands ?? [],
  });

  const ctx = {
    mode: "tui",
    cwd: "/tmp",
    scopedModels: [],
    modelRegistry: { getAvailable: () => [], find: () => undefined },
    getContextUsage: () => undefined,
    sessionManager: { getEntries: () => [] },
    ...(options.goalStoreFile === undefined ? {} : { goalStoreFile: options.goalStoreFile }),
    ui: {
      getEditorText: () => editor.getText(),
      setEditorText: (text: string) => setEditorTextCalls.push(text),
      onTerminalInput: (handler: (data: string) => unknown) => {
        inputListener = handler;
        return () => {
          if (inputListener === handler) inputListener = null;
        };
      },
      setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
        factory({
          terminal: { write: (data: string) => session.read(encoder.encode(data)) },
          ...(options.exposeFocusedEditor ? { getFocusedComponent: () => editor } : {}),
        });
      },
    },
  };

  const root = (): DspNode | undefined => session.getSnapshot().surface?.root;

  const waitFor = (predicate: (node: DspNode) => boolean, label: string): Promise<DspNode> => {
    const current = root();
    if (current !== undefined && predicate(current)) return Promise.resolve(current);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out waiting for the surface (${label}); last root: ${JSON.stringify(root())}`));
      }, 1000);
      const unsubscribe = session.subscribe(() => {
        const next = root();
        if (next !== undefined && predicate(next)) {
          clearTimeout(timer);
          unsubscribe();
          resolve(next);
        }
      });
    });
  };

  const editorProps = (): Record<string, unknown> | undefined => {
    const current = root();
    return current === undefined ? undefined : findNode(current, "dock/editor");
  };

  const waitForEditor = (
    predicate: (props: Record<string, unknown>) => boolean,
    label: string,
  ): Promise<Record<string, unknown>> => {
    const current = editorProps();
    if (current !== undefined && predicate(current)) return Promise.resolve(current);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out waiting for dock/editor (${label}); last props: ${JSON.stringify(editorProps())}`));
      }, 1000);
      const unsubscribe = session.subscribe(() => {
        const next = editorProps();
        if (next !== undefined && predicate(next)) {
          clearTimeout(timer);
          unsubscribe();
          resolve(next);
        }
      });
    });
  };

  const onStart = handlers.get("session_start");
  if (onStart === undefined) throw new Error("session_start handler was not registered");
  await onStart({}, ctx);
  await waitForEditor((props) => props["role"] === "omo.composer", "initial composer open");

  cleanups.push(async () => {
    await handlers.get("session_shutdown")?.({}, ctx);
  });

  return {
    editor,
    sendKey: (raw, applyToEditor) => {
      if (inputListener?.(raw) === undefined) applyToEditor?.();
    },
    sendEvent: (event) => session.event("omo", event),
    waitForEditor,
    fire: async (event, payload) => {
      await handlers.get(event)?.(payload, ctx);
    },
    fireBusEvent: (name, payload) => busHandlers.get(name)?.(payload),
    root,
    waitFor,
    setEditorTextCalls: () => [...setEditorTextCalls],
  };
}

describe("doriterm-dsp editor cursor tracking", () => {
  test("tracks exact cursor through arrow moves, middle edits, backspace, Hangul commits, and multiline text", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("hello", () => harness.editor.insert("hello"));
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 5, "type hello");

    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "move left twice");

    harness.sendKey("X", () => harness.editor.insert("X"));
    await harness.waitForEditor((p) => p["text"] === "helXlo" && p["cursor"] === 4, "insert X in middle");

    harness.sendKey("\u007f", () => harness.editor.backspace());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "backspace in middle");

    harness.sendKey("한", () => harness.editor.insert("한"));
    const afterHangul = await harness.waitForEditor(
      (p) => p["text"] === "hel한lo" && p["cursor"] === 4,
      "commit Hangul in middle",
    );
    expect(afterHangul).toMatchObject({ text: "hel한lo", cursor: 4 });

    harness.sendKey("\n", () => harness.editor.setState("ab\ncd", 0, 1));
    await harness.waitForEditor((p) => p["text"] === "ab\ncd" && p["cursor"] === 1, "multiline line 0 col 1");

    harness.sendKey("\u001b[B", () => harness.editor.moveDown());
    await harness.waitForEditor((p) => p["text"] === "ab\ncd" && p["cursor"] === 4, "multiline line 1 col 1");
  });

  test("falls back to keystroke and diff cursor tracking when focused component exposes no getCursor", async () => {
    const harness = await createHarness({ exposeFocusedEditor: false });

    harness.sendKey("hello", () => harness.editor.insert("hello"));
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 5, "type hello fallback");

    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "left twice fallback");

    harness.sendKey("\u007f", () => harness.editor.backspace());
    await harness.waitForEditor((p) => p["text"] === "helo" && p["cursor"] === 2, "backspace repeated l fallback");

    harness.sendKey("한", () => harness.editor.insert("한"));
    await harness.waitForEditor((p) => p["text"] === "he한lo" && p["cursor"] === 3, "commit Hangul fallback");
  });

  test("marks the composer unfocused while the model picker is open and restores focus when closed", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendEvent({ ev: "toggle", id: "dock/bar/model", open: true });
    await harness.waitForEditor((p) => p["focused"] === false, "composer unfocused while picker open");

    harness.sendKey("\u001b");
    await harness.waitForEditor((p) => p["focused"] === true, "composer focused again after Escape");
  });
});

describe("doriterm-dsp turn and goal lifecycle", () => {
  test("a second assistant message in the same turn (a tool-using reply) gets its own id and is not dropped", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire("message_start", { message: { role: "user", content: "fix the bug" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "let me check the file" } });
    await harness.fire("tool_execution_start", { toolCallId: "c1", toolName: "read", args: { path: "/tmp/x" } });
    await harness.fire("tool_execution_end", { toolCallId: "c1", isError: false, result: { content: "ok" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "fixed it" } });

    const root = await harness.waitFor(
      (node) => findAllNodes(node, (candidate) => candidate.p["chatPart"] === "reply").length === 2,
      "two assistant replies in one turn",
    );
    const replies = findAllNodes(root, (candidate) => candidate.p["chatPart"] === "reply");
    expect(new Set(replies.map((reply) => reply.id)).size).toBe(2);
    const texts = replies.map((reply) => findNode(reply, `${reply.id}/t`)?.["text"]);
    expect(texts).toEqual(["let me check the file", "fixed it"]);
  });

  test("the Goal badge's node carries the objective only while the goal is active, and disappears once it completes", async () => {
    const goalFile = join(mkdtempSync(join(tmpdir(), "dh-dsp-goal-")), "goal.json");
    writeFileSync(goalFile, JSON.stringify({ goal: { status: "active", objective: "Ship the thing\nmore detail" } }));
    const harness = await createHarness({ exposeFocusedEditor: true, goalStoreFile: goalFile });

    await harness.fire("message_start", { message: { role: "user", content: "go" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "on it" } });

    const activeRoot = await harness.waitFor(
      (node) => findNode(node, "dock/goal") !== undefined,
      "goal badge present while active",
    );
    expect(findNode(activeRoot, "dock/goal")?.["text"]).toBe("Ship the thing");

    writeFileSync(goalFile, JSON.stringify({ goal: { status: "complete", objective: "Ship the thing\nmore detail" } }));
    await harness.fire("model_select", {});
    await harness.waitFor((node) => findNode(node, "dock/goal") === undefined, "goal badge gone once complete");
  });

  test("the subagents badge counts only real subagent spawns, labels them from their own args, and clears on end", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire("tool_execution_start", {
      toolCallId: "c1",
      toolName: "task",
      args: { description: "fix the bug" },
    });
    await harness.fire("tool_execution_start", {
      toolCallId: "c2",
      toolName: "TaskCreate",
      args: { content: "write tests" },
    });
    await harness.fire("tool_execution_start", { toolCallId: "c3", toolName: "task_output", args: {} });

    const withOne = await harness.waitFor(
      (node) => (findNode(node, "dock/subagents")?.["count"] as number | undefined) === 1,
      "only the real task spawn counts, not TaskCreate or task_output",
    );
    expect(findNode(withOne, "dock/subagents")?.["items"]).toEqual([
      { id: "c1", label: "fix the bug", status: "running" },
    ]);

    await harness.fire("tool_execution_end", { toolCallId: "c1", isError: false, result: { content: "done" } });
    await harness.waitFor((node) => findNode(node, "dock/subagents") === undefined, "badge gone once the spawn ends");

    await harness.fire("tool_execution_start", {
      toolCallId: "c4",
      toolName: "task",
      args: { description: "abandoned" },
    });
    await harness.waitFor(
      (node) => (findNode(node, "dock/subagents")?.["count"] as number | undefined) === 1,
      "a second spawn starts running",
    );

    // An aborted turn can skip tool_execution_end for a tool it never finished; agent_end must still clear it so
    // the badge does not report a subagent as running forever.
    await harness.fire("agent_end", {});
    await harness.waitFor(
      (node) => findNode(node, "dock/subagents") === undefined,
      "agent_end clears a spawn that never got its own tool_execution_end",
    );
  });
});

describe("doriterm-dsp pending questions", () => {
  test("a multi-question prompt accumulates every pick into the composer instead of overwriting it, and clears on close", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.fireBusEvent("ask-user:asked", {
      request: {
        requestId: "r1",
        questions: [
          { id: "q0", question: "Pick A or B", options: [{ label: "A" }, { label: "B" }] },
          { id: "q1", question: "Pick C or D", options: [{ label: "C" }, { label: "D" }] },
        ],
      },
    });

    const withQuestions = await harness.waitFor(
      (node) => findOneByKind(node, "questions") !== undefined,
      "the pending question card is mounted",
    );
    const questionsId = findOneByKind(withQuestions, "questions")?.id;
    if (questionsId === undefined) throw new Error("questions node was not found");

    harness.sendEvent({ ev: "change", id: questionsId, item: "q0", value: "A" });
    harness.sendEvent({ ev: "change", id: questionsId, item: "q1", value: "C" });
    harness.sendEvent({ ev: "action", id: questionsId, act: "submit", value: { q0: "A", q1: "C" } });

    // The second pick must extend the first question's answer, not overwrite the whole composer with just its own
    // value, and submit (already given the full answers map) keeps both.
    expect(harness.setEditorTextCalls()).toEqual(["A", "A, C", "A, C"]);

    harness.fireBusEvent("ask-user:closed", { requestId: "r1" });
    await harness.waitFor(
      (node) => findOneByKind(node, "questions") === undefined,
      "the question card is removed once the request closes",
    );
  });
});

describe("doriterm-dsp composer slash commands", () => {
  // None of these five contain "zzz"; omo's own fork of the project does not ship a command by that name either, so
  // it is a clean marker for "this one only comes from the session's own registered commands".
  const SESSION_COMMAND = { name: "zzz-deploy", description: "run the deploy pipeline" };

  test("typing /set narrows to omo's own built-in command, even with no session commands registered", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withSet = await openMenu(harness, "/set");
    expect(findOneByKind(withSet, "slashMenu")?.p["items"]).toEqual([
      { name: "settings", description: "Open settings menu" },
    ]);
  });

  test("a session's own registered command appears in the menu too, and a space ends the token", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [SESSION_COMMAND] });

    const withZzz = await openMenu(harness, "/zzz");
    expect(findOneByKind(withZzz, "slashMenu")?.p["items"]).toEqual([SESSION_COMMAND]);

    harness.sendKey(" ", () => harness.editor.insert(" "));
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "a space ends the command token");
  });

  test("Down and Enter move the highlight and pick without reaching the composer text", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withRe = await openMenu(harness, "/re");
    const names = (findOneByKind(withRe, "slashMenu")?.p["items"] as { name: string }[] | undefined)?.map(
      (item) => item.name,
    );
    expect(names).toEqual(["reload", "rename", "resume", "share", "tree"]);

    harness.sendKey("\u001b[B");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu")?.p["index"] === 1, "Down moves to the 2nd item");

    harness.sendKey("\r");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Enter picks it and closes");
    expect(harness.setEditorTextCalls()).toEqual(["/rename "]);
    expect(harness.editor.getText()).toBe("/re");
  });

  test("Escape dismisses the menu for the current token, and it reopens once that token changes", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    await openMenu(harness, "/com");

    harness.sendKey("\u001b");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Escape dismisses it");

    harness.sendKey("p", () => harness.editor.insert("p"));
    await harness.waitFor(
      (node) => findOneByKind(node, "slashMenu") !== undefined,
      "editing /com into /comp reopens it",
    );
  });

  test("clicking a suggestion sends the same pick event a keyboard Enter would, by its own index", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withRe = await openMenu(harness, "/re");
    const menuId = findOneByKind(withRe, "slashMenu")?.id;
    if (menuId === undefined) throw new Error("slashMenu node was not found");

    harness.sendEvent({ ev: "pick", id: menuId, index: 3 });
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "the click picks and closes it");
    expect(harness.setEditorTextCalls()).toEqual(["/share "]);
  });
});
