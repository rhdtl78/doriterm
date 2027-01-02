// publishMeshStatusOnCore (apps/host/src/mesh/status-publisher.ts, #5583): one tick at a time and at most one waiting, asked for
// by a timer and by every foreign write that is put right. Time is only whether a tick's time has passed; the sliding window of
// restoreLimit is taken as starting anew then. "writes" runs on a link kept from an earlier tick, "rewrites" on a fresh one.
type At = "idle" | "drops" | "opens" | "writes" | "redrops" | "reopens" | "rewrites";
const RESTORES_PER_TICK = 3;
let at: At = "idle";
let queued = true;
let stopped = false;
let link: "none" | "open" | "dead" = "none";
let timer = false;
let due = false;
/** The timer's chain goes on once this tick is over: the waiting one, the running one. */
let chainWaits = true;
let chainRuns = false;
let comparing = false;
let restores = 0;
/** Ticks begun since a tick's time last passed, and links opened by the one running. */
let ticks = 0;
let opens = 0;
let lateWrite = false;
let lateOpen = false;

const over = () => {
  at = "idle";
  if (chainRuns && !stopped) timer = true;
  chainRuns = false;
};
// Before a fresh link the old one is waited out, and a stop may come meanwhile.
export const dropped = () => {
  if (at !== "drops" && at !== "redrops") return;
  if (stopped) return over();
  lateOpen ||= stopped;
  opens += 1;
  at = at === "drops" ? "opens" : "reopens";
};
export const begins = () => {
  if (at !== "idle" || !queued) return;
  queued = false;
  chainRuns = chainWaits;
  chainWaits = false;
  if (stopped) return over();
  ticks += 1;
  opens = 0;
  if (link === "open") at = "writes";
  else at = "drops";
};
export const opened = (well: boolean) => {
  if (at !== "opens" && at !== "reopens") return;
  if (stopped || !well) {
    link = "none";
    return over();
  }
  link = "open";
  at = "rewrites";
};
// One document of the four; the host asks whether it was stopped before each.
export const writesDocument = () => {
  if ((at !== "writes" && at !== "rewrites") || link !== "open") return;
  if (stopped) return over();
  lateWrite ||= stopped;
};
export const written = () => {
  if (at !== "writes" && at !== "rewrites") return;
  if (link === "open") return over();
  if (at === "writes" && !stopped) {
    at = "redrops";
    return;
  }
  link = "none";
  over();
};
export const coreDies = () => {
  if (link === "open") link = "dead";
};
// Anybody writes a document this host answers for: it is read, and put right when it differs.
export const foreignWrite = () => {
  if (!stopped && link === "open") comparing = true;
};
export const compared = (same: boolean) => {
  if (!comparing) return;
  comparing = false;
  if (same || restores >= RESTORES_PER_TICK) return;
  restores += 1;
  queued = true;
};
export const timePasses = () => {
  restores = 0;
  ticks = 0;
  if (timer) due = true;
};
export const timerFires = () => {
  if (!timer || !due) return;
  timer = false;
  due = false;
  queued = true;
  chainWaits = true;
};
export const stop = () => {
  stopped = true;
  timer = false;
  due = false;
  link = "none";
};

export const nothingRunsOn = () => !stopped || !timer;
export const nothingAfterStop = () => !lateWrite && !lateOpen;
// The timer's tick, one that waited since before, and the restores: another writer cannot ask for more.
export const boundedTicks = () => ticks <= RESTORES_PER_TICK + 2;
export const boundedOpens = () => opens <= 2;
// However often the core goes away, the next try is always on its way.
export const triesAgain = () => stopped || timer || chainWaits || chainRuns;
