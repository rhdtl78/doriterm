import { agentPairingCode } from "@doriface/crypto";
import { isJsonObject } from "@doriface/protocol";
import { requestControl } from "../control.ts";

/**
 * The owner beside the running host types `code`, which the joining side shows, for the request that waits there (given
 * a `nonce`, that one); throws when the host has other digits for it.
 */
export async function ownerTypes(stateDir: string, code: string, nonce?: string): Promise<true> {
  const pending = await requestControl(stateDir, { op: "mesh-pending" });
  if (
    !isJsonObject(pending) ||
    typeof pending["nonce"] !== "string" ||
    (nonce !== undefined && pending["nonce"] !== nonce)
  ) {
    throw new Error("another join is pending on the inviting host");
  }
  const reply = await requestControl(stateDir, { op: "mesh-approve", nonce: pending["nonce"], approve: true, code });
  if (!isJsonObject(reply) || reply["decided"] !== true) throw new Error("the inviting person did not approve");
  return true;
}

/** `ownerTypes` for a device whose digits come from its own handshake. */
export async function ownerLetsIn(stateDir: string, handshakeHash: Uint8Array): Promise<void> {
  await ownerTypes(stateDir, agentPairingCode(handshakeHash));
}
