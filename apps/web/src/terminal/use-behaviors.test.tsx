import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { WTerm } from "@wterm/react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { RendererOptions } from "../ghostty/render-options.ts";
import { heldSelection, holdSelection, releaseSelection } from "./held-selection.ts";
import { type PendingPaste, useBehaviors } from "./use-behaviors.ts";
import { useDragSelect } from "./use-drag-select.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const OPTIONS = {
  copyOnSelect: true,
  hideMouseWhileTyping: false,
  pasteProtection: true,
  trimCopy: false,
} as RendererOptions;

let mounted: { root: Root; element: HTMLElement } | null = null;

afterEach(() => {
  if (mounted === null) return;
  const { root, element } = mounted;
  act(() => root.unmount());
  releaseSelection(element);
  element.remove();
  mounted = null;
});

/** A terminal element with its renderer's field, the hook on it, and what reached the clipboard, a paste and files. */
function terminal(selection: () => string | null = () => null, bracketed = false) {
  const element = document.createElement("div");
  const field = document.createElement("textarea");
  element.append(field);
  document.body.append(element);
  const wt = { element, getSelectionText: selection, bridge: { bracketedPaste: () => bracketed } } as unknown as WTerm;
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: (text: string) => (copied.push(text), Promise.resolve()) },
  });
  const unsafe: PendingPaste[] = [];
  const files: (readonly File[])[] = [];
  const pasted: string[] = [];
  field.addEventListener("paste", (event) => pasted.push(event.clipboardData?.getData("text/plain") ?? ""));
  const stream = { current: null };
  function Host() {
    useBehaviors(
      wt,
      stream,
      OPTIONS,
      (paste) => unsafe.push(paste),
      (dropped) => files.push(dropped),
    );
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Host />));
  mounted = { root, element };
  return { element, copied, unsafe, files, pasted };
}

function drop(target: HTMLElement, data: DataTransfer): Event {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: data });
  target.dispatchEvent(event);
  return event;
}

const mouse = (target: EventTarget, type: string, button = 0, detail = 1): boolean =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, button, detail }));

test("dropped text is pasted, so several lines go through clipboard-paste-protection (#4486)", () => {
  const { element, unsafe, pasted } = terminal();
  const data = new DataTransfer();
  data.setData("text/plain", "make\nmake install");
  const event = drop(element, data);
  expect(event.defaultPrevented).toBe(true);
  // The protection holds the paste back for the person to confirm; it never reaches the field on its own.
  expect(unsafe).toEqual([{ text: "make\nmake install" }]);
  expect(pasted).toEqual([]);
});

test("one dropped line reaches the renderer's field as a paste", () => {
  const { element, unsafe, pasted } = terminal();
  const data = new DataTransfer();
  data.setData("text/plain", "git status");
  drop(element, data);
  expect(pasted).toEqual(["git status"]);
  expect(unsafe).toEqual([]);
});

test("a dropped line arrives where a paste event leaves out the transfer it is handed, as in Firefox (#5636)", () => {
  const Native = globalThis.ClipboardEvent;
  globalThis.ClipboardEvent = class extends Native {
    constructor(type: string, init?: ClipboardEventInit) {
      super(type, { ...init, clipboardData: new DataTransfer() });
    }
  };
  try {
    expect(droppedText("git status", false)).toEqual([["git status"], []]);
  } finally {
    globalThis.ClipboardEvent = Native;
  }
});

/** What a drop of `text` pastes, and what it asks about first. */
function droppedText(text: string, bracketed: boolean) {
  const { element, unsafe, pasted } = terminal(undefined, bracketed);
  const data = new DataTransfer();
  data.setData("text/plain", text);
  drop(element, data);
  return [pasted, unsafe.map((paste) => paste.text)];
}

test("a dropped line never submits itself: its line break is left out, unless the program takes pastes as such", () => {
  expect(droppedText("rm -r build\n", false)).toEqual([["rm -r build"], []]);
  expect(droppedText("rm -r build\r\n\r\n", false)).toEqual([["rm -r build"], []]);
  expect(droppedText("\n", false)).toEqual([[], []]);
  expect(droppedText("rm -r build\n", true)).toEqual([["rm -r build\n"], []]);
  // Several lines are asked about as they are.
  expect(droppedText("make\nmake install\n", false)).toEqual([[], ["make\nmake install\n"]]);
});

