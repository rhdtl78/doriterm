import type { HcConnection } from "@doriface/client";
import { type NoticeContext, noticeContextOf, type NoticeHit, readScreenPrompt } from "@doriface/protocol";

/** How long a notification waits to be told what its terminal is before it shows without it. */
export const DESCRIBE_TIMEOUT_MS = 2_000;

/**
 * What a notification can say about its terminal (#1908), read off this app's own connection: the terminal record,
 * and for a question or a permission the dialog on its screen now.
 */
export async function describeHit(
  connection: Pick<HcConnection, "call">,
  hit: NoticeHit,
  hostName: string,
): Promise<NoticeContext> {
  const options = { timeoutMs: DESCRIBE_TIMEOUT_MS };
  const asks = hit.kind === "input" || hit.kind === "permission";
  const [terminal, screen] = await Promise.all([
    connection.call("terminal.get", { terminal: hit.terminal }, options),
    asks
      ? connection.call("terminal.read", { terminal: hit.terminal, lines: 0 }, options).then((read) => read.text)
      : undefined,
  ]);
  const prompt = screen === undefined ? undefined : readScreenPrompt(terminal.status?.app ?? "", screen);
  return noticeContextOf(terminal, hit.machine ?? hostName, prompt);
}
