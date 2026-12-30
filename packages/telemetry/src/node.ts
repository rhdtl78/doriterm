import { TelemetryClient, type TelemetryClientOptions } from "./client.ts";
import { type DiskQueueOptions, DiskTelemetryQueue } from "./node/disk-queue.ts";
import { FileInstallIdStore, sha256Hex } from "./node/install-id-file.ts";
import { FilePreferencesStore } from "./node/preferences-file.ts";
import { detectHostArch, detectOsType } from "./node/resource.ts";
import type { TelemetryEnv } from "./types.ts";

export { DiskTelemetryQueue, type DiskQueueOptions } from "./node/disk-queue.ts";
export { FileInstallIdStore, INSTALL_ID_FILENAME, sha256Hex, TELEMETRY_SUBDIR } from "./node/install-id-file.ts";
export { FilePreferencesStore, PREFERENCES_FILENAME } from "./node/preferences-file.ts";
export { detectHostArch, detectOsType } from "./node/resource.ts";

/** The client's options but for what this machine answers itself: its OS, its files and, by default, its environment. */
export interface NodeTelemetryClientOptions extends Omit<
  TelemetryClientOptions,
  "osType" | "hostArch" | "env" | "installIdStore" | "queue" | "withQueueWrite" | "preferencesStore" | "hashInstallId"
> {
  readonly stateDir: string;
  readonly env?: TelemetryEnv | undefined;
  readonly queueOptions?: DiskQueueOptions | undefined;
}

export interface NodeTelemetryBundle {
  readonly client: TelemetryClient;
  readonly installIdStore: FileInstallIdStore;
  readonly queue: DiskTelemetryQueue;
  readonly preferencesStore: FilePreferencesStore;
}

export function createNodeTelemetryClient({
  stateDir,
  queueOptions,
  env = process.env,
  ...options
}: NodeTelemetryClientOptions): NodeTelemetryBundle {
  const installIdStore = new FileInstallIdStore(stateDir);
  const queue = new DiskTelemetryQueue(stateDir, queueOptions);
  const preferencesStore = new FilePreferencesStore(stateDir);
  const machine = { osType: detectOsType(), hostArch: detectHostArch(), hashInstallId: sha256Hex };
  const client = new TelemetryClient({ ...options, ...machine, env, installIdStore, queue, preferencesStore });
  return { client, installIdStore, queue, preferencesStore };
}
