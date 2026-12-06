// Rubik's Cube solver — fresh two-phase (Kociemba-style) implementation.
// Written from scratch in this session for rubiks-cube-solver-01-run-20261206.
// The cube model (facelet order, 18 moves, half-turn metric) follows the kit's
// spec (program/generator/subject/cube.mjs); the search, pruning tables and
// strategy below are original work. No code is reused from any earlier entry.
//
// Strategy: phase 1 searches (corner twist, edge flip, E-slice) to the G1
// subgroup with IDA* and collects several shortest prefixes; phase 2 searches
// (corner perm, U/D edge perm, E-slice perm) inside G1, also IDA*, and the
// shortest total wins. All budgets are node counts, never the clock, so two
// runs on the same set produce byte-identical output (the rules require it).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B (indices 0..5). Corners 0..7: URF UFL ULB UBR DFR DLF DBL
// DRB. Edges 0..11: UR UF UL UB DR DF DL DB FR FL BL BR. A cubie state is
// cp[8], co[8], ep[12], eo[12]. A move is face*3+power (power 0 quarter,
// 1 half, 2 counter-quarter). In a move table, cp[to] is the old position
// whose cubie moves to `to`, and co[to] the twist added there (same for ep/eo).
const FACES = 'URFDLB';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six clockwise quarter turns (cubie permutations + orientation deltas).
const Q_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const Q_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const Q_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const Q_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solvedCubie = (): Cubie => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// Compose two quarter-turn tables: apply a, then b.
function composeMove(a: { cp: number[]; co: number[]; ep: number[]; eo: number[] }, b: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = a.cp[b.cp[to]]; co[to] = (a.co[b.cp[to]] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = a.ep[b.ep[to]]; eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// All 18 moves, built by composing quarter turns.
const MOVES: { cp: number[]; co: number[]; ep: number[]; eo: number[] }[] = [];
for (let f = 0; f < 6; f++) {
  const q = { cp: Q_CP[f], co: Q_CO[f], ep: Q_EP[f], eo: Q_EO[f] };
  MOVES.push(q);
  MOVES.push(composeMove(q, q));
  MOVES.push(composeMove(composeMove(q, q), q));
}

// Apply move m to a cubie state, in place.
function applyMove(c: Cubie, m: number): void {
  const mv = MOVES[m];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = c.cp[mv.cp[to]]; co[to] = (c.co[mv.cp[to]] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = c.ep[mv.ep[to]]; eo[to] = (c.eo[mv.ep[to]] + mv.eo[to]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
}

// Facelet string -> cubie state (Kociemba order U,R,F,D,L,B, 9 each).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ------------------------------------------------------------ coordinates
// twist: co[0..6] base 3 (2187). flip: eo[0..10] base 2 (2048). slice: the
// positions of the 4 E-slice edges among 12, colex-ranked (495); the solved
// slice (E edges at positions 8,9,10,11) ranks 494. cp: corner permutation
// Lehmer code (40320). epUD: permutation of the 8 U/D edges (40320). slice2:
// permutation of the 4 E-slice edges (24).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

function twistOf(c: Cubie): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + c.co[i];
  return t;
}
function flipOf(c: Cubie): number {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + c.eo[i];
  return f;
}
function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) pos.push(p);
  return C(pos[0], 1) + C(pos[1], 2) + C(pos[2], 3) + C(pos[3], 4);
}
const SLICE_SOLVED = 494;
function permIndex(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[p.length - 1 - i];
  }
  return idx;
}
function cpOf(c: Cubie): number { return permIndex(c.cp); }
function epUDOf(c: Cubie): number { return permIndex(c.ep.slice(0, 8)); }
function slice2Of(c: Cubie): number { return permIndex(c.ep.slice(8, 12).map((v) => v - 8)); }

// Decode a Lehmer index back to a permutation of length n.
function permFromIndex(idx: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p: number[] = [];
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = Math.floor(rest / f);
    rest -= q * f;
    p.push(avail.splice(q, 1)[0]);
  }
  return p;
}
// Unrank a 4-combination (colex): positions of the E edges.
function slicePosFromIndex(idx: number): number[] {
  const pos: number[] = [];
  let rest = idx;
  let p = 11;
  for (let k = 4; k >= 1; k--) {
    while (C(p, k) > rest) p--;
    pos.push(p);
    rest -= C(p, k);
    p--;
  }
  return pos.reverse();
}

// ------------------------------------------- coordinate move + prune tables
// A coordinate's move table is built by decoding the coordinate to a
// representative cubie state, applying the move, and re-encoding. Pruning
// tables are BFS distances from the solved coordinate, built once at startup.
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CP = 40320, N_EPUD = 40320, N_SLICE2 = 24;

