import {
  cn,
  DURATION,
  motionTiming,
  useShownAfter,
  type MotionTiming,
  LoadingStatus,
  type LoadingStatusProps,
} from "@doriface/ui";
import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { TerminalOpeningMatrix, useOpeningReducedMotion } from "./terminal-opening-matrix.tsx";

/** Compositor-only fade-in timing for the terminal opening stage: smooth decelerate without a frame-1 pop. */
function openingEnterTiming(reduced: boolean): MotionTiming {
  return reduced ? { duration: DURATION.micro, easing: "linear" } : motionTiming("card", "enter");
}

/** Compositor-only fade-out timing for the terminal opening overlay: shorter than enter, dissolves cleanly. */
function openingExitTiming(reduced: boolean): MotionTiming {
  return reduced ? { duration: DURATION.micro, easing: "linear" } : motionTiming("standard", "standard");
}

/**
 * On `surface="terminal"`, once the wait crosses the show delay the overlay fades in a theme-native inward-converging
 * cipher field with no visible center pill or spinner (an `sr-only` status text keeps assistive tech informed; under
 * `prefers-reduced-motion` / `Animation: Off`, a single crisp static inward-depth frame renders with zero rAF). When
 * the wait ends, the `role="status"` landmark clears immediately while the visual layer dissolves smoothly on the
 * compositor (with a subtle `scale(1 -> 1.04)` entry pull when motion is enabled) to reveal the live terminal.
 */
export function QuietBusy(props: LoadingStatusProps & { readonly surface?: "chrome" | "terminal" }) {
  return props.surface === "terminal" ? <TerminalBusy {...props} /> : <LoadingStatus {...props} />;
}

function TerminalBusy({ label, text, className, busy = true }: LoadingStatusProps) {
  const shown = useShownAfter(busy);
  const rootRef = useRef<HTMLDivElement>(null);
  const [previous, setPrevious] = useState(shown);
  const [exiting, setExiting] = useState(false);
  if (previous !== shown) {
    setPrevious(shown);
    setExiting(!shown && !busy);
  } else if (busy && exiting) setExiting(false);

  if (!busy && !shown && !exiting) return null;
  const status = exiting
    ? { "aria-hidden": true, "data-leaving": "", "data-slot": "terminal-opening-exit" }
    : { role: "status", "aria-label": label };
  return (
    <div
      ref={rootRef}
      {...status}
      data-opening-state={exiting ? "exiting" : shown ? "shown" : "waiting"}
      className={cn("pointer-events-none flex items-center justify-center overflow-hidden text-term-fg", className)}
    >
      {shown || exiting ? (
        <OpeningStage rootRef={rootRef} text={text} exiting={exiting} setExiting={setExiting} />
      ) : null}
    </div>
  );
}

/** Only a visible canvas observes motion preferences. Keep it mounted through its exit animation. */
function OpeningStage({
  rootRef,
  text,
  exiting,
  setExiting,
}: {
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly text: string;
  readonly exiting: boolean;
  readonly setExiting: (value: boolean) => void;
}) {
  const reduced = useOpeningReducedMotion();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reducedNow = useEffectEvent(() => reduced);

  useLayoutEffect(() => {
    if (exiting) return undefined;
    const stage = stageRef.current;
    if (stage === null || typeof stage.animate !== "function") return undefined;
    const anim = stage.animate([{ opacity: 0 }, { opacity: 1 }], openingEnterTiming(reducedNow()));
    return () => anim.cancel();
  }, [exiting]);

  useLayoutEffect(() => {
    if (!exiting) return undefined;
    const root = rootRef.current;
    const isReduced = reducedNow();
    const timing = openingExitTiming(isReduced);
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setExiting(false);
    };
    const keyframes: Keyframe[] = isReduced
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(1.04)" },
        ];
    const anim =
      root !== null && typeof root.animate === "function"
        ? root.animate(keyframes, { ...timing, fill: "forwards" })
        : null;
    // Safety fallback matches leave-motion.ts: a background tab or minimal test DOM still unmounts cleanly.
    const timer = setTimeout(finish, anim === null ? timing.duration : timing.duration + 100);
    anim?.finished.then(finish, finish);
    return () => {
      done = true;
      clearTimeout(timer);
      anim?.cancel();
    };
  }, [exiting, rootRef, setExiting]);

  return (
    <div
      ref={stageRef}
      data-slot="terminal-opening-stage"
      className="relative flex size-full items-center justify-center"
    >
      <TerminalOpeningMatrix active={!exiting} reduced={reduced} />
      {exiting ? null : <span className="sr-only">{text}</span>}
    </div>
  );
}
