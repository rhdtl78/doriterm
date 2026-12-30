// Written by tools/vendor-readers.ts. Do not edit.
export {
  acceptMarkOf,
  acceptPrompt,
  AcceptRefused,
  checkAccept,
  type AcceptCore,
  type AcceptMark,
  type Acceptance,
} from "./approval-accept.ts";
export { approvalClock } from "./approval-answer.ts";
export { parseJson } from "./json.ts";
export { isConflict, HcRpcError } from "./jsonrpc.ts";
export { personAsked, terminalAsksPerson } from "./person-asked.ts";
export { openedByAgent, type StartFacts } from "./terminal-opener.ts";
export type { Terminal } from "./__generated__/hc-api.ts";
