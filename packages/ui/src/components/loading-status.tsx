import { cn } from "../lib/cn.ts";
import { useShownAfter } from "../lib/use-shown-after.ts";
import { Spinner } from "./spinner.tsx";

export interface LoadingStatusProps {
  readonly label: string;
  readonly text: string;
  readonly className?: string;
  readonly busy?: boolean;
}

/**
 * A wait that says what it waits for, quietly: nothing while the wait is under a second, then its indicator,
 * kept at least half a second so it never blinks (#2768). It is a status from the start, so assistive tech hears the
 * label at once, and the parent places the whole state where the content would otherwise be. A parent whose content is
 * already there under it (a pane's terminal) keeps it mounted and passes `busy`, so the half-second hold can run past
 * the end of the wait; one that swaps it for the content mounts it only while waiting.
 */
export function LoadingStatus({ label, text, className, busy = true }: LoadingStatusProps) {
  const shown = useShownAfter(busy);
  if (!busy && !shown) return null;
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "pointer-events-none flex items-center justify-center gap-2 text-xs text-muted-foreground",
        className,
      )}
    >
      {shown ? (
        <>
          <Spinner />
          <span>{text}</span>
        </>
      ) : null}
    </div>
  );
}
