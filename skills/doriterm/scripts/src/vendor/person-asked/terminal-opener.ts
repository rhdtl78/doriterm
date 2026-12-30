import type { Terminal } from "./__generated__/hc-api.ts";

/**
 * Names that say a terminal is no agent's own: the app opens a person's as `opened-<hex>`, and one that goes on for
 * another (`restored-`, `moved-`, `mv-`) may go on for a person's.
 */
const NOT_AN_AGENTS = /^(?:opened|restored|moved|mv)-/;
/** The name Doriterm's own tools give a terminal an agent starts without one. */
const AN_AGENTS = /^spawned-/;
const SHELL = /(?:^|[\\/])(?:\w*sh|powershell|nu|ion|cmd)(?:\.exe)?$/i;
/** What makes a shell run one command instead of opening for a person: `-c`, `-lc`, `/c`, `-Command`. */
const ONE_COMMAND = /^(?:-[a-z]*c|\/c|-command)$/i;
/** The host's own command that starts a lost program again (apps/host/src/resume). */
const RESUMED = "resume-exec";

/**
 * Whether this may be what stands in for a terminal whose program was lost. The core puts the machine's bare shell in
 * its place and a host its own command, both under the old name, and what the start said is gone. `keep` does not tell
 * the two apart from a new one: any call may turn it off.
 */
const mayStandIn = ([program = "", ...rest]: Terminal["argv"]): boolean =>
  rest.includes(RESUMED) || program === "" || (SHELL.test(program) && !rest.some((word) => ONE_COMMAND.test(word)));

/** What the core fixes when a terminal starts, as far as it tells who started it. */
export type StartFacts = Pick<Terminal, "name" | "template" | "argv">;

/**
 * Whether an agent, or a program, started this terminal. The core records nobody as its opener, so this goes by its name:
 * the core takes one only at the start, and no call changes it after. Doriterm's tools name what an agent starts, and the
 * app names what a person opens. The terminal that started it (`parent`) says nothing: a person types `hc run` in one too.
 * An app before this one gave a person's template the template's name, which therefore says nothing either. Labels are no
 * proof: any call may change them. What none of this tells is not an agent's.
 */
export function openedByAgent({ name, template, argv }: StartFacts): boolean {
  const own = name ?? "";
  if (NOT_AN_AGENTS.test(own)) return false;
  return AN_AGENTS.test(own) || (own !== "" && own !== template && !mayStandIn(argv));
}
