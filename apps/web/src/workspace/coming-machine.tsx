import { cn } from "@doriface/ui";
import { Server } from "lucide-react";
import type { ComingMachine } from "../mesh/coming.ts";

const sentence = (name: string): string => `Connecting to ${name}. This can take up to two minutes.`;

/** Under the row of a computer whose line is still to come: what it waits for, in place of a problem's notice. */
export const ComingNote = ({ name }: { readonly name: string }) => (
  <p role="status" className="px-2 py-1 text-xs text-pretty text-muted-foreground">
    {sentence(name)}
  </p>
);

/** A computer this core does not list yet, after the ones it lists: it has no place in the person's order so far. */
export const ComingRow = ({ machine, rail }: { readonly machine: ComingMachine; readonly rail: boolean }) => (
  <div
    role="status"
    data-coming-machine={machine.name}
    title={rail ? sentence(machine.name) : undefined}
    className={cn(
      "flex min-h-(--row) min-w-0 items-start gap-2 rounded-md py-1.5 text-xs text-muted-foreground",
      rail ? "justify-center px-0" : "px-2",
    )}
  >
    <Server aria-hidden className="mt-px size-3.5 shrink-0 text-muted-foreground/72" />
    <span className={rail ? "sr-only" : "min-w-0 text-pretty wrap-anywhere"}>{sentence(machine.name)}</span>
  </div>
);
