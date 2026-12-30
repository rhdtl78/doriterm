import type { OpenPathAnswer, OpenPathMode } from "@doriface/protocol/desktop";
import { shellWith } from "./bridge.ts";

export interface DesktopOpener {
  /** Whether the shell runs on a Mac, where Cmd+Click opens; Ctrl+Click elsewhere. */
  readonly mac: boolean;
  /** Whether a file of the core `coreId` (the connection's own, `on` null) is on this computer's disk. */
  holds(coreId: string, on: string | null): Promise<boolean>;
  open(path: string, mode: OpenPathMode): Promise<OpenPathAnswer>;
}

/**
 * Open in default app and Show in folder (#3411): only in the desktop app, and only for a file of the core that runs
 * on this computer; a file of another machine is never handed to this computer's shell. Null outside the desktop app.
 */
export function desktopOpener(scope: object = globalThis): DesktopOpener | null {
  const shell = shellWith(["openPath", "localCore", "platform"], scope);
  if (shell === null) return null;
  return {
    mac: shell.platform === "darwin",
    holds: async (coreId, on) => on === null && coreId !== "" && (await shell.localCore()) === coreId,
    open: shell.openPath,
  };
}

/** Words for a refusal, for a toast; null when the shell did what was asked. */
export function openPathProblem(answer: OpenPathAnswer): string | null {
  if (!("refused" in answer)) return null;
  switch (answer.refused) {
    case "missing":
      return "The file is no longer on this computer.";
    case "invalid":
      return "The path is not one this computer can open.";
    case "gesture":
      return "Click again to open it.";
    case "failed":
      return answer.reason;
  }
}

/** Cmd+Click on a Mac, Ctrl+Click elsewhere: open in the default app instead of the in-app viewer. */
export const opensWithSystem = (
  event: { readonly metaKey: boolean; readonly ctrlKey: boolean },
  mac: boolean,
): boolean => (mac ? event.metaKey : event.ctrlKey);