function buildTwistMove(): Uint16Array {
  const t = new Uint16Array(N_TWIST * 18);
  for (let s = 0; s < N_TWIST; s++) {
    const co = new Array(8).fill(0);
    let rest = s;
    let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = rest % 3; rest = (rest / 3) | 0; sum += co[i]; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      let idx = 0;
      for (let i = 6; i >= 0; i--) idx = idx * 3 + nc[i];
      t[s * 18 + m] = idx;
    }
  }
  return t;
}
function buildFlipMove(): Uint16Array {
  const t = new Uint16Array(N_FLIP * 18);
  for (let s = 0; s < N_FLIP; s++) {
    const eo = new Array(12).fill(0);
    let rest = s;
    let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = rest % 2; rest = (rest / 2) | 0; sum += eo[i]; }
    eo[11] = (2 - (sum % 2)) % 2;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      let idx = 0;
      for (let i = 10; i >= 0; i--) idx = idx * 2 + ne[i];
      t[s * 18 + m] = idx;
    }
  }
  return t;
}
function buildSliceMove(): Uint16Array {
  const t = new Uint16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    const pos = slicePosFromIndex(s);
    const inSlice = new Array(12).fill(false);
    for (const p of pos) inSlice[p] = true;
    const ep = new Array(12);
    let u = 0, e = 8;
    for (let p = 0; p < 12; p++) ep[p] = inSlice[p] ? e++ : u++;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const ne = new Array(12);
      for (let to = 0; to < 12; to++) ne[to] = ep[mv.ep[to]];
      const npos: number[] = [];
      for (let p = 0; p < 12; p++) if (ne[p] >= 8) npos.push(p);
      t[s * 18 + m] = C(npos[0], 1) + C(npos[1], 2) + C(npos[2], 3) + C(npos[3], 4);
    }
  }
  return t;
}
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (as move numbers).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
function buildCpMove(): Uint16Array {
  const t = new Uint16Array(N_CP * 10);
  for (let s = 0; s < N_CP; s++) {
    const cp = permFromIndex(s, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2_MOVES[k]];
      const nc = new Array(8);
      for (let to = 0; to < 8; to++) nc[to] = cp[mv.cp[to]];
      t[s * 10 + k] = permIndex(nc);
    }
  }
  return t;
}
function buildEpMove(): Uint16Array {
  const t = new Uint16Array(N_EPUD * 10);
  for (let s = 0; s < N_EPUD; s++) {
    const ep = permFromIndex(s, 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2_MOVES[k]];
      const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = ep[mv.ep[to]];
      t[s * 10 + k] = permIndex(ne);
    }
  }
  return t;
}
function buildSlice2Move(): Uint8Array {
  const t = new Uint8Array(N_SLICE2 * 10);
  for (let s = 0; s < N_SLICE2; s++) {
    const ep = permFromIndex(s, 4).map((v) => v + 8);
    for (let k = 0; k < 10; k++) {
      const mv = MOVES[P2_MOVES[k]];
      const ne = new Array(4);
      for (let to = 0; to < 4; to++) ne[to] = ep[mv.ep[8 + to] - 8];
      t[s * 10 + k] = permIndex(ne);
    }
  }
  return t;
}

// BFS distances from `solved` over a move table (moves = table width).
function buildPrune(move: Uint16Array | Uint8Array, states: number, width: number, solved: number): Int8Array {
  const d = new Int8Array(states).fill(-1);
  const q = new Int32Array(states);
  let head = 0, tail = 0;
  d[solved] = 0;
  q[tail++] = solved;
  while (head < tail) {
    const s = q[head++];
    const ds = d[s] + 1;
    for (let m = 0; m < width; m++) {
      const ns = move[s * width + m];
      if (d[ns] < 0) { d[ns] = ds; q[tail++] = ns; }
    }
  }
  return d;
}

// Combined pruning tables: the max of single coordinates is a weak
// heuristic (it says 6 when the true phase-1 depth is 9), so the search
// wanders millions of nodes. Pairing coordinates tightens it a lot:
// twist+flip (2187 x 2048) for phase 1, corner-perm+E-slice and
// U/D-edge-perm+E-slice (40320 x 24 each) for phase 2. Built once at startup
// by BFS; the index packs the pair, so a transition is two table lookups.
function buildTFPrune(twM: Uint16Array, flM: Uint16Array): Int8Array {
  const N = N_TWIST * N_FLIP;
  const d = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  d[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const tw = s >> 11, fl = s & 2047;
    const ds = d[s] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = (twM[tw * 18 + m] << 11) | flM[fl * 18 + m];
      if (d[ns] < 0) { d[ns] = ds; q[tail++] = ns; }
    }
  }
  return d;
}
function buildPairPrune(permM: Uint16Array, s2M: Uint8Array): Int8Array {
  const N = N_CP * N_SLICE2;
  const d = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  d[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const p = (s / 24) | 0, s2 = s % 24;
    const ds = d[s] + 1;
    for (let k = 0; k < 10; k++) {
      const ns = permM[p * 10 + k] * 24 + s2M[s2 * 10 + k];
      if (d[ns] < 0) { d[ns] = ds; q[tail++] = ns; }
    }
  }
  return d;
}

