import { extname, isAbsolute, normalize } from "node:path";
import type { OpenPathAnswer, OpenPathMode } from "@doriface/protocol/desktop";
import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";
import { documentExtensions } from "./open-path-types.ts";

/** What the shell knows of a path on this computer's disk; null when nothing is there. */
export interface PathFacts {
  readonly file: boolean;
  readonly directory: boolean;
  /** Any execute bit set (POSIX); always false on Windows. */
  readonly executable: boolean;
}

export interface OpenPathDeps {
  readonly platform: NodeJS.Platform;
  readonly stat: (path: string) => Promise<PathFacts | null>;
  /** The real path of the file the OS would open (links followed); null when it cannot be resolved. */
  readonly resolve: (path: string) => Promise<string | null>;
  /** The content type the desktop reports for a file; asked only for an extensionless file on Linux. */
  readonly mimeType: (path: string) => Promise<string | null>;
  /** Electron's `shell.openPath`: the OS default app, never a shell; resolves "" on success, else the OS's reason. */
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
}

/**
 * Whether the OS may be handed `target` to open: a regular file with no execute bit whose type is a known document, so
 * a click in Files never starts a program (#3411). An extensionless file keeps opening on macOS and Windows, which start
 * nothing from it without an execute bit; on Linux the opener picks by content, so only text opens.
 */
export async function opensAsDocument(
  target: string,
  facts: PathFacts,
  deps: Pick<OpenPathDeps, "platform" | "mimeType">,
): Promise<boolean> {
  if (!facts.file || facts.directory || facts.executable) return false;
  const ext = extname(target).toLowerCase();
  if (ext === "") return deps.platform !== "linux" || ((await deps.mimeType(target)) ?? "").startsWith("text/");
  return documentExtensions(deps.platform).has(ext);
}

/** The path as the shell takes it: absolute, already normal, no NUL; undefined for anything else. */
export function localPath(candidate: unknown): string | undefined {
  if (typeof candidate !== "string" || candidate === "" || candidate.length > 4096) return undefined;
  if (candidate.includes("\0") || !isAbsolute(candidate)) return undefined;
  return normalize(candidate) === candidate ? candidate : undefined;
}

/**
 * Opens a file on this computer in its default app, or shows it in its folder (#3411). Only an absolute path to
 * something that exists is taken. The file that would open (links followed) decides: anything but a known document
 * type is shown in its folder instead. The OS is always handed the clicked path.
 */
export async function openLocalPath(candidate: unknown, mode: unknown, deps: OpenPathDeps): Promise<OpenPathAnswer> {
  const path = localPath(candidate);
  if (path === undefined || (mode !== "open" && mode !== "reveal")) return { refused: "invalid" };
  const facts = await deps.stat(path);
  if (facts === null || (!facts.file && !facts.directory)) return { refused: "missing" };
  const reveal = (): OpenPathAnswer => {
    deps.showItemInFolder(path);
    return { revealed: true };
  };
  if ((mode satisfies OpenPathMode) === "reveal") return reveal();
  const target = await deps.resolve(path);
  if (target === null) return { refused: "missing" };
  const targetFacts = target === path ? facts : await deps.stat(target);
  if (targetFacts === null) return { refused: "missing" };
  if (!(await opensAsDocument(target, targetFacts, deps))) return reveal();
  const failed = await deps.openPath(path);
  return failed === "" ? { opened: true } : { refused: "failed", reason: failed };
}

export interface OpenPathIpcDeps extends OpenPathDeps {
  readonly origin: string;
  /** The page's own click or key just before, as the main process saw it; used up either way (#2656). */
  readonly takeGesture: (contentsId: number) => boolean;
}

/** Open in default app (#3411): only the app's page, only right after the person's own click or key. */
export function openPathHandler(
  deps: OpenPathIpcDeps,
): (event: IpcSender, candidate: unknown, mode: unknown) => Promise<OpenPathAnswer> {
  return async (event, candidate, mode) => {
    assertAppFrame(event, deps.origin);
    const id = event.sender?.id;
    if (id === undefined || !deps.takeGesture(id)) return { refused: "gesture" };
    return openLocalPath(candidate, mode, deps);
  };
}
