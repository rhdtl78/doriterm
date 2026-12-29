// Which omo engines take an answer to a session's question. From this version on the engine is known
// to settle a permission or a sign-in only through the dialog that asked, never through a message.

/** The oldest engine that was checked. */
export const ANSWER_ENGINE_SINCE = "2026.12.18";

/** An engine version by its date and count (`2026.12.18-3`); undefined for a version of another kind. */
const partsOf = (version: string): readonly number[] | undefined => {
  const parts = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:-(\d+))?$/.exec(version);
  return parts?.slice(1).map((part) => Number(part ?? 0));
};

/** Whether the engine that holds a session is known to take an answer as a question's alone. */
export const takesAnswers = (engine: string | undefined): boolean => {
  const [has, since] = [
    engine === undefined ? undefined : partsOf(engine),
    partsOf(ANSWER_ENGINE_SINCE),
  ];
  if (has === undefined || since === undefined) return false;
  const at = has.findIndex((part, index) => part !== since[index]);
  return at === -1 || (has[at] ?? 0) > (since[at] ?? 0);
};
