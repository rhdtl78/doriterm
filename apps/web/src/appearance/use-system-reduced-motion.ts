import { REDUCED_MOTION_QUERY } from "@doriface/ui";
import { useSyncExternalStore } from "react";
import { systemReducesMotion } from "./appearance.ts";

/** At module scope, so React keeps one subscription instead of renewing it on every render. */
function subscribe(listener: () => void): () => void {
  const media = matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** Whether the system asks for reduced motion; it changes live, as when the person turns Reduce Motion on. */
export function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, systemReducesMotion);
}