test("a dropped file still goes to the files path, not pasted as text", () => {
  const { element, files, pasted } = terminal();
  const file = new File(["x"], "a.txt", { type: "text/plain" });
  // happy-dom's DataTransfer holds no files, so the drop carries the shape filesOf and the handler read.
  const data = { files: [file], items: [], types: ["Files", "text/plain"], getData: () => "a.txt" };
  drop(element, data as unknown as DataTransfer);
  expect(files.map((list) => list.map((each) => each.name))).toEqual([["a.txt"]]);
  expect(pasted).toEqual([]);
});

test("a press on the terminal copies once at a release outside it", () => {
  const { element, copied } = terminal(() => "ls -la");
  mouse(element, "mousedown");
  mouse(document.body, "mouseup");
  mouse(window, "mouseup");
  expect(copied).toEqual(["ls -la"]);
});

test("a drag copies the range at its release, not the one from its last move", () => {
  for (const shiftKey of [false, true]) {
    const { element, copied } = terminal();
    const row = element.appendChild(document.createElement("div"));
    const text = row.appendChild(document.createTextNode("first second third"));
    /** The place in the row at 10 px a character, as the renderer reads it from the drawn cells. */
    const drawnUnit = (x: number): Range => {
      const at = document.createRange();
      at.setStart(text, Math.round(x / 10));
      return at;
    };
    const wt = {
      element,
      drawnUnit,
      pinRange: (range: Range) => ({ range: () => range, dispose: () => undefined }),
    } as unknown as WTerm;
    function Drag() {
      useDragSelect(wt, () => undefined);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Drag />));
    const at = (type: string, target: EventTarget, clientX: number): boolean =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1, shiftKey, clientX }),
      );
    at("mousedown", row, 0);
    at("mousemove", window, 40);
    expect(heldSelection(element)?.text).toBe("firs");
    at("mouseup", element, 120);
    act(() => root.unmount());
    expect(copied).toEqual(["first second"]);
  }
});

test("a non-primary release, or a release with no press on the terminal, copies nothing", () => {
  const { element, copied } = terminal(() => "ls");
  mouse(document.body, "mouseup");
  mouse(element, "mousedown");
  mouse(element, "mouseup", 2);
  expect(copied).toEqual([]);
  mouse(element, "mouseup");
  expect(copied).toEqual(["ls"]);
});

test("a release after a press outside the terminal copies nothing, even when an earlier press here got no release", () => {
  const { element, copied } = terminal(() => "ls");
  // A rectangle drag keeps its release to itself.
  mouse(element, "mousedown");
  mouse(document.body, "mousedown");
  mouse(element, "mouseup");
  expect(copied).toEqual([]);
});

test("a double-click carried on into a drag copies what it holds once, at a release outside the terminal", () => {
  const { element, copied } = terminal();
  const row = document.createElement("div");
  row.textContent = "one two";
  element.append(row);
  mouse(element, "mousedown", 0, 2);
  const range = document.createRange();
  range.selectNodeContents(row);
  holdSelection(element, range);
  mouse(document.body, "mouseup", 0, 2);
  expect(copied).toEqual(["one two"]);
});

test("a double-click the terminal does not hold is copied at its click, not at its release", () => {
  const { element, copied } = terminal(() => "word");
  mouse(element, "mousedown", 0, 2);
  mouse(element, "mouseup", 0, 2);
  expect(copied).toEqual([]);
  mouse(element, "click", 0, 2);
  expect(copied).toEqual(["word"]);
});

test("text dropped on a terminal that is only read is not taken", () => {
  const { element, unsafe, pasted } = terminal();
  element.setAttribute("data-browsing", "true");
  const data = new DataTransfer();
  data.setData("text/plain", "git status");
  expect(drop(element, data).defaultPrevented).toBe(false);
  expect([pasted, unsafe]).toEqual([[], []]);
});
