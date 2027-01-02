// The page's own line falls silent behind typed keys (#5149, step 2). Two keys; the person types the second whenever they
// like. A key is 0 not typed, 1 on the line, 2 run, 3 not run and told, 4 kept by the page. The host runs no key older than
// 10 s and none behind it (contract v1.15). Not in it: large pastes, a new line and other machines are left out.
let k1 = 0;
let k2 = 0;
let old1 = false;
let old2 = false;
let still = false;
/** Nothing at all has come from the core for 10 s behind a key. */
let silent = false;
/** From then on until the core has answered: what is typed stays in the page. */
let keeps = false;
let held = false;
let told1 = false;
let told2 = false;
/** The second key was typed by a person who had been told about the first. */
let knew = false;

const tell = () => {
  held = true;
  if (k1 === 1) told1 = true;
  if (k2 === 1) told2 = true;
};
/** Until the core has answered nothing more is written into the line, also after the person has said that they type on. */
const put = () => (keeps ? 4 : 1);
export const typeFirst = () => {
  if (k1 === 0 && !held) k1 = put();
};
export const typeSecond = () => {
  if (k1 === 0 || k2 !== 0 || held) return;
  knew = told1;
  k2 = put();
};
export const typeOn = () => {
  held = false;
};

export const stall = () => {
  still = true;
};
export const goOn = () => {
  still = false;
};
/** Ten seconds have passed over a key with nothing from the core. */
export const ageFirst = () => {
  if (!still || old1 || (k1 !== 1 && k1 !== 4)) return;
  old1 = true;
  if (k1 === 1 && !silent) {
    silent = true;
    keeps = true;
    tell();
  }
};
export const ageSecond = () => {
  if (!still || old2 || (k2 !== 1 && k2 !== 4)) return;
  if (!old1 && (k1 === 1 || k1 === 4)) return;
  old2 = true;
  if (k2 === 4) {
    k2 = 3;
    told2 = true;
    held = true;
  } else if (!silent) {
    silent = true;
    keeps = true;
    tell();
  }
};
/** The host takes the oldest key on the line; one that is too old ends the stream, with all that is behind it. */
export const hostTakes = () => {
  if (still || (k1 !== 1 && k2 !== 1)) return;
  const first = k1 === 1;
  if (first ? old1 : old2) {
    if (k1 === 1) {
      k1 = 3;
      told1 = true;
    }
    if (k2 === 1) {
      k2 = 3;
      told2 = true;
    }
    held = true;
  } else if (first) k1 = 2;
  else k2 = 2;
};
/** Something comes from the core, output perhaps. */
export const hears = () => {
  if (!still) silent = false;
};
/** The core answers behind the first key, so it has taken or refused that: what the page has kept goes out, unless it is held. */
export const answers = () => {
  if (still || !keeps || k1 === 1) return;
  silent = false;
  keeps = false;
  if (k2 !== 4) return;
  if (held || old2) {
    k2 = 3;
    told2 = true;
    held = true;
  } else k2 = 1;
};
/** A key can have run while its answer is lost: only the answers stand still. */
export const answersLost = () => {
  if (k1 !== 1 || old1 || still) return;
  k1 = 2;
};

export const noKeyRunsBehindAGapNobodyKnowsOf = () => k2 !== 2 || k1 === 2 || knew;
export const everyOldKeyIsTold = () => (k1 !== 1 || !old1 || told1) && (k2 !== 1 || !old2 || told2);
export const whatIsNotRunIsTold = () => (k1 !== 3 || told1) && (k2 !== 3 || told2);
