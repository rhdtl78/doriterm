import { useEffect, useState } from "react";
import { SwitchRow } from "./switch-row.tsx";

/** A switch the desktop shell keeps across launches: its saved value, and changing it. */
export interface SavedSwitch {
  read(): Promise<boolean>;
  /** Resolves false when the shell did not keep it. */
  set(enabled: boolean): Promise<boolean>;
}

/**
 * A switch the desktop shell keeps across launches: it takes no click until the shell's saved answer arrives, and goes
 * back to what it was when the shell did not keep a change.
 */
export function SavedSwitchRow({
  title,
  description,
  setting,
}: {
  readonly title: string;
  readonly description: string;
  readonly setting: SavedSwitch;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setting.read().then(
      (saved) => live && setEnabled(saved),
      (error: unknown) => console.error(`${title}: ${String(error)}`),
    );
    return () => {
      live = false;
    };
  }, [setting, title]);
  const change = (checked: boolean): void => {
    setEnabled(checked);
    setting.set(checked).then(
      (kept) => kept || setEnabled(!checked),
      (error: unknown) => {
        console.error(`${title}: ${String(error)}`);
        setEnabled(!checked);
      },
    );
  };
  return (
    <SwitchRow
      title={title}
      description={description}
      checked={enabled ?? false}
      disabled={enabled === null}
      onCheckedChange={change}
    />
  );
}
