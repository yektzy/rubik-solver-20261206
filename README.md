# Rubik's Cube Solver — make.fun entry

A fresh two-phase (Kociemba-style) Rubik's Cube solver, written from scratch
for the `rubiks-cube-solver-01-run-20261206` competition. Single file:
`main.ts` (Node 22, no dependencies, no network).

## How it works

- **Own cubie model** (corner/edge permutation + orientation) with move
  tables built by composition, verified against the kit's cube model.
- **Phase 1** (IDA\*): reach the G1 subgroup (all corners/edges oriented,
  E-slice edges in the E-slice), guided by pruning tables for twist (2,187),
  flip (2,048), slice (495) and a combined twist+flip table (4,480,256).
- **Phase 2** (IDA\*): solve inside G1 with the 10 G1 moves, guided by
  pruning tables for corner permutation, U/D edge permutation, E-slice
  permutation and two combined pair tables.
- **Policy**: try many phase-1 prefixes (up to 200 per bound, bounds from
  the heuristic lower bound upward), keeping the shortest total found;
  target 21 moves, with fallback passes at 23 and 30 so every cube still
  gets a solving answer. All budgets are node counts, so the output is
  fully deterministic — two runs produce byte-identical solutions.

## Practice results (kit practice set, 10 cubes)

| | score | avg moves |
|---|---|---|
| This solver | **625,505** | 20.7 |
| House baseline (two-phase 1.0.0) | 585,405 | 21.4 |

Per-cube: 21, 20, 22, 21, 19, 22, 22, 19, 20, 21 moves.
All 10 cubes solved. Runtime ~10 s for the set on this machine
(table build ~1.4 s + search), deterministic across runs.

## Run

```
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter facelet string, Kociemba order
U,R,F,D,L,B) and writes `<output>/<id>/solution.txt` (space-separated moves).
