import type { Session } from "../roster/session.ts";
import { useEffect, useReducer, useLayoutEffect, useRef } from "react";
import { type AgentPlaces, placeAgents } from "./agent-places.ts";

/**
 * The agents' places for the status groups (`placeAgents`), kept across renders and placed again when a pending move
 * between Working and Idle falls due, so the row moves then even if nothing else changes (#1949).
 */
export function useAgentPlaces(terminals: readonly Session[]): AgentPlaces {
  const places = useRef<AgentPlaces>(new Map());
  const [tick, wake] = useReducer((count: number) => count + 1, 0);
  // Draw each move immediately (#1963). Only the committed list starts or cancels the next settling interval.
  const { places: next, due } = placeAgents(places.current, terminals, Date.now());
  useLayoutEffect(() => {
    places.current = next;
  }, [next]);
  useEffect(() => {
    if (due === null) return undefined;
    const timer = setTimeout(wake, Math.max(0, due - Date.now()));
    return () => clearTimeout(timer);
  }, [due, tick]);
  return next;
}
