import type { HcConnection } from "@doriface/client";
import { MESH_STATUS_DOC, type MeshStatus, parseMeshStatus } from "@doriface/protocol";
import { samePlain, useNow, useSteady } from "@doriface/ui";
import { useState } from "react";
import { type DocValue, useDocValue } from "./use-doc-value.ts";

/** A computer of the mesh whose line this core's host is still putting up. */
export interface ComingMachine {
  readonly hostId: string;
  /** Its name in the mesh, or the one this core lists it by. */
  readonly name: string;
  /** Whether this core lists it already: then its row is there and says it. */
  readonly listed: boolean;
}

const WAITING: ReadonlySet<string> = new Set(["absent", "connecting", "unreachable"]);
/** The host tries one that did not answer again after 30, 60 and 120 s, then after 4 minutes and longer (dial-policy.ts). */
const SOON_REFUSALS = 3;
/**
 * No longer than this is a computer said to be coming: past the three tries, and past a full minute's wait for the
 * host's dial budget twice over. One that is not there by then has a reason this page does not know.
 */
export const COMING_MS = 240_000;

/** The computers whose line is still to come, from what the host says of its mesh; none while it is off the relay itself. */
export function comingMachines(status: MeshStatus | undefined): readonly ComingMachine[] {
  if (status?.uplink?.state !== "up") return [];
  if (status.stuck.some(({ kind }) => kind === "possibly_revoked" || kind === "read_only")) return [];
  const stuck = new Set(status.stuck.flatMap((reason) => ("member" in reason ? [reason.member] : [])));
  return status.members.flatMap(({ hostId, kind, name, localName, line, gate }) => {
    const shown = localName ?? name;
    if (hostId === status.self || kind === "client" || shown === null || stuck.has(hostId)) return [];
    if (!WAITING.has(line) || (gate !== null && gate.refusals > SOON_REFUSALS)) return [];
    return [{ hostId, name: shown, listed: line !== "absent" }];
  });
}

/** Since when each has been coming: one that was coming before keeps its start. */
export const comingSince = (
  before: ReadonlyMap<string, number>,
  coming: readonly ComingMachine[],
  now: number,
): ReadonlyMap<string, number> => new Map(coming.map(({ hostId }) => [hostId, before.get(hostId) ?? now]));

const COMING: DocValue<readonly ComingMachine[]> = {
  docs: new Set([MESH_STATUS_DOC]),
  unread: [],
  read: async (connection) =>
    comingMachines(parseMeshStatus((await connection.call("doc.get", { name: MESH_STATUS_DOC })).value)),
  same: samePlain,
};

/** The computers this core's host is still connecting to (#5414), each for {@link COMING_MS} at most. */
export function useComingMachines(connection: HcConnection): readonly ComingMachine[] {
  const coming = useDocValue(connection, COMING);
  const now = useNow(10_000, coming.length > 0);
  const [seen, setSeen] = useState({ coming, since: comingSince(new Map(), coming, now) });
  if (seen.coming !== coming) setSeen({ coming, since: comingSince(seen.since, coming, now) });
  return useSteady(coming.filter(({ hostId }) => now - (seen.since.get(hostId) ?? now) < COMING_MS));
}
