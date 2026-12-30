import { CloseCode, RESUME_ANSWER_LENGTH, RESUME_REQUEST_LENGTH } from "@doriface/crypto";
import type { RelayObserver } from "./relay-route.ts";

/** The page's sockets to the host: closed or silent, and refused while `down`. */
export function relayLine() {
  const open = new Set<Parameters<NonNullable<RelayObserver["opened"]>>[0]>();
  const state = { down: false };
  /** Told of a dial that asks to carry the session on, while the host has forgotten it. */
  let refused: (() => void) | undefined;
  /** The socket the page asked to carry the session on over, and who waits for the host's yes. */
  let asked: number | undefined;
  let carried: (() => void) | undefined;
  const observer: RelayObserver = {
    fromRelay: (bytes, id) => {
      if (id !== asked || bytes !== RESUME_ANSWER_LENGTH) return;
      asked = undefined;
      carried?.();
    },
    toRelay: (bytes, id) => {
      if (bytes !== RESUME_REQUEST_LENGTH) return;
      asked = id;
      if (refused === undefined) return;
      for (const socket of open) if (socket.id === id) socket.drop(CloseCode.ResumeRefused, "no such session");
      refused();
      refused = undefined;
    },
    opened: (socket) => (state.down ? socket.drop(4008, "still down") : open.add(socket)),
  };
  return {
    observer,
    close: () => {
      state.down = true;
      for (const socket of open) socket.drop(4008, "blip");
      open.clear();
    },
    silence: () => {
      state.down = true;
      for (const socket of open) socket.silence();
    },
    /** Nothing passes until `goOn`, and nothing is lost: the line only stalls. */
    pause: () => {
      for (const socket of open) socket.pause();
    },
    /** The same for what comes from the host alone. */
    pauseAnswers: () => {
      for (const socket of open) socket.pauseAnswers();
    },
    goOn: () => {
      for (const socket of open) socket.goOn();
    },
    /** The host has forgotten the session, as after its restart: the next try to carry it on is refused. */
    forget: (): Promise<void> => {
      state.down = false;
      for (const socket of open) socket.drop(4008, "blip");
      open.clear();
      return new Promise((resolve) => (refused = resolve));
    },
    /** Settles once the host has said that it carries the session on. */
    carriedOn: (): Promise<void> => new Promise((resolve) => (carried = resolve)),
    back: () => {
      state.down = false;
      for (const socket of open) socket.drop(4008, "blip");
      open.clear();
    },
  };
}

export type RelayLine = ReturnType<typeof relayLine>;
