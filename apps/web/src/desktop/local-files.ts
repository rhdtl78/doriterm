import { shellWith } from "./bridge.ts";

/** A file the desktop app found on this computer's disk, and the hc core that runs here. */
export interface Holder {
  readonly path: string;
  readonly core: string;
}

/**
 * Where the desktop app finds a pasted or dropped file on this computer's disk, with the hc core that runs here (#3224);
 * null outside the desktop app or in a build without it. A file no disk backs (a screenshot) has no holder.
 */
export function desktopHolder(scope: object = globalThis): ((file: File) => Promise<Holder | null>) | null {
  const shell = shellWith(["pathForFile", "localCore"], scope);
  if (shell === null) return null;
  return async (file) => {
    const path = shell.pathForFile(file);
    if (path === "") return null;
    const core = await shell.localCore();
    return core === null || core === "" ? null : { path, core };
  };
}
