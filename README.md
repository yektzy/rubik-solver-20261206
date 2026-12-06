# Rubik's Cube Solver — make.fun entry

Fresh two-phase (Kociemba-style) solver for `rubiks-cube-solver-01-run-20261206`,
written from scratch in this session. No code is reused from any earlier entry.

## Practice score (kit scorer, official)

**683,493** — 10/10 solved, passed=1. House baseline (two-phase 1.0.0): 585,405,
so this entry is **+98,088 above baseline**. Average 20.7 → **19.5 moves**
(lengths 19, 20, 21, 20, 19, 20, 21, 19, 20, 16). Runtime ~11 s for the set
(limit 60 s); deterministic (two runs byte-identical).

## How it works

- Own cubie model (facelet order, 18 moves, half-turn metric) following the
  kit's spec; search, pruning tables and strategy are original work.
- Phase 1 (twist, flip, E-slice) to the G1 subgroup with IDA*, using single
  and pair pruning tables (twist+flip, twist+slice, flip+slice). One DFS walk
  collects G1 prefixes of every length up to a bound, capped per length and
  per first-move face so the pool stays spread out.
- Phase 2 (corner perm, U/D edge perm, E-slice perm) inside G1, also IDA*,
  with pair pruning tables and textbook next-bound jumping. Prefixes are
  ranked by their lower bound (prefix length + phase-2 heuristic) and tried
  most promising first, tightening the cap as better totals are found.
- **Second sample:** the inverse cube is solved too (only when the forward
  solve is 21 moves or longer) and the shorter of the two is kept. A third
  sample (whole-cube rotation) was tried and dropped: it cost ~6 s and never
  beat the forward/inverse result on the practice set.
- All budgets are node counts, never the clock, so two runs on the same set
  produce byte-identical output (the rules require it).

## Run

```
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Single file, no dependencies, no network.
