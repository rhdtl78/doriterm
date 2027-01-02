import { Button } from "@doriface/ui";
import { useState } from "react";
import { terminalConfigStore } from "../ghostty/config-store.ts";
import { mergeConfig, parseGhosttyConfig, type LineStatus, type ParsedConfig } from "../ghostty/parse.ts";
import { download } from "./download.ts";
import { ImportFileButton } from "./import-file-button.tsx";
import { ImportLinesDialog } from "./import-lines-dialog.tsx";
import { serializeGhosttyConfig } from "../ghostty/serialize.ts";

const STATUS: Readonly<
  Record<LineStatus, { readonly label: string; readonly tone: "done" | "neutral" | "working" | "blocked" }>
> = {
  applies: { label: "Applies", tone: "done" },
  "new-terminals": { label: "New terminals", tone: "done" },
  unsupported: { label: "Not applied", tone: "neutral" },
  invalid: { label: "Invalid", tone: "blocked" },
  unknown: { label: "Unknown", tone: "working" },
};

export function ImportPreview({ parsed, onClose }: { readonly parsed: ParsedConfig; readonly onClose: () => void }) {
  const counts: Record<LineStatus, number> = { applies: 0, "new-terminals": 0, unsupported: 0, invalid: 0, unknown: 0 };
  for (const line of parsed.lines) counts[line.status] += 1;
  const applied = counts.applies + counts["new-terminals"];
  const skipped = counts.invalid + counts.unknown;
  return (
    <ImportLinesDialog
      title="Import this Ghostty config?"
      description={`${applied} ${applied === 1 ? "key applies" : "keys apply"}, ${counts.unsupported} kept but not applied, ${skipped} skipped.`}
      lines={parsed.lines.map(({ line, key, value, status, reason }) => ({
        line,
        text: `${key} = ${value}`,
        reason,
        ...STATUS[status],
      }))}
      empty={parsed.config.size === 0}
      onImport={() => void terminalConfigStore.update((current) => mergeConfig(current, parsed.config))}
      onClose={onClose}
    />
  );
}

/** Choose a Ghostty config file to preview, or download the current settings as one. */
export function ImportExport({ readOnly }: { readonly readOnly: boolean }) {
  const [parsed, setParsed] = useState<ParsedConfig | null>(null);
  return (
    <div className="contents">
      <ImportFileButton disabled={readOnly} onRead={(text) => setParsed(parseGhosttyConfig(text))}>
        Import Ghostty config…
      </ImportFileButton>
      <Button
        size="sm"
        onClick={() =>
          void terminalConfigStore.loaded.then(() =>
            download("ghostty-config", serializeGhosttyConfig(terminalConfigStore.config)),
          )
        }
      >
        Export
      </Button>
      {parsed === null ? null : <ImportPreview parsed={parsed} onClose={() => setParsed(null)} />}
    </div>
  );
}
