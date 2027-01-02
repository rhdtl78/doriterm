import type { JsonObject } from "@doriface/protocol";
import {
  type DocCalls,
  type DocEdit,
  type DocState,
  DocWriteError,
  laterRank,
  mergedOrders,
  type OrderRank,
  orderRank,
  readOrderDocument,
  stampOrder,
} from "@doriface/protocol/layout";
import { LayoutDocs, type LayoutDocsOptions } from "./docs.ts";

export interface SharedOrderOptions extends Pick<LayoutDocsOptions, "reading" | "schedule"> {
  /** This device's id in each write's stamp. */
  readonly device?: string;
  readonly now?: () => number;
}

type Ready = Extract<DocState, { readonly phase: "ready" }>;

const sameRank = (a: OrderRank | null, b: OrderRank | null): boolean =>
  a !== null && b !== null && a.n === b.n && a.at === b.at && a.by === b.by;

/**
 * The person's machine order, one for every device whichever host carries the traffic (#2531). It is kept as the
 * `doriface` document on every machine's core, this core (`null`) and each connected added machine by permanent id, and
 * read from all of them: the copy holding the latest stamped write is the order (`orderRank`). A copy behind it (its
 * machine was away for that write) is brought up to it as soon as it is read, and the orders each core kept before the
 * order was shared become one stamped order, the routing core's first. A move is a stamped write to every copy, each a
 * compare-and-set; a copy another device moved meanwhile gets the move made again on its order, so both moves stay.
 */
export class SharedOrder {
  readonly #changed: (state: DocState) => void;
  readonly #device: string;
  readonly #now: () => number;
  /** Every machine's copy. */
  readonly docs: LayoutDocs;
  /** The rank each copy is being brought up to, so a copy is not written twice for one write. */
  readonly #raising = new Map<string | null, OrderRank>();
  /** The highest count this device has stamped: two writes in one millisecond must never share a rank. */
  #issued = 0;
  #state: DocState = { phase: "loading" };
  /** Whether machine.list has answered: until then the copies held are the routing core's only, not every machine's. */
  #listed = false;
  #wasSettled = false;

