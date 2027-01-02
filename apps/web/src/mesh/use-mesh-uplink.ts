import type { HcConnection } from "@doriface/client";
import {
  MESH_STATUS_DOC,
  type MeshUplink,
  parseMeshStatus,
  parseRelayUsageDoc,
  RELAY_USAGE_DOC,
} from "@doriface/protocol";
import { type DocValue, useDocValue } from "./use-doc-value.ts";

/** Two uplinks are the same shown value when every field is equal; a fresh parse of the same document is equal. */
const sameUplink = (a: MeshUplink | undefined, b: MeshUplink | undefined): boolean =>
  a === b ||
  (a !== undefined && b !== undefined && a.state === b.state && a.since === b.since && a.reason === b.reason);

const OF_MESH: DocValue<MeshUplink | undefined> = {
  docs: new Set([MESH_STATUS_DOC]),
  unread: undefined,
  read: async (connection) =>
    parseMeshStatus((await connection.call("doc.get", { name: MESH_STATUS_DOC })).value)?.uplink,
  same: sameUplink,
};

const OF_RELAY_USAGE: DocValue<MeshUplink | undefined> = {
  docs: new Set([MESH_STATUS_DOC, RELAY_USAGE_DOC]),
  unread: undefined,
  read: async (connection) =>
    parseRelayUsageDoc((await connection.call("doc.get", { name: RELAY_USAGE_DOC })).value)?.uplink ??
    OF_MESH.read(connection),
  same: sameUplink,
};

/**
 * This core's host's relay uplink, from the mesh status it publishes: undefined until read, and while the host is in no
 * mesh or keeps no uplink. A host whose uplink drops is said within its publish (#2378).
 */
export const useMeshUplink = (connection: HcConnection, replacement: boolean): MeshUplink | undefined =>
  useDocValue(connection, replacement ? OF_RELAY_USAGE : OF_MESH);
