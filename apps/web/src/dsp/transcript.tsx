import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { JumpButton } from "../terminal/jump-button.tsx";
import type { DspNode } from "./document.ts";
import { Children } from "./kinds.tsx";

/** How near the end counts as at it. */
const END_PX = 24;

const isAtEnd = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement): boolean =>
  scrollHeight - scrollTop - clientHeight < END_PX;

interface Stood {
  readonly top: number;
  readonly last: Element | null;
  readonly at: number;
}

/**
 * How far the person moved the view up from where it stood. The scroll position alone does not tell: the browser raises
 * it when something above grows. The last turn then stays where it is in the view, and a scroll moves it.
 */
const movedUp = (view: HTMLElement, stood: Stood | null): number =>
  stood?.last?.isConnected !== true || view.scrollTop === stood.top
    ? 0
    : stood.last.getBoundingClientRect().top - stood.at;

/**
 * The session's transcript. It follows new output until the person scrolls up or opens something at the end: a dock that
 * grows or a window that shrinks takes the end off the screen too, and must not stop it.
 */
export function Transcript({ main, refocus }: { readonly main: DspNode | undefined; readonly refocus: () => void }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const column = useRef<HTMLDivElement | null>(null);
  const following = useRef(true);
  /** Where the scroll position and the last turn stood while the end was followed. */
  const stood = useRef<Stood | null>(null);
  /** What a press opens grows downward from there; only the program's own output is followed. */
  const pressed = useRef(false);
  /** What the transcript held when the person left its end; null while it is followed. */
  const [leftAt, setLeftAt] = useState<{ readonly main: DspNode | undefined } | null>(null);

  const note = useCallback((view: HTMLElement): void => {
    const last = column.current?.lastElementChild ?? null;
    stood.current = { top: view.scrollTop, last, at: last?.getBoundingClientRect().top ?? 0 };
  }, []);
  const follow = useCallback(
    (view: HTMLElement): void => {
      following.current = true;
      // Not when it is there already: in Firefox a write ends a turn of the wheel that has just begun.
      if (view.scrollHeight - view.scrollTop - view.clientHeight >= 1) view.scrollTop = view.scrollHeight;
      note(view);
      setLeftAt(null);
    },
    [note],
  );
  const leave = useCallback((): void => {
    if (following.current) setLeftAt({ main });
    following.current = false;
  }, [main]);
  /** `output`: the program's own, which is followed from anywhere near the end. */
  const settle = useCallback(
    (output: boolean): void => {
      const view = scroller.current;
      // In a hidden tab every size reads 0, which is no end to be at.
      if (view === null || view.clientHeight === 0 || !following.current) return;
      // This can run before the browser reports a scroll, and in the midst of one.
      const up = movedUp(view, stood.current);
      if (up <= (output ? END_PX : 1) && (isAtEnd(view) || !pressed.current)) follow(view);
      else if (!isAtEnd(view)) leave();
    },
    [follow, leave],
  );

  useLayoutEffect(() => {
    settle(true);
    pressed.current = false;
  }, [main, settle]);
  useEffect(() => {
    if (scroller.current === null || column.current === null) return undefined;
    const sizes = new ResizeObserver(() => settle(false));
    sizes.observe(scroller.current);
    sizes.observe(column.current);
    return () => sizes.disconnect();
  }, [settle]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={({ currentTarget: view }) => {
          if (view.clientHeight === 0) return;
          if (isAtEnd(view)) {
            // The first steps of a scroll away are near the end too: they are measured from where it began.
            if (!following.current || movedUp(view, stood.current) <= 1) note(view);
            following.current = true;
            setLeftAt(null);
          } else if (movedUp(view, stood.current) > 1) leave();
        }}
        onClickCapture={() => {
          pressed.current = true;
        }}
      >
        <div ref={column} className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-4 pb-5 pt-6">
          {main === undefined ? null : <Children nodes={main.c} />}
        </div>
      </div>
      {/* The surface gives the terminal the keyboard on a mouse-up, which on a phone would raise the soft keyboard. */}
      <div className="contents" onMouseUp={(event) => event.stopPropagation()}>
        {leftAt === null ? null : (
          <JumpButton
            unread={leftAt.main !== main}
            className="right-4 bottom-2"
            onJump={() => {
              if (scroller.current !== null) follow(scroller.current);
            }}
            refocus={refocus}
          />
        )}
      </div>
    </div>
  );
}
