import { useEffect, useState } from "react";
import type { UpdateChannel, UpdateStatus } from "@doriface/protocol/desktop";
import type { UpdateSetting } from "../desktop/update-setting.ts";

/** One line per updater state, so a failed check, a stalled download and a build too old to update are each named. */
export function statusLine(status: UpdateStatus | null): string {
  if (status === null) return "Updates come from get.doriterm.com.";
  switch (status.state) {
    case "idle":
      return "Doriterm checks for updates at launch and every four hours.";
    case "checking":
      return "Checking for an update…";
    case "current":
      return "Doriterm is up to date.";
    case "downloading":
      return `Downloading Doriterm ${status.version} (${status.percent}%).`;
    case "ready":
      return `Doriterm ${status.version} is downloaded; restart to install it.`;
    case "failed":
      if (status.reason === "check") return `The update check failed: ${status.message}`;
      if (status.reason === "download") return `The update download failed: ${status.message}`;
      return status.message;
  }
}

/** The shell's saved channel and the updater's status, subscribed while mounted and stopped on unmount (#2252). */
export function useUpdateState(setting: UpdateSetting) {
  const [channel, setChannel] = useState<UpdateChannel | null>(null);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    let live = true;
    setting.channel().then(
      (saved) => live && setChannel(saved),
      (error: unknown) => console.error(`update channel: ${String(error)}`),
    );
    const stop = setting.onStatus((next) => live && setStatus(next));
    return () => {
      live = false;
      stop();
    };
  }, [setting]);
  return { channel, setChannel, status };
}
