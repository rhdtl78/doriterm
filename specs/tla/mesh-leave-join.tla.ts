// Leaving a mesh against joins, a second leave and a stop (syncHooks.left and HostSync, apps/host/src/mesh, #4840).
// Mesh 1 is left first, mesh 2 joined next and perhaps left too, mesh 3 joined last.
// Left out: a third leave, a removal that fails, and what sync does once it runs.
type Mesh = 0 | 1 | 2 | 3;
let file: Mesh = 1;
let running: Mesh = 1;
/** The mesh whose leave stopped the running gossip, until its removals and HostSync.leave are over; 0 for none. */
let leaving: Mesh = 0;
/** Removals running: each takes out every mesh machine this core lists. */
let removals = 0;
let left = 0;
let joined: Mesh = 1;
let stopped = false;
/** Joins' sessions handed over while leaving. */
let held: { two: boolean; three: boolean } = { two: false, three: false };
/** The mesh whose join's session the running mesh has. */
let attached: Mesh = 0;
let removedNew = false;

const sync = (session: Mesh) => {
  if (stopped) return;
  if (running !== 0 && leaving !== 0) {
    if (session === 2) held = { two: true, three: held.three };
    if (session === 3) held = { two: held.two, three: true };
    return;
  }
  if (file === 0) return;
  if (running === 0) running = file;
  if (session === file) attached = session;
};

// MeshCommands.leave deletes mesh.json and calls the hook in one step; a leave during a removal shares it.
export const leave = () => {
  if (file === 0 || left === 2 || stopped) return;
  left++;
  file = 0;
  if (leaving !== 0) return;
  leaving = running;
  removals++;
};
export const join = () => {
  if (file !== 0 || joined === 3) return;
  joined = joined === 1 ? 2 : 3;
  file = joined;
  sync(joined);
};
// The core removes one machine after the other while a removal runs.
export const removesOne = () => {
  if (removals > 0 && running !== 0 && running !== leaving) removedNew = true;
};
export const removalEnds = () => {
  if (removals === 0) return;
  removals--;
  running = 0;
  attached = 0;
  if (removals === 0) leaving = 0;
  const { two, three } = held;
  held = { two: false, three: false };
  if (two) sync(2);
  if (three) sync(3);
  sync(0);
};
export const stop = () => {
  stopped = true;
};

/** Once no leave runs, a live host runs the mesh its file names, over that join's session. */
export const newMeshRuns = () =>
  stopped || leaving !== 0 || (file === 0 ? running === 0 : running === file && (file === 1 || attached === file));
export const removalSparesTheNewMesh = () => !removedNew;
/** While the old mesh's machines are removed no other mesh runs. */
export const nothingStartsWhileLeaving = () => leaving === 0 || running === leaving;
