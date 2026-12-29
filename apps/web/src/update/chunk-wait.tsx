import { type ReactNode, useSyncExternalStore } from "react";
import { LoadingStatus } from "../terminal/loading-status.tsx";
import type { ChunkRecovery } from "./chunk-recovery.ts";

const noSubscription = (): (() => void) => () => {};

/**
 * While a page waits for a file of the new version (#4995) it says so instead of drawing the app or its crash screen.
 * LoadingStatus is a status from the first frame, so assistive tech hears it at once.
 */
export function ChunkWaitGate({
  recovery,
  children,
}: {
  readonly recovery: ChunkRecovery | null;
  readonly children?: ReactNode;
}) {
  const waiting = useSyncExternalStore(
    recovery?.subscribe ?? noSubscription,
    () => recovery?.isWaiting() ?? false,
    () => recovery?.isWaiting() ?? false,
  );
  if (waiting) {
    return (
      <LoadingStatus label="Loading a new version" text="Loading a new version…" className="h-dvh bg-background" />
    );
  }
  return <>{children}</>;
}
