import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_TELEMETRY_PREFERENCES,
  isConsentState,
  isRecord,
  type PreferencesStore,
  type TelemetryConsentState,
  type TelemetryPreferences,
} from "../types.ts";
import { TELEMETRY_SUBDIR } from "./install-id-file.ts";
import { writeAtomicPrivate } from "./private-file.ts";

export const PREFERENCES_FILENAME = "preferences.json";

interface PersistedPreferencesDocument {
  readonly consent: TelemetryConsentState;
  readonly analyticsEnabled: boolean;
  readonly crashReportingEnabled: boolean;
  readonly updatedAt?: string | undefined;
  readonly headlessNoticeShown?: boolean | undefined;
}

function parseDocument(raw: unknown): PersistedPreferencesDocument {
  if (!isRecord(raw)) return { ...DEFAULT_TELEMETRY_PREFERENCES };
  const consent = isConsentState(raw["consent"]) ? raw["consent"] : "unset";
  const analyticsEnabled = typeof raw["analyticsEnabled"] === "boolean" ? raw["analyticsEnabled"] : false;
  const crashReportingEnabled =
    typeof raw["crashReportingEnabled"] === "boolean" ? raw["crashReportingEnabled"] : false;
  const updatedAt = typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : undefined;
  const headlessNoticeShown = raw["headlessNoticeShown"] === true;
  return {
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(headlessNoticeShown ? { headlessNoticeShown: true } : {}),
  };
}

const writeDocument = (path: string, doc: PersistedPreferencesDocument): void =>
  writeAtomicPrivate(path, `${JSON.stringify(doc, null, 2)}\n`);

export class FilePreferencesStore implements PreferencesStore {
  readonly filePath: string;

  constructor(stateDir: string) {
    this.filePath = join(stateDir, TELEMETRY_SUBDIR, PREFERENCES_FILENAME);
  }

  read(): TelemetryPreferences {
    const { headlessNoticeShown: _, ...preferences } = this.#readDocument();
    return preferences;
  }

  write(preferences: TelemetryPreferences): void {
    const existing = this.#readDocument();
    writeDocument(this.filePath, {
      ...preferences,
      ...(existing.headlessNoticeShown === true ? { headlessNoticeShown: true } : {}),
    });
  }

  headlessNoticeShown(): boolean {
    return this.#readDocument().headlessNoticeShown === true;
  }

  markHeadlessNoticeShown(): void {
    const existing = this.#readDocument();
    if (existing.headlessNoticeShown === true) return;
    writeDocument(this.filePath, { ...existing, headlessNoticeShown: true });
  }

  #readDocument(): PersistedPreferencesDocument {
    try {
      return parseDocument(JSON.parse(readFileSync(this.filePath, "utf8")));
    } catch {
      return { ...DEFAULT_TELEMETRY_PREFERENCES };
    }
  }
}
