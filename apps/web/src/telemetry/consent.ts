import { Listeners } from "../storage/listeners.ts";
import type { TelemetryAttributes, TelemetryStatus } from "@doriface/telemetry";
import { type HostSyncStatus, type TelemetryBackend, type TelemetryForgetAnswer } from "../device/telemetry-backend.ts";

export interface TelemetryConsentSnapshot {
  readonly status: TelemetryStatus;
  readonly hostSync: HostSyncStatus;
  readonly usageOn: boolean;
  readonly crashOn: boolean;
  readonly showFirstRunConsent: boolean;
}

function snapshotOf(status: TelemetryStatus, hostSync: HostSyncStatus): TelemetryConsentSnapshot {
  const accepted = status.consent === "accepted";
  return {
    status,
    hostSync,
    usageOn: accepted && status.analyticsEnabled && !status.envDisabled,
    crashOn: accepted && status.crashReportingEnabled && !status.sentryEnvDisabled,
    showFirstRunConsent:
      status.featureEnabled && status.consent === "unset" && !(status.envDisabled && status.sentryEnvDisabled),
  };
}

/** Reactive consent state for the UI; every change goes through the surface's one SDK client. */
export class TelemetryConsentStore {
  readonly #backend: TelemetryBackend;
  readonly #listeners = new Listeners();
  #snapshot: TelemetryConsentSnapshot;

  constructor(backend: TelemetryBackend) {
    this.#backend = backend;
    this.#snapshot = snapshotOf(backend.initial, { state: "idle" });
  }

  get snapshot(): TelemetryConsentSnapshot {
    return this.#snapshot;
  }

  get desktop(): boolean {
    return this.#backend.desktop;
  }

  readonly subscribe = this.#listeners.subscribe;

  async refresh(): Promise<void> {
    this.#publish(await this.#backend.status(), this.#snapshot.hostSync);
  }

  async choose(choice: { readonly usageAnalytics: boolean; readonly crashReporting: boolean }): Promise<void> {
    const answer = await this.#backend.setPreferences({
      consent: choice.usageAnalytics || choice.crashReporting ? "accepted" : "declined",
      analyticsEnabled: choice.usageAnalytics,
      crashReportingEnabled: choice.crashReporting,
      updatedAt: new Date().toISOString(),
    });
    this.#publish(answer.status, answer.hostSync ?? this.#snapshot.hostSync);
  }

  setUsageAnalytics(on: boolean): Promise<void> {
    return this.choose({ usageAnalytics: on, crashReporting: this.#snapshot.crashOn });
  }

  setCrashReporting(on: boolean): Promise<void> {
    return this.choose({ usageAnalytics: this.#snapshot.usageOn, crashReporting: on });
  }

  declineAll(): Promise<void> {
    return this.choose({ usageAnalytics: false, crashReporting: false });
  }

  async forget(): Promise<TelemetryForgetAnswer> {
    const answer = await this.#backend.forget();
    await this.refresh();
    return answer;
  }

  track(eventName: string, attributes: TelemetryAttributes): Promise<boolean> {
    return this.#backend.track(eventName, attributes);
  }

  #publish(status: TelemetryStatus, hostSync: HostSyncStatus): void {
    this.#snapshot = snapshotOf(status, hostSync);
    this.#listeners.notify();
  }
}
