import type { DataHandler, Link } from "./link.ts";
import { field, isFramedHello, isFramedReply, joined, rpcOf, scanLines } from "./rpc-lines.ts";

const LF = 0x0a;
const EMPTY = new Uint8Array(0);
/** A longer line of the core is not its answer to a hello. */
const MAX_ANSWER_BYTES = 64 * 1024;

const isFramedLine = (line: Uint8Array): boolean => {
  const answer = rpcOf(line);
  return answer !== undefined && isFramedReply(answer);
};

/**
 * Wraps a link to a core that reads frames from the client's framed hello on: what the client sends after that hello
 * goes on once the core has answered it with frames, and any other answer ends the connection. So both ends change from
 * lines to frames at the same byte. Lines before the hello, and all that the core says, pass as they come.
 */
export function afterHello(link: Link, log: (line: string) => void): Link {
  let state: "lines" | "asked" | "open" | "over" = "lines";
  let upLines: Uint8Array = EMPTY;
  let downLine: Uint8Array = EMPTY;
  /** The core's line is too long to be the answer: the rest of it goes by. */
  let skipping = false;
  /** The hello's id, as JSON. */
  let asked: string | undefined;
  const held: { readonly bytes: Uint8Array; readonly sent: PromiseWithResolvers<void> }[] = [];

  const hold = (bytes: Uint8Array): Promise<void> => {
    const sent = Promise.withResolvers<void>();
    held.push({ bytes: bytes.slice(), sent });
    return sent.promise;
  };
  /** In one turn, so that nothing sent later comes before what was held. */
  const open = (): void => {
    state = "open";
    for (const { bytes, sent } of held.splice(0)) link.send(bytes).then(sent.resolve, sent.reject);
  };
  const end = (): void => {
    if (state === "open") return;
    state = "over";
    for (const { sent } of held.splice(0)) sent.resolve();
  };

  /** Whether the core's lines hold its answer to the hello, and which; undefined while there is none. */
  const answerIn = (bytes: Uint8Array): "frames" | "none" | undefined => {
    let rest = bytes;
    for (let at = rest.indexOf(LF); at !== -1; at = rest.indexOf(LF)) {
      const line = joined(downLine, rest.subarray(0, at));
      rest = rest.subarray(at + 1);
      downLine = EMPTY;
      const whole = !skipping;
      skipping = false;
      if (state !== "asked" || !whole) continue;
      const answer = rpcOf(line);
      if (answer === undefined || answer.method !== undefined) continue;
      // A core that could not read the hello answers it with no id.
      const isIts = JSON.stringify(answer.id) === asked || (answer.id === null && answer.error !== undefined);
      if (isIts) return isFramedLine(line) ? "frames" : "none";
    }
    if (skipping || downLine.byteLength + rest.byteLength > MAX_ANSWER_BYTES) {
      skipping = true;
      downLine = EMPTY;
    } else downLine = joined(downLine, rest).slice();
    return undefined;
  };

  const send = async (bytes: Uint8Array): Promise<void> => {
    if (state === "open") return link.send(bytes);
    if (state === "over") return;
    if (state === "asked") return hold(bytes);
    const before = upLines.byteLength;
    const lines = joined(upLines, bytes);
    const scan = scanLines(lines, isFramedHello);
    upLines = scan.rest;
    if (scan.mode === "off") {
      state = "open";
      return link.send(bytes);
    }
    if (scan.framedAt === undefined) return link.send(bytes);
    const hello = lines.subarray(0, scan.framedAt - 1);
    asked = JSON.stringify(field(rpcOf(hello.subarray(hello.lastIndexOf(LF) + 1)), "id"));
    state = "asked";
    const plain = scan.framedAt - before;
    // Held first: a core may answer within the send of the hello.
    const rest = plain === bytes.byteLength ? undefined : hold(bytes.subarray(plain));
    await Promise.all([link.send(bytes.subarray(0, plain)), rest]);
  };

  return {
    send,
    close: () => {
      end();
      link.close();
    },
    onClose: (handler) =>
      link.onClose(() => {
        end();
        handler();
      }),
    onData(handler: DataHandler) {
      link.onData((bytes) => {
        if (state === "open" || state === "over") return handler(bytes);
        const answer = answerIn(bytes);
        const taken = handler(bytes);
        if (answer === "frames") open();
        else if (answer === "none") {
          log("the core did not change to frames at the hello: the connection ends");
          end();
          link.close();
        }
        return taken;
      });
    },
  };
}
