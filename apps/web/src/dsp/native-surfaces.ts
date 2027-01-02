import { StoredValue, useValue } from "../storage/value-store.ts";

const KEY = "doriface.terminal.native-surfaces";

/**
 * Whether a program's surfaces (the Doriterm Surface Protocol) are drawn natively: off unless this device stored `on`,
 * because answering a program's hello hands its screen to the surface it opens.
 */
export const nativeSurfacesStore = new StoredValue(
  KEY,
  (stored) => stored === "on",
  (on) => (on ? "on" : "off"),
);

export const useNativeSurfaces = (): boolean => useValue(nativeSurfacesStore);
