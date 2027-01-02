import { createContext, useContext } from "react";

/** The edge swipe's handle on the screen under the one it drags (edge-swipe-back.ts). */
export interface PeekBack {
  /** Mounts the screen Back returns to under the current one, now, and returns its layer; null when there is none. */
  readonly show: () => HTMLElement | null;
  readonly hide: () => void;
}

/** The peek of the screens under a swipe: the screen stack's, and the workspace's under the phone's Settings sheet. */
export const PeekContext = createContext<PeekBack | null>(null);

/** The peek for a swipe from a screen inside a stack or a sheet; null outside both. */
export const usePeekBack = (): PeekBack | null => useContext(PeekContext);
