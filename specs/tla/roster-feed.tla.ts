// RosterFeed (apps/web/src/roster/feed.ts): the first picture (terminal.list) and the stream (events.subscribe) are asked for
// together; a stream that ends while its connection stays is opened again after a wait that doubles to a cap.
const CAP = 4;
let line: "up" | "ended" = "up";
let closed = false;
let list: "none" | "asked" | "came" | "failed" = "none";
let stream: "none" | "asked" | "open" | "failed" = "none";
let loaded = false;
let errorShown = false;
let waiting = false;
let step = 0;
/** The step the last wait was taken at, while the stream has not opened since. */
let lastStep = -1;
let shrank = false;
let late = false;

const asks = () => {
  if (closed || line === "ended") return;
  waiting = false;
  list = "asked";
  stream = "asked";
};
const reopens = () => {
  if (line === "ended") return;
  if (step <= lastStep && lastStep < CAP) shrank = true;
  lastStep = step;
  if (step < CAP) step += 1;
  waiting = true;
};
export const starts = () => {
  if (list === "none") asks();
};
export const listEnds = (well: boolean) => {
  if (list !== "asked") return;
  list = well && line === "up" ? "came" : "failed";
  if (closed) return;
  errorShown = list === "failed";
  if (list !== "came") return;
  loaded = true;
  if (stream === "failed" && !waiting) reopens();
};
export const streamEnds = (opens: boolean) => {
  if (stream !== "asked") return;
  if (closed) {
    stream = "none";
    return;
  }
  if (opens && line === "up") {
    stream = "open";
    step = 0;
    lastStep = -1;
    // Its first word is a snapshot, a picture of its own.
    loaded = true;
    errorShown = false;
    return;
  }
  stream = "failed";
  errorShown = true;
  if (loaded) reopens();
};
export const coreClosesStream = () => {
  if (stream !== "open" || closed) return;
  stream = "none";
  reopens();
};
export const waitEnds = () => {
  if (!waiting) return;
  if (closed) late = true;
  waiting = false;
  asks();
};
// Try again stands beside an error while there is no picture yet (#819).
export const triesAgain = () => {
  if (!closed && !loaded && errorShown) asks();
};
export const lineEnds = () => {
  line = "ended";
};
export const closes = () => {
  closed = true;
  waiting = false;
};

export const nothingRunsOn = () => !closed || !waiting;
export const nothingAfterClose = () => !late;
export const waitsGrow = () => !shrank;
// A picture without a stream goes stale: something must be on its way to open one, or the person must see that it failed.
export const neverSilentlyStale = () =>
  closed || line === "ended" || !loaded || stream === "open" || stream === "asked" || waiting || list === "asked";
