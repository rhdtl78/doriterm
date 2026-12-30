import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { UpdateStatus } from "@doriface/protocol/desktop";
import { desktopUpdateSetting } from "../desktop/update-setting.ts";
import { statusLine } from "./use-update-state.ts";
import { UpdateChannelRow } from "./update-channel-row.tsx";

test("each updater state has its own line, and a failed check, a stall and a too-old build are told apart", () => {
  const lines: [UpdateStatus | null, string][] = [
    [null, "Updates come from get.doriterm.com."],
    [{ state: "current" }, "Doriterm is up to date."],
    [{ state: "downloading", version: "0.1.17", percent: 42 }, "Downloading Doriterm 0.1.17 (42%)."],
    [{ state: "ready", version: "0.1.17" }, "Doriterm 0.1.17 is downloaded; restart to install it."],
    [
      { state: "failed", reason: "check", message: "net::ERR_NAME_NOT_RESOLVED" },
      "The update check failed: net::ERR_NAME_NOT_RESOLVED",
    ],
    [
      {
        state: "failed",
        reason: "stalled",
        message: "The download of 0.1.17 has made no progress for ten minutes; it keeps waiting on the connection.",
      },
      "The download of 0.1.17 has made no progress for ten minutes; it keeps waiting on the connection.",
    ],
    [
      { state: "failed", reason: "below-floor", message: "Doriterm 0.1.9 is older than 0.1.10" },
      "Doriterm 0.1.9 is older than 0.1.10",
    ],
    [
      { state: "failed", reason: "download", message: "sha512 checksum mismatch" },
      "The update download failed: sha512 checksum mismatch",
    ],
  ];
  for (const [status, line] of lines) expect(statusLine(status)).toBe(line);
});

test("the row is offered only by a shell that has an updater, and hands on what it says", async () => {
  expect(desktopUpdateSetting({})).toBeNull();
  expect(desktopUpdateSetting({ doriface: { updateChannel: async () => "beta" } })).toBeNull();
  const kept: unknown[] = [];
  const statuses: unknown[] = [];
  const setting = desktopUpdateSetting({
    doriface: {
      updateChannel: async () => "beta",
      setUpdateChannel: async (channel: unknown) => kept.push(channel) > 0,
      checkForUpdates: async () => undefined,
      onUpdateStatus: (listener: (status: unknown) => void) => {
        listener({ state: "downloading", version: "0.1.17", percent: 42 });
        listener(null);
        return () => undefined;
      },
    },
  });
  if (setting === null) throw new Error("a full bridge offers the setting");
  expect(await setting.channel()).toBe("beta");
  expect(await setting.setChannel("beta")).toBe(true);
  expect(kept).toEqual(["beta"]);
  setting.onStatus((status) => statuses.push(status))();
  expect(statuses).toEqual([{ state: "downloading", version: "0.1.17", percent: 42 }, null]);

  const html = renderToStaticMarkup(<UpdateChannelRow setting={setting} />);
  expect(html).toContain("Update channel");
  expect(html).toContain("Check now");
});

test("the status listener the row adds is removed again, so opening Settings again does not pile them up (#1982)", () => {
  let live = 0;
  const setting = desktopUpdateSetting({
    doriface: {
      updateChannel: async () => "stable",
      setUpdateChannel: async () => true,
      checkForUpdates: async () => undefined,
      onUpdateStatus: () => {
        live += 1;
        return () => {
          live -= 1;
        };
      },
    },
  });
  if (setting === null) throw new Error("a full bridge offers the setting");
  const stops = [setting.onStatus(() => undefined), setting.onStatus(() => undefined)];
  expect(live).toBe(2);
  for (const stop of stops) stop();
  expect(live).toBe(0);
});
