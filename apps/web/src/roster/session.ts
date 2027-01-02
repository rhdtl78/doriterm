import type { Terminal } from "@doriface/protocol";

/**
 * A terminal as the workspace shows it: hc's terminal, plus the marks this client adds. `offline` is a machine that
 * cannot be reached now, so hc's last picture of its terminal stays live until it is back (`withReach`); `seen` is a
 * finish this screen has already looked at (`withAttention`); `handed` is an agent waiting for the person to give a page
 * back (handed-pages.ts). hc's own state is untouched by any of them.
 */
export type Session = Terminal & { readonly offline?: true; readonly seen?: true; readonly handed?: true };
