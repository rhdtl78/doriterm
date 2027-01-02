import { StoredValue, useValue } from "../storage/value-store.ts";
import type { DisplayMode } from "./prediction-display.ts";

const KEY = "doriface.terminal.predict-typing";
const MODES: readonly DisplayMode[] = ["adaptive", "always", "never"];

/**
 * Whether typed characters are drawn before the host echoes them (docs/design/remote-input-feel.md D8): `adaptive`
 * unless this device stored another choice. A Doriterm setting of this device, not a Ghostty key (#1439).
 */
export const predictionModeStore = new StoredValue<DisplayMode>(
  KEY,
  (stored) => MODES.find((mode) => mode === stored) ?? "adaptive",
);

export const usePredictionMode = (): DisplayMode => useValue(predictionModeStore);
