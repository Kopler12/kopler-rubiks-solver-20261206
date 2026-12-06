// main.ts — Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// Two-phase (Kociemba) IDA* search, written from scratch for this entry.
// No dependencies, no network, no clock, no randomness: every cutoff is a
// node count, so two runs on the same set write byte-identical outputs.
// Pruning tables are generated at runtime (nothing is shipped), so the
// repository stays far under 1 MiB.
//
// How it works: a cube is a cubie state (corner/edge permutation and
// orientation, exactly the kit's cube.mjs model). Phase 1 searches for a
// short move sequence into the subgroup G1 (all corners and edges oriented,
// UD-slice edges in the slice); phase 2 solves inside G1, where only
// U/D quarter turns and R/L/F/B half turns are allowed. Coordinates
// (corner twist 2187, edge flip 2048, UD slice 495, corner perm 40320,
// non-slice edge perm 40320, slice perm 24) drive move tables and pruning
// tables built by breadth-first search from the solved cube.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACES = 'URFDLB';

// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF
// DL DB FR FL BL BR (0..11). The six face turns as cubie permutations and
// orientation changes, as specified by the kit's cube.mjs (BASIC).
export const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions (Kociemba order U,R,F,D,L,B, nine facelets each).
const _f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [_f('U', 9), _f('R', 1), _f('F', 3)], [_f('U', 7), _f('F', 1), _f('L', 3)],
  [_f('U', 1), _f('L', 1), _f('B', 3)], [_f('U', 3), _f('B', 1), _f('R', 3)],
  [_f('D', 3), _f('F', 9), _f('R', 7)], [_f('D', 1), _f('L', 9), _f('F', 7)],
  [_f('D', 7), _f('B', 9), _f('L', 7)], [_f('D', 9), _f('R', 9), _f('B', 7)],
];
const EDGE_FACELET = [
  [_f('U', 6), _f('R', 2)], [_f('U', 8), _f('F', 2)], [_f('U', 4), _f('L', 2)], [_f('U', 2), _f('B', 2)],
  [_f('D', 6), _f('R', 8)], [_f('D', 2), _f('F', 8)], [_f('D', 4), _f('L', 8)], [_f('D', 8), _f('B', 8)],
  [_f('F', 6), _f('R', 4)], [_f('F', 4), _f('L', 6)], [_f('B', 6), _f('L', 4)], [_f('B', 4), _f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The face opposite each face (U<->D, R<->L, F<->B), for canonical move order.
const OPP = [3, 4, 5, 0, 1, 2];
// Phase-2 moves only: U/D quarter turns and R/L/F/B half turns.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  const kk = Math.min(k, n - k);
  for (let i = 0; i < kk; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// ---- facelet string <-> cubie state (same rules as the kit's cube.mjs) ----
export function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  // Parity: a real cube has even corner-twist sum, even edge-flip sum and
  // matching corner/edge permutation parity.
  let sumCo = 0;
  let sumEo = 0;
  for (let i = 0; i < 8; i++) sumCo += co[i];
  for (let i = 0; i < 12; i++) sumEo += eo[i];
  if (sumCo % 3 !== 0 || sumEo % 2 !== 0) return null;
  const parity = (p) => {
    let inv = 0;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
    return inv % 2;
  };
  if (parity(cp) !== parity(ep)) return null;
  return { cp, co, ep, eo };
}

// ---- coordinates ----
export function twistCoord(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
export function twistFromCoord(t, co) {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}
export function flipCoord(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
export function flipFromCoord(f, eo) {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = s % 2;
}
// UD-slice coordinate: combination rank of the four slice-edge positions.
// Solved cube has slice edges at positions 8,9,10,11 -> rank 494.
export function sliceCoord(ep) {
  let c = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      c += binom(i, k + 1);
      k++;
    }
  }
  return c;
}
export function sliceFromCoord(s, ep) {
  const pos = [0, 0, 0, 0];
  let r = s;
  for (let k = 3; k >= 0; k--) {
    let n = k;
    while (binom(n + 1, k + 1) <= r) n++;
    pos[k] = n;
    r -= binom(n, k + 1);
  }
  let e = 0;
  let si = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) {
      ep[i] = 8 + si;
      si++;
    } else {
      ep[i] = e++;
    }
  }
}
export function permCoord(p, n) {
  let c = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    c += cnt * FACT[n - 1 - i];
  }
  return c;
}
export function permFromCoord(c, n, p) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (c / f) | 0;
    c -= idx * f;
    p[i] = avail.splice(idx, 1)[0];
  }
}