  constructor(calls: DocCalls, changed: (state: DocState) => void, options: SharedOrderOptions = {}) {
    this.docs = new LayoutDocs(calls, () => this.#landed(), { ...options, read: readOrderDocument });
    this.#changed = changed;
    this.#device = options.device ?? crypto.randomUUID();
    this.#now = options.now ?? Date.now;
  }

  /**
   * Whether every machine's copy is held and read, and none refuses a write: only then is "no order anywhere" a fact
   * rather than copies still on their way.
   */
  get settled(): boolean {
    const copies = [...this.docs.held.values()].map((doc) => doc.state.phase);
    return this.#listed && copies.length > 0 && copies.every((phase) => phase === "ready");
  }

  /** The order as one document: ready with the winning copy (or the merged per-core orders) once any copy is read. */
  get state(): DocState {
    return this.#state;
  }

  /**
   * Holds a copy per wanted machine, as LayoutDocs does; after a gap (`reread`) the held ones are read again. `listed`:
   * the ids come from a machine.list answer, so every machine's copy is wanted, not the routing core's alone (#2534 review).
   */
  sync(ids: ReadonlySet<string | null>, reread: boolean, listed = false): void {
    if (listed) this.#listed = true;
    const dropped = [...this.docs.held.keys()].some((id) => !ids.has(id));
    this.docs.sync(ids, reread);
    // A machine read that leaves the copies as they were changes nothing, and tells no one (#2184).
    if (dropped) this.#landed();
  }

  /**
   * Makes `change` on the order and writes it, stamped, to every copy that can take it. Resolves false when it no longer
   * applies; rejects with the routing core's reason when that copy refused it, or when no copy could be written.
   */
  async edit(change: DocEdit): Promise<boolean> {
    // A copy last read unreadable or not at all is read again first: another device may have repaired it and its doc
    // event may not have landed yet, so a Retry right after the repair is made on the repaired copy (#2436, #3583).
    const stale = [...this.docs.held.values()].filter(
      (doc) => doc.state.phase === "unreadable" || doc.state.phase === "unavailable",
    );
    await Promise.all(stale.map((doc) => doc.refresh()));
    const state = this.#state;
    // A copy that cannot be read is never written over on a guess: the move waits until it is fixed or gone.
    const refused = [...this.docs.held.values()].map((doc) => doc.state).find((copy) => copy.phase === "unreadable");
    const blocked = refused ?? (state.phase === "ready" ? undefined : state);
    if (blocked !== undefined) {
      const detail = blocked.phase === "loading" ? "it is still loading" : blocked.reason;
      throw new DocWriteError("unwritable", detail, `The layout cannot take changes now: ${detail}`);
    }
    if (state.phase !== "ready") return false;
    const next = change(state.doc);
    if (next === null) return false;
    const base = orderRank(state.doc);
    const rank = this.#rankAfter(base);
    const written = stampOrder(next, rank);
    const copies = [...this.docs.held].filter(([, doc]) => doc.state.phase === "ready");
    const results = await Promise.allSettled(
      copies.map(([, doc]) => doc.edit((current) => this.#onto(current, { written, base, rank }, change))),
    );
    const routing = results[copies.findIndex(([id]) => id === null)];
    if (routing?.status === "rejected") throw routing.reason;
    const done = results.find((result) => result.status === "fulfilled");
    if (done === undefined) throw results[0]?.status === "rejected" ? results[0].reason : new Error("no copy to write");
    return results.some((result) => result.status === "fulfilled" && result.value);
  }

  #rankAfter(...bases: readonly (OrderRank | null)[]): OrderRank {
    this.#issued = Math.max(this.#issued, ...bases.map((base) => base?.n ?? 0)) + 1;
    return { n: this.#issued, at: this.#now(), by: this.#device };
  }

  /**
   * This write on `current`: as made when the copy holds the order it was made on or an older one; made again on the
   * copy's own order, counted past both, when another device wrote it since, so neither move is lost (#2005).
   */
  #onto(
    current: JsonObject | null,
    write: { readonly written: JsonObject; readonly base: OrderRank | null; readonly rank: OrderRank },
    change: DocEdit,
  ): JsonObject | null {
    const held = orderRank(current);
    if (sameRank(held, write.rank)) return null;
    if (held === null || sameRank(held, write.base) || laterRank(write.base, held)) return write.written;
    const again = change(current);
    return again === null ? null : stampOrder(again, this.#rankAfter(held, write.rank));
  }

  #landed(): void {
    const ready = [...this.docs.held].flatMap(([id, doc]) =>
      doc.state.phase === "ready" ? [{ id, state: doc.state }] : [],
    );
    const next = this.#merged(ready);
    // Readers are told only when the order they read changes, or when it becomes settled: a copy dropped or read again
    // with the same order is not news.
    const settled = this.settled;
    const same = JSON.stringify(next) === JSON.stringify(this.#state) && settled === this.#wasSettled;
    this.#state = next;
    this.#wasSettled = settled;
    if (!same) this.#changed(next);
    this.#bringUp(ready);
  }

  #merged(ready: readonly { readonly id: string | null; readonly state: Ready }[]): DocState {
    if (ready.length === 0) return this.docs.stateOf(null) ?? { phase: "loading" };
    const winner = this.#winner(ready);
    if (winner !== null) return { phase: "ready", doc: winner, version: 0 };
    const order = mergedOrders(this.#routingFirst(ready).map(({ state }) => state.doc));
    return { phase: "ready", doc: order === null ? null : { machine_order: [...order] }, version: 0 };
  }

  #winner(ready: readonly { readonly state: Ready }[]): JsonObject | null {
    let best: JsonObject | null = null;
    for (const { state } of ready) if (laterRank(orderRank(state.doc), orderRank(best))) best = state.doc;
    return best;
  }

  #routingFirst<T extends { readonly id: string | null }>(ready: readonly T[]): readonly T[] {
    return ready.toSorted((a, b) => (a.id === null ? -1 : b.id === null ? 1 : a.id.localeCompare(b.id)));
  }

  /**
   * Every copy behind the order is written up to it. With no stamped write anywhere yet, the merged per-core orders are
   * stamped and written once every held copy has been read, so no core's order is merged in after the write.
   */
  #bringUp(ready: readonly { readonly id: string | null; readonly state: Ready }[]): void {
    const state = this.#state;
    if (state.phase !== "ready" || state.doc === null) return;
    let target = state.doc;
    let rank = orderRank(target);
    if (rank === null) {
      // The per-core orders are merged once: only when every machine's copy is held and read, never on the routing
      // core's alone, or the others' orders would count as behind and be overwritten unmerged.
      // A copy whose read failed is not read either: merging without it would overwrite its order unmerged (#2534 review).
      if (!this.#listed || [...this.docs.held.values()].some((doc) => doc.state.phase !== "ready")) return;
      rank = this.#rankAfter(null);
      target = stampOrder(target, rank);
    }
    for (const { id, state: copy } of ready) {
      if (!laterRank(rank, orderRank(copy.doc)) || sameRank(this.#raising.get(id) ?? null, rank)) continue;
      const doc = this.docs.live(id);
      if (doc === undefined) continue;
      const goal = rank;
      const value = target;
      this.#raising.set(id, goal);
      void doc
        .edit((current) => (laterRank(goal, orderRank(current)) ? value : null), "once saved")
        .catch(() => undefined)
        .finally(() => {
          if (sameRank(this.#raising.get(id) ?? null, goal)) this.#raising.delete(id);
        });
    }
  }
}
