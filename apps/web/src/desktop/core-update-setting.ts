import type { CoreUpdateAnswer } from "@doriface/protocol/desktop";
import { shellWith } from "./bridge.ts";

export interface CoreUpdateSetting {
  check(): Promise<CoreUpdateAnswer>;
  apply(): Promise<CoreUpdateAnswer>;
}

export function coreUpdateSetting(scope: object = globalThis): CoreUpdateSetting | null {
  const shell = shellWith(["checkCoreUpdate", "applyCoreUpdate"], scope);
  return shell === null ? null : { check: shell.checkCoreUpdate, apply: shell.applyCoreUpdate };
}
