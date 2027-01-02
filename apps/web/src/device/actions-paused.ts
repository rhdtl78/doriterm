import { createContext } from "react";

/** True under a view that is kept but not shown (the workspace under Settings): its handlers take no action. */
export const ActionsPaused = createContext(false);
