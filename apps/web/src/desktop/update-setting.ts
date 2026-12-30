import type { UpdateBridge, UpdateChannel, UpdateNotice } from "@doriface/protocol/desktop";
import { desktopShell, shellWith } from "./bridge.ts";

export interface UpdateSetting {
  channel(): Promise<UpdateChannel | null>;
  /** Resolves false when the shell did not keep it. */
  setChannel(channel: UpdateChannel): Promise<boolean>;
  check(): Promise<void>;
  /** The status now, then every change, until the answered function is called. */
  readonly onStatus: UpdateBridge["onUpdateStatus"];
}

/** Install updates automatically: the shell's saved switch, and changing it. */
export interface AutoInstallSetting {
  read(): Promise<boolean>;
  /** Resolves false when the shell did not keep it. */
  set(enabled: boolean): Promise<boolean>;
}

/** The shell's Install updates automatically, or null outside the desktop app. */
export function desktopAutoInstallSetting(scope: object = globalThis): AutoInstallSetting | null {
  const shell = shellWith(["autoInstallUpdates", "setAutoInstallUpdates"], scope);
  if (shell === null) return null;
  return {
    // Null in a build without an updater: nothing installs on its own there.
    read: async () => (await shell.autoInstallUpdates()) === true,
    set: shell.setAutoInstallUpdates,
  };
}

/** Calls `listener` with each update notice the shell sends until the answered function is called. */
export const onDesktopUpdateNotice = (
  listener: (notice: UpdateNotice) => void,
  scope: object = globalThis,
): (() => void) => desktopShell(scope)?.onUpdateNotice?.(listener) ?? (() => undefined);

/** The shell's update channel and status, or null outside the desktop app. */
export function desktopUpdateSetting(scope: object = globalThis): UpdateSetting | null {
  const shell = shellWith(["updateChannel", "setUpdateChannel", "checkForUpdates", "onUpdateStatus"], scope);
  if (shell === null) return null;
  return {
    channel: shell.updateChannel,
    setChannel: shell.setUpdateChannel,
    check: shell.checkForUpdates,
    onStatus: shell.onUpdateStatus,
  };
}
