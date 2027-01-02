import type { ViewerSelection, ViewerState } from "@doriface/protocol/panels";
import { Spinner } from "@doriface/ui";
import { type ReactNode, Suspense, lazy, useEffect, useMemo, useState } from "react";
import type { CodeSelection } from "../code/code-file.tsx";
import { LazyCodeFile } from "../code/lazy.tsx";
import { isMarkdown, type ReadImage } from "./markdown-links.ts";
import {
  CopyButton,
  FullWidthToggle,
  MarkdownModes,
  type MarkdownMode,
  ViewerFooter,
  WrapToggle,
} from "./text-controls.tsx";
import { languageOf, lineCount, lineEnding, markdownFacts } from "./text-facts.ts";
import { useBoxValue } from "./use-box-size.ts";
import type { ViewerControl } from "./viewer-control.ts";
import { fileName, formatSize } from "./viewer-kind.ts";

const LazyMarkdownView = lazy(() => import("./markdown-view.tsx"));

/** Below this width a Markdown file opens on its page alone; wider, its source and page side by side. */
const SPLIT_MIN_PX = 900;

function Loading({ path }: { readonly path: string }) {
  return (
    <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
      <Spinner /> Opening {fileName(path)}…
    </p>
  );
}

/** The pane's selection clipped to the file's lines; a selection that starts past the last line marks nothing. */
const clipSelection = (selection: ViewerSelection | undefined, lines: number): CodeSelection | undefined =>
  selection === undefined || selection.startLine > lines
    ? undefined
    : { startLine: selection.startLine, endLine: Math.min(selection.endLine, lines) };

/** The line the pane's props point at (`scroll: { line }`), from 1; a pixel scroll is not a line. */
const lineOf = (state: ViewerState | null): number | undefined =>
  state?.scroll !== undefined && "line" in state.scroll ? state.scroll.line : undefined;

const plural = (count: number, one: string): string => `${count.toLocaleString("en")} ${one}${count === 1 ? "" : "s"}`;

function TextFooter({ path, text, size }: { readonly path: string; readonly text: string; readonly size: number }) {
  return (
    <ViewerFooter
      start={
        <>
          <span className="font-medium text-foreground">{languageOf(path)}</span>
          <span>UTF-8</span>
          <span>{lineEnding(text)}</span>
          <span>{plural(lineCount(text), "line")}</span>
        </>
      }
      end={<span>{formatSize(size)}</span>}
    />
  );
}

function MarkdownFooter({ text }: { readonly text: string }) {
  const facts = useMemo(() => markdownFacts(text), [text]);
  return (
    <ViewerFooter
      start={
        <>
          <span className="font-medium text-foreground">Markdown</span>
          <span>{plural(facts.lines, "line")}</span>
          <span>{plural(facts.words, "word")}</span>
        </>
      }
      end={
        <span>
          {[
            plural(facts.headings, "heading"),
            plural(facts.tables, "table"),
            plural(facts.codeBlocks, "code block"),
          ].join(" · ")}
        </span>
      }
    />
  );
}

function useTextMode(path: string, state: ViewerState | null) {
  const markdown = isMarkdown(path);
  const line = lineOf(state);
  const find = state?.find;
  const startLine = state?.selection?.startLine;
  const endLine = state?.selection?.endLine;
  const [box, wide] = useBoxValue(({ width }) => width >= SPLIT_MIN_PX, false);
  const [chosen, setChosen] = useState<MarkdownMode | null>(null);
  const mode: MarkdownMode = markdown ? (chosen ?? (wide ? "split" : "preview")) : "source";
  useEffect(() => {
    if (line !== undefined || (find ?? "") !== "" || startLine !== undefined || endLine !== undefined) {
      setChosen((current) => (current === "split" ? current : "source"));
    }
  }, [line, find, startLine, endLine]);
  return { box, markdown, mode, setChosen, line, find };
}

/**
 * A text file in Pierre's code view (mockup 01) with AutoRAG-app's Quick Look interaction around it: wrap and copy in
 * the header, and a footer naming the language, encoding, line ending and line count. A Markdown file offers Source,
 * Split and Preview (Split when the pane is wide enough). Both load with the viewer, never at app start. The pane's
 * props steer it after it opens (#3195): `scroll.line` brings a line into view and marks it, `wrap` wraps long lines,
 * `find` marks matches, `selection` marks lines until it is cleared (#5172), and `fullWidth` lays the Markdown page
 * across the pane. A Markdown page shows its source for a line, a find or a selection, since the page has no lines.
 */
export function TextView({
  path,
  data,
  size,
  control,
  readImage,
  header,
}: {
  readonly path: string;
  readonly data: Uint8Array;
  readonly size: number;
  readonly control: ViewerControl;
  readonly readImage: ReadImage;
  readonly header: (controls: ReactNode) => ReactNode;
}) {
  const text = useMemo(() => new TextDecoder().decode(data), [data]);
  // An editor numbers lines without a row for the final line break, as the footer counts them (mockup 01: 8 lines).
  const shown = useMemo(() => text.replace(/\r?\n$/, ""), [text]);
  const { box, markdown, mode, setChosen, line, find } = useTextMode(path, control.state);
  const { wrap = false, fullWidth = false } = control.state ?? {};
  // Keyed by its two numbers, so the mark is redrawn when the selection changes, not on every render.
  const startLine = control.state?.selection?.startLine;
  const endLine = control.state?.selection?.endLine;
  const selection = useMemo(() => {
    const range = startLine === undefined || endLine === undefined ? undefined : { startLine, endLine };
    return clipSelection(range, lineCount(text));
  }, [startLine, endLine, text]);

  const source = (
    <LazyCodeFile
      name={fileName(path)}
      text={shown}
      wrap={wrap}
      {...(line === undefined ? {} : { line })}
      {...(find === undefined ? {} : { find })}
      {...(selection === undefined ? {} : { selection })}
    />
  );
  const page = <LazyMarkdownView path={path} text={text} readImage={readImage} fullWidth={fullWidth} />;
  const showsSource = mode !== "preview";
  return (
    <>
      {header(
        <span className="flex shrink-0 items-center gap-1">
          {markdown ? <MarkdownModes mode={mode} onMode={setChosen} /> : null}
          {mode !== "source" ? (
            <FullWidthToggle fullWidth={fullWidth} onFullWidth={(next) => control.onChange({ fullWidth: next })} />
          ) : null}
          {showsSource ? <WrapToggle wrap={wrap} onWrap={(next) => control.onChange({ wrap: next })} /> : null}
          <CopyButton text={text} />
        </span>,
      )}
      <div ref={box} data-selectable className="flex min-h-0 flex-1">
        <Suspense fallback={<Loading path={path} />}>
          {mode === "split" ? (
            <>
              <div data-slot="viewer-text" className="flex min-w-0 flex-1 basis-0 flex-col">
                {source}
              </div>
              <div data-slot="viewer-markdown" className="flex min-w-0 flex-1 basis-0 flex-col border-l border-border">
                {page}
              </div>
            </>
          ) : (
            <div data-slot={showsSource ? "viewer-text" : "viewer-markdown"} className="flex min-w-0 flex-1 flex-col">
              {showsSource ? source : page}
            </div>
          )}
        </Suspense>
      </div>
      {markdown ? <MarkdownFooter text={text} /> : <TextFooter path={path} text={text} size={size} />}
    </>
  );
}
