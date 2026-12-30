import { machineOf } from "./address.ts";
import { eventAddress, type HcEvent } from "./events.ts";
import type { NoticeEvent } from "./push.ts";
import type { Status, Terminal } from "./__generated__/hc-api.ts";

/** What a status record asks a person for, if anything: input, a permission, or to look at a finished or failed turn. */
export function noticeKindOf(status: Status | null | undefined): NoticeEvent | undefined {
  switch (status?.state) {
    case "blocked":
      return status.kind === "permission" ? "permission" : "input";
    case "done":
      return "done";
    case "error":
      return "error";
    default:
      return undefined;
  }
}

export interface NoticeHit {
  readonly terminal: string;
  /** The added machine it runs on; undefined on this host's core. */
  readonly machine: string | undefined;
  readonly kind: NoticeEvent;
}

/** One terminal notices one kind at most this often, so an agent flapping between states is one notice. */
export const REPEAT_MS = 30_000;

/**
 * Turns hc's status events into notices: only a change into a state that asks for someone counts. A snapshot (the
 * first, or a `missed` one) sets what each terminal is in and announces nothing, so a restart is quiet.
 * The host runs it for web push, the desktop app on its own event feed: both come on exactly the same changes.
 */
export class NoticeTrigger {
  readonly #kinds = new Map<string, NoticeEvent | undefined>();
  readonly #last = new Map<string, { readonly kind: NoticeEvent; readonly at: number }>();

  baseline(terminals: readonly Terminal[]): void {
    this.#kinds.clear();
    for (const terminal of terminals) {
      if (terminal.state === "live") this.#kinds.set(terminal.address, noticeKindOf(terminal.status));
    }
  }

  /** The machines with a live terminal in the feed: where an agent's notice can come from right now. */
  machines(): readonly (string | undefined)[] {
    const machines = new Set<string | undefined>();
    for (const terminal of this.#kinds.keys()) machines.add(machineOf(terminal));
    return [...machines];
  }

  /** Every terminal in a state that asks for someone, as the feed last told: live, so announced ones count too. */
  waiting(): readonly NoticeHit[] {
    const hits: NoticeHit[] = [];
    for (const [terminal, kind] of this.#kinds) {
      if (kind !== undefined) hits.push({ terminal, machine: machineOf(terminal), kind });
    }
    return hits;
  }

  event(event: HcEvent, now: number): NoticeHit | undefined {
    const terminal = eventAddress(event);
    if (terminal === undefined) return undefined;
    if (event.type === "removed" || event.type === "finished") {
      this.#kinds.delete(terminal);
      this.#last.delete(terminal);
      return undefined;
    }
    if (event.type !== "status") return undefined;
    const kind = noticeKindOf(event.data.status);
    const before = this.#kinds.get(terminal);
    this.#kinds.set(terminal, kind);
    if (kind === undefined || kind === before) return undefined;
    const last = this.#last.get(terminal);
    if (last !== undefined && last.kind === kind && now - last.at < REPEAT_MS) return undefined;
    this.#last.set(terminal, { kind, at: now });
    // The machine is read off the address: hc leaves `machine` out of a status event from an added machine (#2567).
    return { terminal, machine: machineOf(terminal), kind };
  }
}
