import { machineMuted, type NoticeHit, type PushPrefs, type RouteCores } from "@doriface/protocol";

/**
 * Whether a hit is one this device asked to hear: its kind on, its machine not muted, its pane not the one in view.
 * `cores` resolve the hit's machine to the core id mutes are kept by; before they are read, no machine is muted.
 */
export const wanted = (
  hit: NoticeHit,
  prefs: PushPrefs,
  shown: string | null,
  cores: RouteCores | undefined,
): boolean =>
  prefs.events[hit.kind] &&
  !(cores !== undefined && machineMuted(prefs.muted, hit.machine, cores)) &&
  hit.terminal !== shown;
