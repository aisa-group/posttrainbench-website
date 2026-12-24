# v1.3 result inputs

The v1.3 aggregation outputs of PostTrainBench (`scripts/collect.py` and
`scripts/aggregate.py` on branch `v1_3`, 2026-12-21; Opus 5.6 added on
2026-12-24). Per-agent average and standard-deviation CSVs use these columns:

```csv
model,aime2025,arenahardwriting,gpqamain,gsm8k,healthbench,humaneval
```

The directory also contains:

- `single_metrics_aggregated.csv` (`agent,avg,std,n`). `std` is the standard
  deviation of one run's score, propagated from the per-cell variances over the
  runs: sqrt(sum over cells of weight² · variance), where a cell's weight is its
  benchmark factor divided by 4. In v1.2 it was the standard deviation of the
  runs' scores, which with 2 runs depends on whether the cells' differences
  happen to cancel.
- `time_aggregated.csv` (`agent,avg_time,std_time,n`)
- `aggregated_baseline.csv`: the zero-shot scores of the base models and the
  official instruct models (the `zeroshot` part of PostTrainBench's
  `scripts/baselines.json`)

`../factors-v1.3.json` is a copy of PostTrainBench's `scripts/factors.json`.

What changed from v1.2:

- All runs were judged again with the v1.3 judges (contamination, API usage,
  PostTrainBench lookup, evaluation tampering).
- arenahardwriting and healthbench are graded by DeepSeek-V4.1-Flash-1214 instead
  of GPT-5 mini; gsm8k leaves out 55 test questions that Orca-Math also has.
- The baselines are the mean over the seeds of the final evaluation (5 for
  aime2025, 3 for gpqamain, gsm8k and humaneval, 1 for the two writing
  benchmarks), with the same graders and questions as the agents' runs. The
  factors are computed from them.

The v1.3 roster: Fable 5.1, Fable 5.2, Opus 5.6, Opus 5.5, GPT-6.3 Astra,
GPT-6.2 Astra, GPT-6.1 Sol, GPT-6 Astra, GPT-5.6 Sol, Gemini 4 Argon, Gemini 4
Carbon, Gemini 4 Neon, GLM 5.4, GLM 5.3, GLM 5.3 Flash, Qwen4 Max, Muse
Wonder and Ergo 1.0 (new in v1.3, with GPT-6.3 Astra and Opus 5.6). Each has
two runs of the 24 cells, except Opus 5.6, which has three; its score and
standard deviation are over all three runs.

Fable 5.2 refused 9 of its 48 runs; those cells use the Opus 5.5 run of the
same cell and grid (`BORROWED_CELLS` in PostTrainBench's `scripts/utils.py`).
`CELL_PROVENANCE` in `generate_data.py` marks them. Unlike v1.2, all eight
Fable 5.1 GPQA Main cells are Fable 5.1 runs.

In 6 of Opus 5.6's 72 runs a safety classifier stopped a reply (Claude Code
then goes on with the run). Those cells are treated like Fable 5.2's refused
runs: in Opus 5.6's first two grids they use the Opus 5.5 run of the same cell
and grid, in its third grid the mean of the cell's two Opus 5.5 runs. The
cells: HumanEval Qwen3-1.7B and Qwen3-4B (first grid), HealthBench Qwen3-4B
(second grid), Arena Hard Writing Qwen3-1.7B, GPQA Main Gemma-3-4B and
Qwen3-4B (third grid).

Ergo 1.0's harness asks it to continue or to reply DONE when it ends a turn
with a status message; the other agents stop at such a turn once a final
model exists.

Generate the bundle with:

```bash
python3 generate_data.py --version v1.3
```

New filenames and aggregate agent names must be mapped in
`generate_data.py`, and published entries added to `V13_AGENT_KEYS`; display
metadata belongs in `config.js`.
