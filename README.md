# Rubik's Cube Solver — kopler-rubiks-solver-20261206

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Kopler12/kopler-rubiks-solver-20261206/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Kopler12/kopler-rubiks-solver-20261206/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the [make.fun competition rubiks-cube-solver-01-run-20261206](https://make.fun/c/rubiks-cube-solver-01-run-20261206): one program answers 10 scrambled 3×3×3 cubes as short as it can, in the half-turn metric.

## How it works

Two-phase (Kociemba) IDA\* search, written from scratch in a single `main.ts`
with no dependencies:

- **Cubie model** — corner/edge permutation and orientation, exactly the
  kit's `cube.mjs` model; coordinates are corner twist (2187), edge flip
  (2048), UD slice (495), corner permutation (40320), non-slice edge
  permutation (40320) and slice permutation (24).
- **Phase 1** searches for a short sequence into the subgroup G1 (all corners
  and edges oriented, UD-slice edges in the slice); **phase 2** solves inside
  G1, where only U/D quarter turns and R/L/F/B half turns are allowed.
- **Pruning tables** are generated at runtime by breadth-first search from
  the solved cube (pairs: twist/flip, twist/slice, flip/slice for phase 1;
  corner/slice and edge/slice for phase 2), so the repository ships no lookup
  tables and stays far under 1 MiB.
- **Deterministic by construction** — every cutoff is a node count, never the
  wall clock and never randomness, so two runs on the same set write
  byte-identical outputs. Pass A guarantees a valid answer (≤22 moves) for
  every cube first; pass B then spends the remaining node pool shortening
  answers, one target length at a time.

## Practice-set score

**658,050** on the kit practice set (house baseline two-phase 1.0.0: 585,405),
10/10 answered, all solutions valid. Solution lengths 19–21 moves.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (54-letter facelet string) and writes
`/output/<id>/solution.txt` (moves separated by spaces) for each instance.
Node 22+, no install step, no network.
