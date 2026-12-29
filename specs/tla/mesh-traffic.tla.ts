// Shared status publication and MeshReader.changed after warm-up (#5583).
// Two publishers, three connected peers, two independent viewers. Stable membership,
// successful reads, no gaps, explicit refreshes, legacy writers or transport keepalives.
// Count changed public documents and peer status/approval pairs, not local version checks.
// Faults: competing writers, retaining just one host, refresh-all, or forgetting the trailing read.
const SHARED_VIEW = true;
const KEEP_BOTH = true;
const TARGET_ONLY = true;
const TRAILING = true;
const PEERS = 3;

type Host = "a" | "b";
type Viewer = "left" | "right";

// One new request per host. A slot retains its owner even when the two lists have equal length.
let submitted = { a: false, b: false };
let changes = 0;
let published = 0;
let writes = 0;
let omitted = false;

// Each successful publisher reads the current parts at the document version it replaces.
// A conflict retries from a fresh read. A restore and a timer have the same publish rule.
export function submit(host: Host) {
  if (submitted[host]) return;
  submitted[host] = true;
  changes++;
}

export function tick(host: Host) {
  const a = submitted.a ? 1 : 0;
  const b = submitted.b ? 2 : 0;
  const merged = KEEP_BOTH ? a + b : a !== 0 ? a : b;
  // Bit 4 stands for the other writer's distinct self field, independent of its join list.
  const next = merged + (!SHARED_VIEW && host === "b" ? 4 : 0);
  if (submitted.a && submitted.b && merged !== 3) omitted = true;
  if (published === next) return;
  published = next;
  writes++;
}

// Project the remote-read budget onto one named peer. Each other peer has its own
// invalidation, but the same batch timer. Sum this bound over peers and viewers:
// at most two calls per delivered peer change per viewer, independent of publisher count.
let remote = 0;
let seen = { left: 0, right: 0 };
let local = { left: 0, right: 0 };
let windowOpen = { left: false, right: false };
let dirty = { left: false, right: false };
let reads = { left: 0, right: 0 };

// The ordered feed delivers a local write once per viewer. The remote cache stays warm.
export function localEvent(viewer: Viewer) {
  if (local[viewer] === writes) return;
  local[viewer]++;
  if (!TARGET_ONLY) reads[viewer] += PEERS;
  windowOpen[viewer] = true;
}

// Up to three successive versions of the same peer, delivered to both viewers.
export function peerEvent() {
  if (remote === 3) return;
  remote++;
  invalidate("left");
  invalidate("right");
}

function invalidate(viewer: Viewer) {
  if (windowOpen[viewer]) {
    dirty[viewer] = true;
    return;
  }
  windowOpen[viewer] = true;
  readPeer(viewer);
}

function readPeer(viewer: Viewer) {
  reads[viewer] += TARGET_ONLY ? 1 : PEERS;
  seen[viewer] = remote;
}

export function endWindow(viewer: Viewer) {
  if (!windowOpen[viewer]) return;
  windowOpen[viewer] = dirty[viewer];
  if (TRAILING && dirty[viewer]) readPeer(viewer);
  dirty[viewer] = false;
}

export const noIdleRewrites = () => writes <= changes;
export const noUnrelatedReads = () => reads.left <= remote && reads.right <= remote;
export const includesBothHosts = () => !omitted;
export const latestOrQueued = () => (seen.left === remote || dirty.left) && (seen.right === remote || dirty.right);
