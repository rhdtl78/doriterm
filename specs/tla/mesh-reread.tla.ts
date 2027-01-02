// MeshReader.changed (apps/web/src/mesh/mesh-reader.ts, #5583) and the effect that feeds it (use-mesh.ts): the first change
// reads at once and opens a window, the changes of that window are read together at its end.
let shown = true;
let window = false;
let changedSince = false;
/** Reads that changes asked for since the window opened. */
let reads = 0;
/** A change nobody has read yet, and none on its way. */
let unread = false;
let lateRead = false;

const readChanged = () => {
  changedSince = false;
  unread = false;
  window = true;
  reads += 1;
  if (!shown) lateRead = true;
};
export const changed = () => {
  // The effect's cleanup takes the roster's listeners away before it stops the reader.
  if (!shown) return;
  unread = true;
  if (window) changedSince = true;
  else {
    reads = 0;
    readChanged();
  }
};
export const windowEnds = () => {
  if (!window) return;
  window = false;
  reads = 0;
  if (changedSince) readChanged();
};
export const unmounts = () => {
  shown = false;
  window = false;
};
// Mounted again, everything is read once.
export const mounts = () => {
  if (shown) return;
  shown = true;
  unread = false;
};

export const nothingRunsOn = () => shown || !window;
export const nothingAfterUnmount = () => !lateRead;
export const oneReadPerWindow = () => reads <= 1;
export const everyChangeIsRead = () => !shown || !unread || window;