// ------------------------------------------------------------- IDA* search
// Move pruning: never repeat a face; of an opposite-face pair only one order
// is tried (faces are ordered U R F D L B; opposite pairs are 0-3, 1-4, 2-5).
const OPP = [3, 4, 5, 0, 1, 2];
function faceOf(m: number): number { return (m / 3) | 0; }
function moveAllowed(m: number, prev: number): boolean {
  if (prev < 0) return true;
  const f = faceOf(m), pf = faceOf(prev);
  if (f === pf) return false;
  if (OPP[f] === pf && f < pf) return false;
  return true;
}

type Tables = {
  twM: Uint16Array; flM: Uint16Array; slM: Uint16Array;
  twP: Int8Array; flP: Int8Array; slP: Int8Array; tfP: Int8Array;
  cpM: Uint16Array; epM: Uint16Array; s2M: Uint8Array;
  cpP: Int8Array; epP: Int8Array; s2P: Int8Array; cpsP: Int8Array; epsP: Int8Array;
};
// Phase-1 heuristic: max of the single coordinates and the twist+flip pair.
function h1(T: Tables, tw: number, fl: number, sl: number): number {
  const a = T.twP[tw], b = T.flP[fl], c = T.slP[sl];
  const d = T.tfP[(tw << 11) | fl];
  return a > b ? (a > c ? (a > d ? a : d) : (c > d ? c : d)) : (b > c ? (b > d ? b : d) : (c > d ? c : d));
}
// Phase-2 heuristic: max of the single coordinates and the two perm+slice pairs.
function h2(T: Tables, cp: number, ep: number, s2: number): number {
  let m = T.cpP[cp];
  if (T.epP[ep] > m) m = T.epP[ep];
  if (T.s2P[s2] > m) m = T.s2P[s2];
  const c = T.cpsP[cp * 24 + s2];
  if (c > m) m = c;
  const e = T.epsP[ep * 24 + s2];
  if (e > m) m = e;
  return m;
}

let NODES = 0;
let NODE_LIMIT = 0;

// Phase 2: first solution of length <= bound (minimal bound found by caller).
function searchP2(T: Tables, cp: number, ep: number, s2: number, depth: number, bound: number, prev: number, path: number[]): number[] | null {
  NODES++;
  if (NODES > NODE_LIMIT) return null;
  const h = h2(T, cp, ep, s2);
  if (h === 0) return path.slice();
  if (depth + h > bound) return null;
  if (depth === bound) return null;
  for (let k = 0; k < 10; k++) {
    const m = P2_MOVES[k];
    if (!moveAllowed(m, prev)) continue;
    path.push(m);
    const r = searchP2(T, T.cpM[cp * 10 + k], T.epM[ep * 10 + k], T.s2M[s2 * 10 + k], depth + 1, bound, m, path);
    path.pop();
    if (r !== null || NODES > NODE_LIMIT) return r;
  }
  return null;
}

// Phase-1 prefixes of length exactly `bound`, up to K of them, in DFS order.
// (Yielding only exact-length prefixes keeps deeper bounds from re-yielding
// the shorter ones, so each bound contributes fresh prefixes.)
function* dfsP1Exact(T: Tables, tw: number, fl: number, sl: number, depth: number, bound: number, prev: number, path: number[]): Generator<number[]> {
  NODES++;
  if (NODES > NODE_LIMIT) return;
  const h = h1(T, tw, fl, sl);
  if (h === 0 && depth === bound) { yield path.slice(); return; }
  if (depth + h > bound) return;
  if (depth === bound) return;
  for (let m = 0; m < 18; m++) {
    if (!moveAllowed(m, prev)) continue;
    path.push(m);
    yield* dfsP1Exact(T, T.twM[tw * 18 + m], T.flM[fl * 18 + m], T.slM[sl * 18 + m], depth + 1, bound, m, path);
    path.pop();
    if (NODES > NODE_LIMIT) return;
  }
}

