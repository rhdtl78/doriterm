import { Button, SegmentedControl, SettingRow } from "@doriface/ui";
import { statusLine, useUpdateState } from "./use-update-state.ts";
import type { UpdateChannel } from "@doriface/protocol/desktop";
import type { UpdateSetting } from "../desktop/update-setting.ts";

const CHANNELS = [
  { value: "stable", label: "Stable" },
  { value: "beta", label: "Beta" },
] as const;

/**
 * The desktop app's Update channel (#1969): stable by default, beta for prereleases. The control waits for the shell's
 * saved channel and goes back when the shell did not keep a change; the description is the updater's status.
 */
export function UpdateChannelRow({ setting }: { readonly setting: UpdateSetting }) {
  const { channel, setChannel, status } = useUpdateState(setting);
  const change = (next: UpdateChannel): void => {
    const was = channel;
    setChannel(next);
    setting.setChannel(next).then(
      (kept) => kept || setChannel(was),
      (error: unknown) => {
        console.error(`update channel: ${String(error)}`);
        setChannel(was);
      },
    );
  };
  const busy = status?.state === "checking" || status?.state === "downloading";
  return (
    <SettingRow
      title="Update channel"
      description={statusLine(status)}
      control={
        <div className="flex items-center gap-2">
          {channel === null ? null : (
            <SegmentedControl<UpdateChannel>
              label="Update channel"
              options={CHANNELS}
              value={channel}
              onValueChange={change}
            />
          )}
          <Button disabled={busy} onClick={() => void setting.check()}>
            Check now
          </Button>
        </div>
      }
    />
  );
}
