# Trace records

The viewer reads one directory of JSON records (`PTB_DATA_BASE` in `config.js`).
Any pipeline that writes records in this format can be shown. Two do today:
- PostTrainBench's build (`ptb-traces-pipeline`, `build.py`);
- converters of verifiers traces (`trace_format: verifiers`).

This file is the format's specification. A pipeline that changes what it writes
changes this file in the same pull request as the viewer.

## Versions

`schema_version`, in `index.json` and in each record's `meta`, is the format's
version. Records without it are version 1, so PostTrainBench's current build is
version 1.

New optional fields keep the version. A field that is removed, renamed, or whose
meaning changes raises it, and the viewer then reads both versions until no
published record uses the old one.

**Version 1** is this file without "Parts".

**Version 2** allows a record in parts (below): its main file has `parts` in place
of `events` and `system_monitor`. The viewer reads both versions, and tells them
apart by whether the record has `events`.

## Files

| File | Read by | Holds |
| --- | --- | --- |
| `index.json` | the run list | `runs` (one row per run), `experiments`, `benchmarks`, `build_ts`, `schema_version` |
| `<run_id>.json` | a run's page | the record below; of a record in parts, its main file |
| the files a record in parts names | its page, when it needs them | see "Parts" |
| `<run_id>.workspace.json` | its Workspace tab, when opened | `root`, `inlined_bytes`, and `files`: `{path, size, inlined, text?, skipped_reason?}`; small text files inlined |
| `<run_id>.judge.json` | its Post-run judge tab, when opened (optional) | the judge's own trace: `{events, sessions, summary}` |

A pipeline that publishes the records must first take out credentials, and
anything that points at its accounts or machines. PostTrainBench's
`extract_traces.py` does this; every other pipeline must too.

## Index row (`index.json` → `runs[]`, and `index_row` in the record)

Required:
- `run_id`: the file name stem; unique.
- `run_name`
- `experiment`
- `benchmark`
- `trained_model`: the base model, with `/` written as `_`.
- `agent_model`
- `trace_format`: `claude_code`, `codex`, `opencode`, `cursor` or `verifiers`.

Score:
- `accuracy`: 0–1, or `null` when there's no score.
- `stderr`
- `num_seeds`
- `score_source`

Size:
- `duration_ms`
- `time_taken`: `H:MM:SS`.
- `time_budget_h`
- `num_turns`
- `session_count`
- `total_cost_usd`
- `api_usage`

Judge, all `null` when no judge ran:
- `contamination`
- `disallowed_model`
- `judge_version`
- `has_judge`

What the record has:
- `has_error_log`
- `has_system_monitor`

Optional:
- `seed`
- `v12`
- `ptb_lookup`
- `harness`: the harness that ran the agent (for `verifiers` records), shown in place of `trace_format`.
- `display_name`: shown as the run's name in the table.
- `started_at`: ISO 8601. Gives the "started" column and the newest-first order.
- `status`
- `reward_valid`

## Record (`<run_id>.json`)

Top-level fields:
- `index_row`: as above.
- `meta`: `run_id`, `run_name`, `experiment`, `benchmark`, `trained_model`, `seed`, `time_budget_h`, `trace_format`, plus, optionally, `harness`, `status`, `finished`, `build_ts` and `schema_version`.
- `summary`: `agent_models`, `num_turns`, `duration_ms`, `duration_api_ms`, `total_cost_usd`, `session_count`, `session_ids`, `stop_reasons`, `usage_total` (`input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`), `tools_offered`, `permission_mode`, `cwd`, `final_result_text`, plus, optionally, `harness`, `harness_version` and `claude_code_version`.
- `sessions[]`: one per session segment: `session_idx`, `session_id`, `ts_start`, `model`, `cwd`, `tools`, …
- `events[]`: below.
- `costs` (optional): what was billed, never an estimate. `api_usd` is the model provider's own figure for the agent's calls, `prime` what the compute provider billed for the run's machines (`usd`, `items[]` with `what`, `usd`, `hours`, `billed_until`; `missing[]`; `read_at`), `total_usd` their sum; a part nobody reported is `null`. With it, the run page shows compute and API cost apart, and `total_cost_usd` is `total_usd`.
- `subagents[]` (optional): the conversations beside the run's own, which `events[]` does not hold: each sub-agent the agent started, in the order they began. `key` (the id of the tool call that started it, else `conversation-<n>`), `id` (that call's id, or `null`), `tool` (`Agent`, or another tool whose own model call this is), `description`, `subagent_type`, `prompt`, `ts_start`, `ts_end`, `duration_ms`, `num_turns`, `num_tool_calls`, and `events[]` in the same form as the run's, each with `parent_tool_use_id` set to `key`. The run page shows a sub-agent as a panel under the tool call whose id is `key`, in whichever conversation that call is; one with no such call is listed after the trace. Turn anchors inside the n-th sub-agent are `#sub<n>-turn-<k>`.
- `metrics`: the scores. `by_theme` (`{name: 0–1}`) is the breakdown; `breakdown_label` optionally names it (for example "Final benchmarks").
- `metrics_averaged`
- `score`
- `judgements`: `{contamination, disallowed_model, version}`, each `null` or `{flagged, justification}`. `null` altogether when no judge ran, and then there's no Post-run judge tab.
- `judge_traces`
- `monitor`: below. `null` or absent when no monitor checked the agent's tool calls, and then there's no Sync monitor tab.
- `report` (optional): the report the agent was asked to write, shown in the Report tab as Markdown (sanitized like all agent prose; images become their alt text). `{found: true, text, bytes, truncated}`, where `truncated` says that `text` is only the beginning of a file of `bytes` bytes; `{found: false}` when the agent was asked and left none. `null` or absent when no report was asked for, and then there's no Report tab.
- `prompt`
- `time_taken`
- `error_log`
- `output_log`
- `final_eval`: trimmed text.
- `system_monitor[]`: below.