// ---- applying moves to a cubie state ----
const _ncp = new Array(8);
const _nco = new Array(8);
const _nep = new Array(12);
const _neo = new Array(12);
export function turnFace(cp, co, ep, eo, face) {
  const B = BASIC[face];
  for (let to = 0; to < 8; to++) {
    const from = B.cp[to];
    _ncp[to] = cp[from];
    _nco[to] = (co[from] + B.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = B.ep[to];
    _nep[to] = ep[from];
    _neo[to] = (eo[from] + B.eo[to]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    cp[i] = _ncp[i];
    co[i] = _nco[i];
  }
  for (let i = 0; i < 12; i++) {
    ep[i] = _nep[i];
    eo[i] = _neo[i];
  }
}
export function applyMove(cp, co, ep, eo, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(cp, co, ep, eo, face);
}

// ---- move tables: new coordinate after each of the 18 moves ----
// Each coordinate evolves independently of the others, so tables are built
// from a representative state with the other coordinates at solved.
let TM;
let FM;
let SM;
let CM;
let EM;
let PM;

function buildMoveTables() {
  TM = new Uint16Array(2187 * 18);
  FM = new Uint16Array(2048 * 18);
  SM = new Uint16Array(495 * 18);
  CM = new Uint16Array(40320 * 18);
  EM = new Uint16Array(40320 * 18);
  PM = new Uint16Array(24 * 18);
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const reset = () => {
    for (let i = 0; i < 8; i++) {
      cp[i] = i;
      co[i] = 0;
    }
    for (let i = 0; i < 12; i++) {
      ep[i] = i;
      eo[i] = 0;
    }
  };
  for (let t = 0; t < 2187; t++) {
    reset();
    twistFromCoord(t, co);
    for (let m = 0; m < 18; m++) {
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      TM[t * 18 + m] = twistCoord(c2);
    }
  }
  for (let f = 0; f < 2048; f++) {
    reset();
    flipFromCoord(f, eo);
    for (let m = 0; m < 18; m++) {
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      FM[f * 18 + m] = flipCoord(o2);
    }
  }
  for (let s = 0; s < 495; s++) {
    reset();
    sliceFromCoord(s, ep);
    for (let m = 0; m < 18; m++) {
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      SM[s * 18 + m] = sliceCoord(e2);
    }
  }
  for (let c = 0; c < 40320; c++) {
    reset();
    permFromCoord(c, 8, cp);
    for (let m = 0; m < 18; m++) {
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      CM[c * 18 + m] = permCoord(p2, 8);
    }
  }
  // Edge-perm (non-slice edges) and slice-perm tables are only meaningful
  // for phase-2 moves, which keep slice edges in the slice; other entries
  // stay 0 and are never indexed.
  for (let e = 0; e < 40320; e++) {
    reset();
    permFromCoord(e, 8, ep);
    for (let k = 0; k < P2_MOVES.length; k++) {
      const m = P2_MOVES[k];
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      EM[e * 18 + m] = permCoord(e2.slice(0, 8), 8);
    }
  }
  for (let s = 0; s < 24; s++) {
    reset();
    const sp = [0, 1, 2, 3];
    permFromCoord(s, 4, sp);
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + sp[i];
    for (let k = 0; k < P2_MOVES.length; k++) {
      const m = P2_MOVES[k];
      const c2 = co.slice();
      const e2 = ep.slice();
      const o2 = eo.slice();
      const p2 = cp.slice();
      applyMove(p2, c2, e2, o2, m);
      PM[s * 18 + m] = permCoord(e2.slice(8).map((x) => x - 8), 4);
    }
  }
}

// ---- pruning tables: BFS distances from the solved state ----
// Phase 1 pairs: (twist, flip), (twist, slice), (flip, slice). The slice
// coordinate of the solved cube is 494, not 0. Phase 2 pairs:
// (corner perm, slice perm), (edge perm, slice perm) over phase-2 moves.
let P1TF;
let P1TS;
let P1FS;
let P2CS;
let P2ES;

function bfsPair(sizeA, sizeB, moveA, moveB, start, moves) {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total);
  dist.fill(-1);
  const q = new Int32Array(total);
  dist[start] = 0;
  q[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const idx = q[head++];
    const a = (idx / sizeB) | 0;
    const b = idx - a * sizeB;
    const d = dist[idx] + 1;
    for (let k = 0; k < moves.length; k++) {
      const m = moves[k];
      const ni = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (dist[ni] === -1) {
        dist[ni] = d;
        q[tail++] = ni;
      }
    }
  }
  return dist;
}

function buildTables() {
  buildMoveTables();
  P1TF = bfsPair(2187, 2048, TM, FM, 0, ALL_MOVES);
  P1TS = bfsPair(2187, 495, TM, SM, 494, ALL_MOVES);
  P1FS = bfsPair(2048, 495, FM, SM, 494, ALL_MOVES);
  P2CS = bfsPair(40320, 24, CM, PM, 0, P2_MOVES);
  P2ES = bfsPair(40320, 24, EM, PM, 0, P2_MOVES);
}

// Admissible heuristics: the max of the pair tables (-1 means unreachable,
// which never happens for a real cube state; treated as 0).
function h1(t, f, s) {
  let h = P1TF[t * 2048 + f];
  const a = P1TS[t * 495 + s];
  if (a > h) h = a;
  const b = P1FS[f * 495 + s];
  if (b > h) h = b;
  return h < 0 ? 0 : h;
}
function h2(c, e, sp) {
  let h = P2CS[c * 24 + sp];
  const b = P2ES[e * 24 + sp];
  if (b > h) h = b;
  return h < 0 ? 0 : h;
}

// ---- search: node-count budgets only, never the clock ----
const ABORT = Symbol('abort');
let nodesUsed = 0;
let nodeLimit = 0;
const path1 = new Array(13).fill(0);
const path2 = new Array(19).fill(0);
let solLen2 = 0;
let solution = null;

const NODE_POOL = 100000000;
const PASS_A = 4000000;
const PASS_B = 8000000;

function dfs2(depth, limit, prevFace, c, e, sp) {
  if (++nodesUsed > nodeLimit) throw ABORT;
  const h = h2(c, e, sp);
  if (depth + h > limit) return false;
  if (h === 0) {
    solLen2 = depth;
    return true;
  }
  for (let k = 0; k < P2_MOVES.length; k++) {
    const m = P2_MOVES[k];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && OPP[face] === prevFace && face < prevFace) continue;
    path2[depth] = m;
    if (dfs2(depth + 1, limit, face, CM[c * 18 + m], EM[e * 18 + m], PM[sp * 18 + m])) return true;
  }
  return false;
}

