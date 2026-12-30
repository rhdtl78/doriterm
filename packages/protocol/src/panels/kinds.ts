import { DEVICES_MOD } from "../layout/tree.ts";

/** Every kind of panel the expanded workspace draws (#3130). A kind is a concept; its mod names are below. */
export const PANEL_KINDS = ["files", "changes", "browser", "viewer", "devices", "palette", "sessions"] as const;
export type PanelKind = (typeof PANEL_KINDS)[number];

export type ViewerAs = "text" | "image" | "pdf";

/** The layout-document mod of each kind that is drawn as a pane. Shipped names never change (docs/design/panels.md). */
export const PANEL_MODS = {
  files: "doriterm.files",
  changes: "doriterm.changes",
  browser: "doriterm.browser",
  viewer: { text: "doriterm.file", image: "doriterm.image", pdf: "doriterm.pdf" },
  devices: DEVICES_MOD,
  sessions: "doriterm.sessions",
} as const satisfies Partial<Record<PanelKind, string | Readonly<Record<ViewerAs, string>>>>;
