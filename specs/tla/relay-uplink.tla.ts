// Uplink (packages/relay-client/src/uplink.ts): a host's one connection to the relay, redialed after every loss until it
// is stopped. Up to three sockets. A socket is 0 not dialed, 1 up (connecting or open), 2 closing or 3 closed: its close
// event can come long after the uplink gave it up (#frame's stalled session) and dialed the next one. The answer to the
// relay's challenge is signed asynchronously, so a stop or a loss can come first. Left out: the lengths of the backoff,
// passes, pairing slots and the sessions on the connection.
type Socket = 1 | 2 | 3;
let sockets = { 1: 1, 2: 0, 3: 0 };
let signing = { 1: false, 2: false, 3: false };
let current = 1;
let latest = 1;
let timers = 0;
let done = false;
let dialedAfterStop = false;
let answeredAfterStop = false;

// #finish: stop(), or a close code that ends the uplink for good (4409).
const finish = () => {
  if (done) return;
  done = true;
  timers = 0;
  if (current === 1 && sockets[1] === 1) sockets[1] = 2;
  if (current === 2 && sockets[2] === 1) sockets[2] = 2;
  if (current === 3 && sockets[3] === 1) sockets[3] = 2;
  current = 0;
};
// #lost: only the socket in use counts, and its redial waits on a timer.
const lost = (socket: Socket, final: boolean) => {
  if (socket !== current) return;
  current = 0;
  if (final) {
    finish();
    return;
  }
  timers += 1;
};

export const challenge = (socket: Socket) => {
  if (sockets[socket] === 1) signing[socket] = true;
};
// #answer goes on once the signature is there; it is sent only on a socket that is still open.
export const signed = (socket: Socket) => {
  if (!signing[socket]) return;
  signing[socket] = false;
  if (sockets[socket] !== 1) return;
  if (done) answeredAfterStop = true;
};
export const closes = (socket: Socket, final: boolean) => {
  if (sockets[socket] !== 1 && sockets[socket] !== 2) return;
  sockets[socket] = 3;
  lost(socket, final);
};
// The uplink closes a socket itself and does not wait for its close event.
export const givesUp = (socket: Socket) => {
  if (socket !== current || sockets[socket] !== 1) return;
  sockets[socket] = 2;
  lost(socket, false);
};
export const redials = () => {
  if (timers === 0 || latest === 3) return;
  timers -= 1;
  if (done) dialedAfterStop = true;
  latest += 1;
  current = latest;
  if (latest === 2) sockets[2] = 1;
  if (latest === 3) sockets[3] = 1;
};
export const stop = () => {
  finish();
};

export const oneSocketUp = () => [sockets[1], sockets[2], sockets[3]].filter((socket) => socket === 1).length <= 1;
/** An uplink nobody stopped has a socket that is up or one redial on its way, never both. */
export const alwaysComesBack = () =>
  done ||
  (current === 0 && timers === 1) ||
  (timers === 0 &&
    ((current === 1 && sockets[1] === 1) ||
      (current === 2 && sockets[2] === 1) ||
      (current === 3 && sockets[3] === 1)));
export const stoppedForGood = () => !done || (current === 0 && timers === 0 && !dialedAfterStop && !answeredAfterStop);
