import type { EntrySpot } from "@doriface/protocol/layout";
import type { Space } from "@doriface/ui";
import type { TabShape } from "./tab-shape.ts";

/**
 * A space of a layout document, with the terminals its tabs show (live or not), in tab order.
 * `dir`: where the space is, its folder, else its first live terminal's directory; empty when neither is known.
 */
export type ListedSpace = Space & {
  readonly addresses: readonly string[];
  /** Each tab once, in tab order, with its panes' addresses (live or not), so a split tab counts as one. */
  readonly tabPanes: readonly (readonly string[])[];
  /** Each tab's own name, as saved (empty when unnamed), in the order of `tabPanes`. */
  readonly tabNames: readonly string[];
  /** Whether each tab is pinned (#1561), in the order of `tabPanes`. */
  readonly tabPins: readonly boolean[];
  /** Each tab's panes as laid out, in the order of `tabPanes`; absent where a space was built without its layout. */
  readonly tabShapes?: readonly (TabShape | null)[];
  /** Each tab's key in the layout (`tabKey`), in the order of `tabPanes`: what opens a pane of it that shows no terminal. */
  readonly tabKeys?: readonly string[];
  /** Its place among the spaces sharing its id in the layout document (#5388). */
  readonly spot?: EntrySpot;
  readonly dir: string;
};