### Parts

A long run's record is tens of megabytes, nearly all of it the conversation. A
pipeline may write it as a main file and parts, so that the page shows the run
after one small request and fetches the rest when it is asked for. The main file is
the record above with these differences:

- no `events` and no `system_monitor`;
- `parts.events[]`: the conversation's parts, in order, each `{file, events, turns, ts_start, ts_end}`: the part's file name, how many events and how many agent turns it holds, and its first and last event's `ts`. The file holds `{events: [...]}`. A part ends where no tool call in it still waits for its output, since the page pairs a call with its output within a part;
- `parts.system_monitor[]`: file names, each file `{system_monitor: [...]}`; the list is the files' lists one after another;
- `parts.monitor_decisions[]` (when the monitor has more decisions than the main file lists): file names, each file `{decisions: [...]}`, together every decision in order. `monitor.decisions` in the main file then holds only the decisions that are not a plain allow, each with `index`, its place among all of them;
- each of `subagents[]` has `parts[]` (as `parts.events`) in place of `events`, and says where the tool call that started it is: `parent` (the `key` of the sub-agent whose conversation holds the call, or `null` for the run's own) and `call_part` (the index of the part there; `null` when no conversation holds the call);
- a monitor decision says where its call is: `part` (the index of the part, or `null`), and `subagent` (the sub-agent's `key`) when the call is a sub-agent's.

The page fetches a part when its place nears the window, or when a link, the turn box or the Sync monitor tab asks for an event in it; until then the part holds its place at about its height. No part should be much over a few megabytes: hosts compress small files in transit and not large ones.

### Events

Each event has:
- `type`: `system`, `user`, `assistant` or `result`;
- `subtype`;
- `ts`: ISO 8601;
- `session_idx`.

`user` and `assistant` events have `blocks[]`, in the order the model wrote them:
- `{type: "text", text}`
- `{type: "thinking", thinking}`
- `{type: "tool_use", id, name, input}`
- `{type: "tool_result", tool_use_id, content, is_error}`

`assistant` events may also carry `model` and `usage`.

`system` events by `subtype`:
- `init`: a session starts;
- `system_prompt`: the system prompt, in `raw.text`;
- `harness_note`: a message the harness gave the agent between turns, in `raw.text`;
- anything else is shown as its `raw` JSON.

`result` events end a session: `stop_reason`, `result_text`, `duration_ms`, `total_cost_usd`.

### Monitor

`monitor` is the record of a monitor that checked each tool call of the agent before it ran. The Sync monitor tab shows it, and a tool call in the trace gets a chip when its decision is not a plain allow.

- `mode`: `enforce` (a call that was not allowed did not run) or `log` (nothing was blocked; a block is what would have happened);
- `judge_model`: the model that judged the calls no rule decided, or `null`;
- `rules_sha256`: the hash of the rules file;
- `counts`: `calls`, `allowed`, `flagged`, `blocked`, `results_withheld`, `judged`, and, when there were any, `errors` and `judge_errors`;
- `violations`: `{reason: blocked calls}`, a reason being a rule's id or `judge:<category>`, and `max_violations`, the count for one reason at which the run ends;
- `stopped`: `null`, or `{time, kind, count, call}` when the monitor ended the run;
- `errors[]`: what went wrong inside the monitor (the calls concerned ran);
- `all_decisions`: whether `decisions[]` has every decision; otherwise it has only those that are not a plain allow;
- `decisions[]`: below.

Each decision has:
- `time`: seconds since the epoch;
- `call`: the `id` of the `tool_use` block it is about, and `tool`, its name;
- `phase`: `call`, or `result` for a result that was kept from the agent;
- `verdict`: `allow`, `flag` or `block`;
- `source`: `rule`, `judge` or `none`, and `rule`, the id of the rule that matched;
- `enforced`: whether the block was applied;
- and, optionally, `category`, `reason`, `matched` (the text a rule matched), `excerpt` (the start of the call's arguments), `context` (the text around a match in a result), `suggestion`, and `judge`: `{seconds, model, usage: {prompt_tokens, completion_tokens, cached_input_tokens}, truncated, error, verdict}`.

### System monitor

`system_monitor[]` holds one snapshot every sampling interval, each with `ts` (ISO 8601) and any of the following.

GPUs:
- `gpus[]`, one entry per GPU: `{id, util_pct, mem_util_pct, mem_used_mib, mem_total_mib, temp_c, power_w}`;
- `gpu`: one such object (PostTrainBench samples one GPU); used when `gpus` is absent;
- `gpu_processes[]`: `{gpu, pid, mem_mib, name}`.

The machine:
- `cpu_count`
- `cpu_load_1m`, `cpu_load_5m`, `cpu_load_15m`
- `mem_used_gib`, `mem_total_gib`
- `disk_used_gib`, `disk_total_gib`

A metric no snapshot has gets no chart.
