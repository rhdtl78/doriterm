/** What the person who pressed a key looks at, as far as the views' answers tell. */
export interface Sight {
  /** A frame went out to the views. */
  readonly sent: () => void;
  /** A view gave a sign of life. */
  readonly answered: () => void;
  /**
   * The `card`; omo's own `widget`, when no view draws the surface; or, in `doubt`, perhaps a card on a line that stands
   * still, or a page that has not drawn this card yet. `drawn`: whether a view has drawn the card.
   */
  readonly looks: (drawn: boolean) => "card" | "doubt" | "widget";
}

/** A surface whose frames nobody answers for this long is drawn by no view, or its line stands still. */
const UNWATCHED_MS = 10_000;
/**
 * Keys pressed while a line stands still arrive in one burst, before the view's answers to the frames it missed. So a
 * silent view does not mean that nobody looks: it may still answer for this long after the first key.
 */
const DOUBT_MS = 2_000;

export function viewSight(): Sight {
  /**
   * The silence under way: since the first frame no view answered, and when its first key came. All that is known of it
   * is kept here, so a view's answer ends all of it at once, whether or not a key comes before the next silence.
   */
  let silence: { readonly since: number; firstKey?: number } | undefined;
  /** Until a view has answered once in this session, people can only have seen omo's own cells. */
  let everAnswered = false;
  return {
    sent: () => {
      silence ??= { since: Date.now() };
    },
    answered: () => {
      silence = undefined;
      everAnswered = true;
    },
    looks: (drawn) => {
      const now = Date.now();
      if (silence === undefined || now - silence.since < UNWATCHED_MS) return drawn ? "card" : "doubt";
      if (!everAnswered) return "widget";
      silence.firstKey ??= now;
      return now - silence.firstKey < DOUBT_MS ? "doubt" : "widget";
    },
  };
}

/** After Enter answered, the next one is a held or doubled key, not a message: it would send the half-typed draft. */
const REPEAT_MS = 1_000;
/** A held key goes on repeating within this time. */
const HELD_MS = 250;

/** Tells a held or doubled Enter from the next one a person means. */
export function pressOnce(): {
  readonly given: () => void;
  readonly repeats: () => boolean;
  /** Another key came: the next Enter is a new one. */
  readonly otherKey: () => void;
} {
  let until = 0;
  return {
    given: () => {
      until = Date.now() + REPEAT_MS;
    },
    repeats: () => {
      const now = Date.now();
      if (now >= until) return false;
      until = Math.max(until, now + HELD_MS);
      return true;
    },
    otherKey: () => {
      until = 0;
    },
  };
}
