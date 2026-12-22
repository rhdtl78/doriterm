import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { useSurface } from "./interaction.tsx";
import { num, str } from "./props.ts";
import { records } from "./spans.tsx";

/**
 * The composer's own slash-command autocomplete: open while the first token being typed is `/` plus a run of
 * non-space characters that matches at least one of omo's own commands, right above the composer in normal
 * document flow (the dock is pinned to the bottom of the viewport, so a dropdown below it would run off-screen).
 * Up/Down, Enter/Tab and Escape are handled by the extension's own key interception while this is open; a click
 * sends the same "pick" event a keyboard Enter would (2026-12-22 backlog: composer 슬래시 커맨드).
 */
export function SlashMenu({ node: { id, p } }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const items = records(p["items"]);
  const index = num(p["index"]) ?? 0;
  if (items.length === 0) return null;
  return (
    <div
      role="listbox"
      aria-label="Slash commands"
      className="sf-slash-menu mb-1 flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
    >
      {items.map((item, itemIndex) => {
        const name = str(item["name"]) ?? "";
        const description = str(item["description"]);
        return (
          <div
            key={name}
            role="option"
            aria-selected={itemIndex === index}
            onClick={() => {
              if (surface !== null) surface.send({ ev: "pick", id, index: itemIndex });
            }}
            className={cn(
              "flex min-w-0 items-center gap-2 rounded px-2 py-1",
              itemIndex === index ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            <span className="shrink-0 font-medium text-foreground">/{name}</span>
            {description === undefined || description === "" ? null : (
              <span className="min-w-0 truncate">{description}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
