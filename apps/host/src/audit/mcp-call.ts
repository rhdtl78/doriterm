import { ARGV_HEAD, argvWords, commandHead, metadata, REDACTED } from "./command-head.ts";
import { shellWords } from "./shell-words.ts";

/** Which positional words of an hc command (after its verb) are metadata; every other one is payload. */
type Positions = "command" | "terminal" | "sub" | "sub-path" | "sub-name" | "none";

/**
 * The hc commands an MCP session may name, by the meaning of their positional words. `send`, `keys`, `accept` and `put` carry
 * what is typed or written into a terminal after its name: only the name is kept. A verb not listed keeps nothing.
 */
const VERBS: Readonly<Record<string, Positions>> = {
  exec: "command",
  run: "command",
  send: "terminal",
  keys: "terminal",
  accept: "terminal",
  put: "terminal",
  interrupt: "terminal",
  kill: "terminal",
  rm: "terminal",
  label: "terminal",
  keep: "terminal",
  read: "terminal",
  get: "terminal",
  wait: "terminal",
  ls: "none",
  templates: "none",
  schema: "none",
  skill: "none",
  help: "none",
  server: "sub",
  machine: "sub",
  mesh: "sub",
  devices: "sub",
  host: "sub",
  file: "sub-path",
  doc: "sub-name",
};

/** hc options that take no value; any other `--name` takes the next word as its value. */
const FLAGS: ReadonlySet<string> = new Set([
  "--all",
  "--bg",
  "--force",
  "--json",
  "--keep",
  "--outlive-parent",
  "--yes",
]);
/** hc options whose value says where a call acts: kept in its own field, never in the head. */
const WHERE = ["on", "cwd"] as const;
type Where = Partial<Record<(typeof WHERE)[number], string>>;

const SUB = /^[a-z][a-z0-9-]*$/;

/** The positional words of an hc command and the `--on` and `--cwd` it names; every other option's value is dropped. */
function parse(words: readonly string[]): { readonly positional: string[]; readonly where: Where } {
  const positional: string[] = [];
  const where: Where = {};
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? "";
    if (word === "--") {
      positional.push(...words.slice(i + 1));
      break;
    }
    if (positional.length > 0 || !word.startsWith("--")) {
      positional.push(word);
      continue;
    }
    const eq = word.indexOf("=");
    const name = eq === -1 ? word : word.slice(0, eq);
    const value = eq !== -1 ? word.slice(eq + 1) : FLAGS.has(word) ? undefined : words[++i];
    const key = WHERE.find((one) => `--${one}` === name);
    if (key !== undefined && value !== undefined) where[key] = metadata(value);
  }
  return { positional, where };
}

/** A command an MCP exec or run names: one word with a space or shell sign is a shell line, otherwise an argv. */
function command(positional: readonly string[], limit: number): { readonly head: string[]; readonly shell: boolean } {
  const [only] = positional;
  if (positional.length === 1 && only !== undefined && /[\s;&|"'\\]/.test(only)) {
    return { head: commandHead(shellWords(only), limit), shell: true };
  }
  return { head: commandHead(argvWords(positional), limit), shell: false };
}

/** The head an MCP tool call leaves: its verb, then only the positional words its verb marks as metadata. */
export function mcpHead(args: readonly string[]): { readonly argv: string[]; readonly shell?: true } & Where {
  const [verb = "", ...rest] = args;
  const positions = VERBS[verb];
  if (positions === undefined) return { argv: [REDACTED] };
  const { positional, where } = parse(rest);
  const room = ARGV_HEAD - 1;
  if (positions === "command") {
    const run = command(positional, room);
    return { argv: [verb, ...run.head], ...(run.shell ? { shell: true as const } : {}), ...where };
  }
  const [first, second] = positional;
  if (first === undefined) return { argv: [verb], ...where };
  const sub = SUB.test(first) ? first : REDACTED;
  const named = positions === "terminal" ? metadata(first) : positions === "none" ? REDACTED : sub;
  const keepsSecond = positions === "sub-path" || positions === "sub-name";
  const next = second === undefined ? [] : [keepsSecond ? metadata(second) : REDACTED];
  return { argv: [verb, named, ...next], ...where };
}