// Phase 2 from the G1 state reached by path1[0..d1) applied to the
// SCRAMBLED cube: replay the phase-1 moves from the start cube, then
// iterative-deepening search inside G1.
let startCube = null;
function tryPhase2(d1, totalMax) {
  const cp = startCube.cp.slice();
  const co = startCube.co.slice();
  const ep = startCube.ep.slice();
  const eo = startCube.eo.slice();
  for (let i = 0; i < d1; i++) applyMove(cp, co, ep, eo, path1[i]);
  const c = permCoord(cp, 8);
  const e = permCoord(ep.slice(0, 8), 8);
  const sp = permCoord(ep.slice(8).map((x) => x - 8), 4);
  const h = h2(c, e, sp);
  const maxLim2 = totalMax - d1;
  for (let lim2 = h; lim2 <= maxLim2; lim2++) {
    if (dfs2(0, lim2, -1, c, e, sp)) {
      solution = path1.slice(0, d1).concat(path2.slice(0, solLen2));
      return true;
    }
  }
  return false;
}

// Phase-1 IDA*: reach G1 at exactly `limit` moves. A G1 state is only
// checked at the leaf depth; paths may pass through G1 on the way, and the
// outer loop tries every phase-1 depth, so no solution is lost by that.
function dfs1(depth, limit, prevFace, t, f, s, totalMax) {
  if (++nodesUsed > nodeLimit) throw ABORT;
  const h = h1(t, f, s);
  if (depth + h > limit) return false;
  if (depth === limit) {
    if (h === 0 && tryPhase2(depth, totalMax)) return true;
    return false;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && OPP[face] === prevFace && face < prevFace) continue;
    path1[depth] = m;
    if (dfs1(depth + 1, limit, face, TM[t * 18 + m], FM[f * 18 + m], SM[s * 18 + m], totalMax)) return true;
  }
  return false;
}

