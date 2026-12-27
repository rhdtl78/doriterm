import { spawn } from "node:child_process";
import { connect } from "node:net";
import {
  CONTROL_REQUEST,
  controlSocketPath,
  controlSocketPathProblem,
  NO_HOST_LINE,
} from "@doriface/host/control-socket-path";
import type { PairOffer } from "../shared/bridge.ts";
import type { HostCommand } from "./host-command.ts";
import { pairOfferAnswer } from "./pair-offer.ts";

const DEFAULT_ANSWER_TIMEOUT_MS = 10_000;
const MAX_ANSWER_BYTES = 1024 * 1024;
const NO_ANSWER_IN_TIME = "This computer's host did not answer in time.";
const ANSWER_TOO_LARGE = "This computer's host sent an answer that was too large.";
/** How much of what the program said on stderr goes into a reason: its end. */
const SAID_CHARS = 300;

export type RunningHostReply =
  | { readonly kind: "ok"; readonly result: unknown }
  | { readonly kind: "error"; readonly message: string; readonly leave?: string }
  | { readonly kind: "no-host" }
  /** `hostUnknown`: the program that asks gave no answer (Windows), so a host may run or not. */
  | { readonly kind: "unavailable"; readonly reason: string; readonly hostUnknown?: true };

/**
 * Sends one control request line to a `doriface-host` already listening on `<stateDir>/host.sock` (peer-uid guarded,
 * mode 0600 inside the 0700 state dir). Returns `no-host` only when no live listener accepts the connection, so stale
 * sockets and absent services fall through to starting the bundled host while live host refusals stay reported. A state
 * folder whose socket path is longer than the system accepts is `unavailable` with the shared limit and remedy (#5390).
 * On Windows this app's Node cannot open the socket, so `command`, the bundled host's program, asks for it (#5370).
 */
export function requestRunningHost(
  stateDir: string,
  request: Readonly<Record<string, unknown>>,
  command: HostCommand,
  timeoutMs = DEFAULT_ANSWER_TIMEOUT_MS,
  platform: NodeJS.Platform = process.platform,
): Promise<RunningHostReply> {
  if (platform === "win32") return askThroughProgram(command, stateDir, request, timeoutMs);
  const problem = controlSocketPathProblem(stateDir);
  if (problem !== undefined) return Promise.resolve({ kind: "unavailable", reason: problem.message });
  return new Promise((resolve) => {
    const socket = connect(controlSocketPath(stateDir));
    let text = "";
    let connected = false;
    let settled = false;
    const done = (reply: RunningHostReply): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(reply);
    };
    const timer = setTimeout(() => done({ kind: "unavailable", reason: NO_ANSWER_IN_TIME }), timeoutMs);
    socket.setEncoding("utf8");
    socket.once("connect", () => {
      connected = true;
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > MAX_ANSWER_BYTES) {
        return done({ kind: "unavailable", reason: ANSWER_TOO_LARGE });
      }
      const end = text.indexOf("\n");
      if (end !== -1) done(parseControlReply(text.slice(0, end)));
    });
    socket.once("error", (error) =>
      done(connected ? { kind: "unavailable", reason: error.message } : { kind: "no-host" }),
    );
    socket.once("close", () => {
      if (!connected) return done({ kind: "no-host" });
      if (text === "") {
        return done({ kind: "unavailable", reason: "This computer's host closed the connection without answering." });
      }
      done(parseControlReply(text));
    });
  });
}

/**
 * The same question through `doriface-host control-request`: the request goes in on stdin, as every user can read a
 * command line. Only its own word that nobody listens is `no-host`; any other failure is not, or the app would start a
 * second host beside a running one.
 */
function askThroughProgram(
  { file, args }: HostCommand,
  stateDir: string,
  request: Readonly<Record<string, unknown>>,
  timeoutMs: number,
): Promise<RunningHostReply> {
  return new Promise((resolve) => {
    const child = spawn(file, [...args, CONTROL_REQUEST, stateDir], { windowsHide: true });
    let text = "";
    let said = "";
    const done = (reply: RunningHostReply): void => {
      clearTimeout(timer);
      child.kill();
      resolve(reply);
    };
    const failed = (why: string): void =>
      done({
        kind: "unavailable",
        reason: `This computer's host could not be asked: ${why.trim()}`,
        hostUnknown: true,
      });
    const timer = setTimeout(
      () => done({ kind: "unavailable", reason: NO_ANSWER_IN_TIME, hostUnknown: true }),
      timeoutMs,
    );
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      text += chunk;
      if (text.length > MAX_ANSWER_BYTES) return done({ kind: "unavailable", reason: ANSWER_TOO_LARGE });
      const end = text.indexOf("\n");
      if (end === -1) return;
      const line = text.slice(0, end).trimEnd();
      done(line === NO_HOST_LINE ? { kind: "no-host" } : parseControlReply(line));
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (said = (said + chunk).slice(-SAID_CHARS)));
    child.once("error", (error) => failed(error.message));
    child.once("close", (code) => failed(said === "" ? `its program ended with ${String(code)}` : said));
    // A program that ended early takes no request; its end says why.
    child.stdin.on("error", () => undefined);
    // Left open: its end tells the program that this app is gone.
    child.stdin.write(`${JSON.stringify(request)}\n`);
  });
}

function parseControlReply(line: string): RunningHostReply {
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
  }
  if (typeof reply !== "object" || reply === null) {
    return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
  }
  const ok: unknown = Reflect.get(reply, "ok");
  if (ok === true) return { kind: "ok", result: Reflect.get(reply, "result") };
  if (ok === false) {
    const error: unknown = Reflect.get(reply, "error");
    const leave: unknown = Reflect.get(reply, "leave");
    return {
      kind: "error",
      message: typeof error === "string" && error !== "" ? error : "This computer's host refused the request.",
      ...(typeof leave === "string" ? { leave } : {}),
    };
  }
  return { kind: "unavailable", reason: "This computer's host sent an answer this app does not understand." };
}

/**
 * Asks the doriface-host already running on `stateDir` (a service the install line set up, #2805) to open one device
 * offer over its control socket (`host.sock`, in the 0700 state dir). The app pairs with that host as a device (LEAD
 * ruling C) and never holds its client token.
 */
export async function runningHostOffer(stateDir: string, command: HostCommand): Promise<PairOffer | undefined> {
  const reply = await requestRunningHost(stateDir, { op: "pair-offer" }, command);
  if (reply.kind !== "ok") return undefined;
  const answer = pairOfferAnswer(reply.result);
  return answer?.state === "pending" ? answer.offer : undefined;
}
