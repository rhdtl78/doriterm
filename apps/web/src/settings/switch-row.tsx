import { SettingRow, Switch } from "@doriface/ui";
import type { ComponentProps, ReactNode } from "react";

type SwitchRowProps = Pick<ComponentProps<typeof Switch>, "checked" | "onCheckedChange" | "disabled"> & {
  readonly title: string;
  readonly description: ReactNode;
  /** The switch's name where the title alone does not say what it turns on. */
  readonly label?: string;
  /** Why the setting cannot apply here, in words: the row says it, and the switch reads off and takes no click. */
  readonly disabledReason?: string | undefined;
  readonly [data: `data-${string}`]: string | undefined;
};

/** A setting that is on or off, its switch beside it at every width. */
export function SwitchRow({ title, description, label = title, disabledReason, ...control }: SwitchRowProps) {
  const row = { inline: true, title, description };
  if (disabledReason === undefined) return <SettingRow {...row} control={<Switch aria-label={label} {...control} />} />;
  // Controlled here too: the same switch becomes the live one once the reason goes, and one that started uncontrolled
  // would keep showing off.
  return (
    <SettingRow
      {...row}
      disabledReason={disabledReason}
      control={(reason) => <Switch aria-label={label} checked={false} disabled {...reason} />}
    />
  );
}
