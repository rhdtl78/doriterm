import { useRouterState } from "@tanstack/react-router";
import { useMemo, useLayoutEffect, useRef } from "react";
import { useWorkspaceRoute } from "../transitions/presentation.ts";
import { type PhoneRoute, phoneHref, phoneRoute, reroutedRoute } from "../layout/phone-route.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The core the page went through when it made the entry: its `?s=`, `?t=` and `phoneUnder` are keyed for it (#2588). */
    readonly phoneCore?: string;
  }
}

/** The core this page load first went through: an entry it did not make (the one it landed on) is keyed for that core. */
let loadCore: string | null = null;

/** The phone's place in the history entry it shows, read for the core the page goes through now. */
export interface EntryRoute {
  /** The list route's place: a space and a terminal named as this core names them. */
  readonly listed: PhoneRoute;
  /** The place of the entry under this one, as the entry recorded it (`phoneUnder`), named the same way. */
  readonly under: string | null;
  /** Whether the entry's own address names its place for another core, so it is to be written again in place. */
  readonly stale: boolean;
}

const routeOf = (href: string): PhoneRoute =>
  phoneRoute(Object.fromEntries(new URL(href, "http://phone").searchParams));

/**
 * A history entry keeps the keys of the route the page went through when it was made: after the route moves to another
 * core (a reconnect through another machine, a new gateway in Settings), its `local:` terminal and bare space would name
 * that core's own (#2588). Read here, they name the same space and terminal through the core the page goes through now.
 */
export function useEntryRoute(path: string, core: string): EntryRoute {
  loadCore ??= core;
  const address = useWorkspaceRoute();
  const made = useRouterState({ select: (state) => state.location.state.phoneCore ?? null }) ?? loadCore;
  const recorded = useRouterState({ select: (state) => state.location.state.phoneUnder ?? null });
  // Settings and pairing keep the list's place under them (#607), made on the list's own entry: read for its core.
  const listCore = useRef(made);
  const from = path === "/" ? made : listCore.current;
  useLayoutEffect(() => {
    listCore.current = from;
  }, [from]);
  return useMemo(() => {
    const listed = reroutedRoute(address, from, core);
    const under = recorded === null ? null : phoneHref(reroutedRoute(routeOf(recorded), from, core));
    return { listed, under, stale: phoneHref(listed) !== phoneHref(address) };
  }, [address, core, from, recorded]);
}