// One attempt: any solution of total length <= totalMax, within `slice`
// nodes. Returns { moves, status } with status found | none | exhausted.
function attempt(cube, totalMax, slice) {
  startCube = cube;
  const t0 = twistCoord(cube.co);
  const f0 = flipCoord(cube.eo);
  const s0 = sliceCoord(cube.ep);
  nodeLimit = nodesUsed + slice;
  try {
    const h0 = h1(t0, f0, s0);
    for (let d1 = h0; d1 <= 12; d1++) {
      if (totalMax - d1 < 0) continue;
      if (dfs1(0, d1, -1, t0, f0, s0, totalMax)) {
        return { moves: solution.slice(), status: 'found' };
      }
    }
    return { moves: null, status: 'none' };
  } catch (e) {
    if (e === ABORT) return { moves: null, status: 'exhausted' };
    throw e;
  }
}

function solveAll(cubes) {
  const n = cubes.length;
  const results = new Array(n).fill(null);
  const settled = new Array(n).fill(false);
  // Pass A: guarantee a valid answer for every cube (<=22 first, then longer).
  for (let i = 0; i < n; i++) {
    if (!cubes[i].cube) {
      settled[i] = true;
      continue;
    }
    for (const T of [22, 24, 26, 28]) {
      const r = attempt(cubes[i].cube, T, PASS_A);
      if (r.moves) {
        results[i] = r.moves;
        break;
      }
    }
    if (!results[i]) settled[i] = true;
  }
  // Pass B: spend the remaining node pool shortening answers, round-robin,
  // one target length at a time per cube, until 19 moves or the pool ends.
  let progress = true;
  while (progress && nodesUsed < NODE_POOL) {
    progress = false;
    for (let i = 0; i < n; i++) {
      if (settled[i] || !results[i] || results[i].length <= 19) continue;
      if (nodesUsed >= NODE_POOL) break;
      const slice = Math.min(PASS_B, NODE_POOL - nodesUsed);
      const r = attempt(cubes[i].cube, results[i].length - 1, slice);
      if (r.moves) {
        results[i] = r.moves;
        progress = true;
      } else {
        settled[i] = true;
      }
    }
  }
  return results;
}

function main() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const cubes = ids.map((id) => {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    return { id, cube: cubeFromFacelets(text) };
  });
  const results = solveAll(cubes);
  for (let i = 0; i < cubes.length; i++) {
    const moves = results[i];
    const text = moves ? moves.map(moveName).join(' ') : '';
    mkdirSync(join(O, cubes[i].id), { recursive: true });
    writeFileSync(join(O, cubes[i].id, 'solution.txt'), text + '\n');
  }
}

const isMain = process.argv[1] ? import.meta.url === pathToFileURL(resolve(process.argv[1])).href : false;
if (isMain) main();

// Test hooks (unused when the grader runs the file as main).
export { buildTables };
export function debugTables() {
  return { TM, FM, SM, CM, EM, PM, P1TF, P1TS, P1FS, P2CS, P2ES };
}
export function debugHeuristics() {
  return { h1, h2 };
}
export function debugAttempt(cube, totalMax, slice) {
  const before = nodesUsed;
  const r = attempt(cube, totalMax, slice);
  return { moves: r.moves, status: r.status, nodes: nodesUsed - before };
}
export function debugNodes() {
  return nodesUsed;
}
export function debugResetNodes() {
  nodesUsed = 0;
}
