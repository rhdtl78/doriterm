import { Badge, ConfirmDialog } from "@doriface/ui";
import type { ComponentProps } from "react";

export interface ImportLine {
  readonly line: number;
  readonly text: string;
  readonly tone: ComponentProps<typeof Badge>["tone"];
  readonly label: string;
  readonly reason: string | undefined;
}

export interface ImportLinesDialogProps {
  readonly title: string;
  readonly description: string;
  readonly lines: readonly ImportLine[];
  /** No line applies, so there is nothing to import. */
  readonly empty: boolean;
  readonly onImport: () => void;
  readonly onClose: () => void;
}

/** What importing a file would do, line by line, before it is done. */
export function ImportLinesDialog({ title, description, lines, empty, onImport, onClose }: ImportLinesDialogProps) {
  return (
    <ConfirmDialog
      title={title}
      description={description}
      className="w-[min(36rem,calc(100%-2rem))]"
      action="Import"
      variant="primary"
      disabled={empty}
      onConfirm={() => {
        onImport();
        onClose();
      }}
      onCancel={onClose}
    >
      <ul className="flex max-h-72 flex-col overflow-auto rounded-md border border-border font-mono text-sm">
        {lines.map(({ line, text, tone, label, reason }) => (
          <li
            key={line}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-2.5 py-1.5 last:border-b-0"
          >
            <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{line}</span>
            <span title={text} className="min-w-0 flex-1 truncate text-foreground">
              {text}
            </span>
            <Badge tone={tone}>{label}</Badge>
            {reason === undefined ? null : (
              <span className="basis-full pl-9 font-sans text-prose text-muted-foreground">{reason}</span>
            )}
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