function collectPrefixes(T: Tables, tw0: number, fl0: number, sl0: number, bound: number, k: number): number[][] {
  const out: number[][] = [];
  for (const sol of dfsP1Exact(T, tw0, fl0, sl0, 0, bound, -1, [])) {
    out.push(sol);
    if (out.length >= k || NODES > NODE_LIMIT) break;
  }
  return out;
}

// Solve one cube. Returns move numbers, or null (should not happen).
// Node budget is shared by every search this cube runs, so the whole solve
// is a deterministic function of the input: no clock, no randomness.
// Policy: the shortest phase-1 prefixes do NOT give the shortest totals —
// their phase 2 runs long. So prefixes are tried at several phase-1 depths
// (minimal, +1, +2, +3), a few per depth, each with phase 2 capped by a
// total target (21 moves first). Only if nothing reaches the target is it
// raised, so the cube still gets a solving answer rather than none.
function solveCube(T: Tables, cube: Cubie, nodeBudget: number): number[] | null {
  const tw0 = twistOf(cube), fl0 = flipOf(cube), sl0 = sliceOf(cube);
  const h0 = h1(T, tw0, fl0, sl0);
  let best: number[] | null = null;
  NODES = 0;
  NODE_LIMIT = nodeBudget;
  const tryPrefix = (p1: number[], target: number): void => {
    const cap = best === null ? target - p1.length : best.length - p1.length - 1;
    if (cap < 0) return;
    const g1 = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
    for (const m of p1) applyMove(g1, m);
    const cp0 = cpOf(g1), ep0 = epUDOf(g1), s20 = slice2Of(g1);
    const lo = h2(T, cp0, ep0, s20);
    let p2: number[] | null = null;
    for (let b = lo; b <= cap; b++) {
      p2 = searchP2(T, cp0, ep0, s20, 0, b, -1, []);
      if (p2 !== null || NODES > NODE_LIMIT) break;
    }
    if (p2 !== null) {
      const total = p1.concat(p2);
      if (best === null || total.length < best.length) best = total;
    }
  };
  // One pass: walk phase-1 bounds upward from `start`; at each bound that
  // yields prefixes, try up to k of them with phase 2 capped so the total
  // stays within `target`. Stops after `maxProductive` productive bounds,
  // or once the total is good (<=19), or the node budget runs out. Records
  // the first productive bound (b1) for later passes.
  let b1 = -1;
  const pass = (target: number, start: number, k: number, maxProductive: number): void => {
    let productive = 0;
    for (let bound = start; bound <= start + 6 && productive < maxProductive; bound++) {
      if (bound > 13 || NODES > NODE_LIMIT) break;
      const prefs = collectPrefixes(T, tw0, fl0, sl0, bound, k);
      if (prefs.length === 0) continue;
      if (b1 < 0) b1 = bound;
      productive++;
      for (const p1 of prefs) tryPrefix(p1, target);
      if (best !== null && best.length <= 19) return;
    }
  };
  pass(21, h0, 200, 3);
  // If the 21 target found nothing, raise it: the cube's best total may
  // simply be longer (22-23), and a solving answer beats none.
  if (best === null && b1 >= 0 && NODES <= NODE_LIMIT) pass(23, b1, 200, 2);
  if (best === null && b1 >= 0 && NODES <= NODE_LIMIT) pass(30, b1, 200, 2);
  return best;
}

// ------------------------------------------------------------------- main
const T: Tables = {
  twM: buildTwistMove(), flM: buildFlipMove(), slM: buildSliceMove(),
  twP: new Int8Array(0), flP: new Int8Array(0), slP: new Int8Array(0), tfP: new Int8Array(0),
  cpM: buildCpMove(), epM: buildEpMove(), s2M: buildSlice2Move(),
  cpP: new Int8Array(0), epP: new Int8Array(0), s2P: new Int8Array(0), cpsP: new Int8Array(0), epsP: new Int8Array(0),
};
T.twP = buildPrune(T.twM, N_TWIST, 18, 0);
T.flP = buildPrune(T.flM, N_FLIP, 18, 0);
T.slP = buildPrune(T.slM, N_SLICE, 18, SLICE_SOLVED);
T.tfP = buildTFPrune(T.twM, T.flM);
T.cpP = buildPrune(T.cpM, N_CP, 10, 0);
T.epP = buildPrune(T.epM, N_EPUD, 10, 0);
T.s2P = buildPrune(T.s2M, N_SLICE2, 10, 0);
T.cpsP = buildPairPrune(T.cpM, T.s2M);
T.epsP = buildPairPrune(T.epM, T.s2M);

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 60000000;
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(T, cube, NODE_BUDGET);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
