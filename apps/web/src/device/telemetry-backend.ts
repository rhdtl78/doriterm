import {
  type ClientForgetResult,
  DEFAULT_TELEMETRY_PREFERENCES,
  type TelemetryAttributes,
  type TelemetryPreferences,
  type TelemetryStatus,
} from "@doriface/telemetry";

export type HostSyncStatus =
  | { readonly state: "idle" }
  | { readonly state: "synced" }
  | { readonly state: "unavailable"; readonly reason: string };

export interface TelemetryForgetAnswer {
  readonly result: ClientForgetResult;
  readonly hostForgotten: boolean;
}

/** One SDK client behind this surface: in the page on Web/Mobile, in the main process on Desktop. */
export interface TelemetryBackend {
  readonly desktop: boolean;
  readonly initial: TelemetryStatus;
  status(): Promise<TelemetryStatus>;
  setPreferences(
    preferences: TelemetryPreferences,
  ): Promise<{ readonly status: TelemetryStatus; readonly hostSync?: HostSyncStatus }>;
  forget(): Promise<TelemetryForgetAnswer>;
  /** Settles true once the client queued the event; false when consent, a gate or the schema kept it out. */
  track(eventName: string, attributes: TelemetryAttributes): Promise<boolean>;
}

/** What a surface shows before it has read its client: collection off, no first-run prompt. */
export const DISABLED_TELEMETRY_STATUS: TelemetryStatus = {
  ...DEFAULT_TELEMETRY_PREFERENCES,
  featureEnabled: false,
  analyticsAllowed: false,
  sentryAllowed: false,
  gateReason: "feature_disabled",
  ciOrTest: false,
  envDisabled: false,
  sentryEnvDisabled: false,
  queuedCount: 0,
  hasInstallId: false,
  endpoint: "",
};
