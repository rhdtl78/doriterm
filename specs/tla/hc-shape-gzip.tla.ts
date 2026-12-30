// Two consecutive HC handshakes, including an upgrade or downgrade between them.
// A resume replays authenticated records from the same session; a fresh handshake
// has a new ring. This models capability state, not cryptography or DEFLATE.
const REQUIRE_OFFER = true;
const REQUIRE_ECHO = true;
const RESET_ON_CONNECT = true;
const KEEP_ON_RESUME = true;
const RAW_INPUT = true;

let epoch = 0;
let phase = 0; // 0 ready, 1 hello, 2 reply, 3 open, 4 detached
let offered = false;
let supported = false;
let echo = false;
let encoder = false;
let decoder = false;
let replay = false;
let mismatch = false;
let delayed = false;

export function start(client: boolean, host: boolean) {
  if (phase !== 0 || epoch === 2) return;
  epoch++;
  phase = 1;
  offered = client;
  supported = host;
  if (RESET_ON_CONNECT) {
    decoder = false;
    encoder = false;
    replay = false;
  }
}

export function answer() {
  if (phase !== 1) return;
  echo = supported && (offered || !REQUIRE_OFFER);
  encoder = echo;
  phase = 2;
}

export function confirm() {
  if (phase !== 2) return;
  decoder = offered && (echo || !REQUIRE_ECHO);
  phase = 3;
}

export function reply(eligible: boolean) {
  if (phase !== 3 && phase !== 4) return;
  if (encoder && eligible) replay = true;
  if (phase === 3 && eligible && encoder !== decoder) mismatch = true;
}

export function input() {
  if (phase === 3 && encoder && !RAW_INPUT) delayed = true;
}

export function disconnect() {
  if (phase === 3) phase = 4;
}

export function resume() {
  if (phase !== 4) return;
  if (!KEEP_ON_RESUME) decoder = false;
  if (replay && !decoder) mismatch = true;
  replay = false;
  phase = 3;
}

export function abandon() {
  if (phase === 4) phase = 0;
}

export const freshStartsPlain = () => phase !== 1 || (!decoder && !encoder && !replay);
export const agreed = () => phase < 3 || (encoder === decoder && decoder === (offered && supported));
export const readableReplay = () => !mismatch;
export const immediateInput = () => !delayed;
