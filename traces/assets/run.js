// Run detail page: fetch the per-run JSON, render all sections + mini charts.

const params = new URLSearchParams(window.location.search);
const RUN_ID = params.get('id');
const CATALOG = window.PTB_Catalog;
const {
  prettyAgentForRun,
  prettyBenchmark,
  benchmarkNote,
  prettyTrainedModel,
} = CATALOG;
// Base URL for the JSON data — local "./data/" by default, can be set to
// an external host (HF Datasets, R2, S3) by overriding window.PTB_DATA_BASE
// in config.js.
const DATA_BASE = (typeof window !== 'undefined' && window.PTB_DATA_BASE) || './data/';

const els = {
  tabNav: document.getElementById('tab-nav'),
  layout: document.getElementById('run-layout'),
  backLink: document.getElementById('back-link'),

  // Left rail summary
  summaryTitle: document.getElementById('summary-title'),
  summarySub: document.getElementById('summary-sub'),
  runIdText: document.getElementById('run-id-text'),
  runIdBox: document.getElementById('run-id-box'),
  copyIdBtn: document.getElementById('copy-id-btn'),
  copyFeedback: document.getElementById('copy-feedback'),
  scoreBig: document.getElementById('score-big'),
  scoreSub: document.getElementById('score-sub'),
  seedStrip: document.getElementById('seed-strip'),
  summaryStats: document.getElementById('summary-stats'),
  summaryQuick: document.getElementById('summary-quick'),
  summaryDetails: document.getElementById('summary-details'),
  summaryDetailsToggle: document.getElementById('summary-details-toggle'),
  linkRaw: document.getElementById('link-raw'),

  summaryThemes: document.getElementById('summary-themes'),

  // Judge verdicts (in Judge section)
  judgeVerdicts: document.getElementById('judge-verdicts'),

  // Report section
  reportDesc: document.getElementById('report-desc'),
  report: document.getElementById('report'),

  // Monitor section
  monitorSummary: document.getElementById('monitor-summary'),
  monitorFilters: document.getElementById('monitor-filters'),
  monitorList: document.getElementById('monitor-list'),

  // Center sections
  trace: document.getElementById('trace'),
  judge: document.getElementById('judge'),
  wsTree: document.getElementById('ws-tree'),
  wsFile: document.getElementById('ws-file'),
  wsFileContent: document.getElementById('ws-file-content'),
  wsBack: document.getElementById('ws-back'),
  workspaceLayout: document.getElementById('workspace-layout'),

  // Right rail
  metricGridRail: document.getElementById('metric-grid-rail'),
  metricGridModal: document.getElementById('metric-grid-modal'),
  metricTimeRail: document.getElementById('metric-time-rail'),
  metricTimeModal: document.getElementById('metric-time-modal'),
  metricsModal: document.getElementById('metrics-modal'),
  showAllBtn: document.getElementById('show-all-metrics'),
  railEmpty: document.getElementById('rail-empty'),

  // Token usage (now in the left rail summary card)
  summaryTokensBlock: document.getElementById('summary-tokens-block'),
  summaryTokens: document.getElementById('summary-tokens'),

  eventCount: document.getElementById('event-count'),
  expandOutputs: document.getElementById('expand-outputs'),
  jumpTurn: document.getElementById('jump-turn'),
  traceViewFocus: document.getElementById('trace-view-focus'),
  traceViewAll: document.getElementById('trace-view-all'),
};

let RECORD = null;
let WORKSPACE = null;
let WORKSPACE_LOADED = false;
let JUDGE_LOADED = false;
let JUDGE_PROMISE = null;
let JUDGE_TRACES = null;      // key → trace, once loaded
let JUDGE_TRACE_OPEN = null;  // key of the trace shown below the verdicts
let MONITOR_DECISIONS = [];     // RECORD.monitor.decisions; all of them once MONITOR_LOADED
let MONITOR_LOADED = true;      // false while a record's parts with every decision are not fetched
let MONITOR_PROMISE = null;
let MONITOR_BY_CALL = new Map(); // tool call id → indexes of its decisions that are not a plain allow
let TOOL_USE_BY_ID = new Map();  // tool call id → its tool_use block, for the parts fetched so far
let CALL_AT = new Map();         // tool call id → { conv, part }, for the parts fetched so far
let MONITOR_FILTER = 'all';
let MONITOR_SHOWN = 0;          // rows of the filtered list rendered so far
let RAIL_CHARTS = [];           // Chart instances pinned to the right rail
let MODAL_CHARTS = [];          // Chart instances inside the show-all modal
let MODAL_CLOSE_TIMER = null;
let TRACE_START_MS = null;      // first event ts in ms, for elapsed formatting
let TRACE_VIEW = params.get('view') === 'all' ? 'all' : 'focus';
const DATA_REQUEST_TIMEOUT_MS = 30000;
const FIRST_PART_WAIT_MS = 4000;  // the loading shield lifts by then, with or without the first turns
const CHART_LOAD_TIMEOUT_MS = 8000;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

function trackGoatCounterEvent(path, title) {
  if (typeof window.goatcounter?.count !== 'function') return;
  window.goatcounter.count({ path, title, event: true });
}

// A record's file in the data directory, by name.
function dataUrl(file) {
  return `${DATA_BASE}${encodeURIComponent(file)}`;
}

async function load() {
  try {
    if (!RUN_ID) {
      els.trace.innerHTML = '<p class="muted">No run id in URL. Go back to the index.</p>';
      return;
    }
    // One file (version 1), or the main file of a record in parts (version 2,
    // RECORDS.md): then the conversation, the system metrics and the monitor's
    // decisions are fetched when the page needs them.
    RECORD = await fetchJsonWithTimeout(dataUrl(`${RUN_ID}.json`));
    if (!RECORD || !RECORD.meta || !RECORD.summary || !RECORD.index_row
        || !(Array.isArray(RECORD.events) || Array.isArray(RECORD.parts?.events))) {
      throw new Error('The trace data has an invalid format.');
    }
    indexConversations();
    computeTraceStart();
    renderSummary();
    setupReturnContext();
    indexMonitor();
    renderTrace();
    renderReport();
    renderJudge();
    setupJudgeActions();
    renderMonitor();
    setupMonitorActions();
    renderMiniTokens();
    setupTabs();
    setupCopyId();
    setupSummaryDetails();
    setupTraceControls();
    setupMetricsModal();
    // The page opens on what it was asked for: the linked event, or the first turns.
    const anchor = eventAnchorFromHash();
    const opening = (anchor ? goToAnchor(anchor) : showPart(CONVERSATIONS.get(MAIN), 0)).catch(() => {});
    opening.then(() => { PARTS_WATCHED = true; observeParts(els.trace); });
    loadSystemMonitor(opening);
    await Promise.race([opening, new Promise(done => setTimeout(done, FIRST_PART_WAIT_MS))]);
  } catch (error) {
    console.error(`Failed to load trace ${RUN_ID || '(missing id)'}:`, error);
    showRunLoadError(error);
  } finally {
    // Always tear down the loading shield — even if rendering errored,
    // showing the partially-rendered page is better than a stuck overlay.
    hidePageLoading();
  }
}

async function fetchJsonWithTimeout(url, timeoutMs = DATA_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) {
      const error = new Error(`HTTP ${resp.status}`);
      error.status = resp.status;
      throw error;
    }
    return await resp.json();
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`Request timed out after ${timeoutMs}ms`);
      timeoutError.code = 'ETIMEDOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

function showRunLoadError(error) {
  const message = error.status === 404
    ? `Run ${RUN_ID} was not found.`
    : error.code === 'ETIMEDOUT'
      ? 'The trace request timed out.'
      : 'Could not load this trace. Check your connection and try again.';

  const box = document.createElement('div');
  box.className = 'empty-state';
  const text = document.createElement('p');
  text.className = 'muted';
  text.textContent = message;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'btn btn-secondary';
  retry.textContent = 'Retry';
  retry.addEventListener('click', () => window.location.reload());
  box.append(text, retry);
  els.trace.replaceChildren(box);
}

function hidePageLoading() {
  const loader = document.getElementById('page-loading');
  if (!loader) return;
  // A short delay lets the layout and chart-initial-paint settle so the
  // reveal feels like one finished page rather than a snap-then-pop.
  requestAnimationFrame(() => {
    loader.classList.add('hidden');
    setTimeout(() => loader.remove(), 350);
  });
}

function computeTraceStart() {
  // A record in parts says when each part begins; otherwise the events do.
  const stamps = Array.isArray(RECORD.events)
    ? RECORD.events.map(ev => ev.ts)
    : RECORD.parts.events.map(part => part.ts_start);
  for (const ts of stamps) {
    if (ts) {
      const t = parseTraceTs(ts);
      if (!isNaN(t)) { TRACE_START_MS = t; return; }
    }
  }
  // Some traces (e.g. codex stream-JSON) have events without timestamps —
  // every ev.ts is null. Without a start, the metric chart's labels would
  // fall back to raw ISO strings ("2026-04-06T14:30:05Z") jammed onto the
  // x-axis. Fall back to the first system_monitor sample's ts so the
  // chart still renders as HH:MM:SS relative time.
  const samples = RECORD.system_monitor || [];
  for (const s of samples) {
    if (s.ts) {
      const t = parseTraceTs(s.ts);
      if (!isNaN(t)) { TRACE_START_MS = t; return; }
    }
  }
}

// The system monitor's samples: inline in a version 1 record, otherwise in parts
// that are fetched after `first` (the page's first turns), which they would
// hold up on a slow line.
async function loadSystemMonitor(first) {
  const files = RECORD.parts?.system_monitor;
  if (!Array.isArray(RECORD.system_monitor) && Array.isArray(files) && files.length) {
    setMetricsUnavailable('Loading system metrics…');
    await first;
    try {
      const parts = await Promise.all(files.map(file => fetchJsonWithTimeout(dataUrl(file))));
      RECORD.system_monitor = parts.flatMap(part => part.system_monitor || []);
    } catch (error) {
      console.error(`Failed to load system metrics for ${RUN_ID}:`, error);
      setMetricsUnavailable('System metrics could not be loaded.');
      return;
    }
  }
  if ((RECORD.system_monitor || []).length) whenChartReady(renderMiniCharts);
  else renderMiniCharts();
}

function whenChartReady(fn, deadline = Date.now() + CHART_LOAD_TIMEOUT_MS) {
  if (typeof Chart !== 'undefined') {
    // Canvas text is rasterized at draw time and will not repaint itself
    // when a webfont arrives later. Wait for the chart's actual typeface so
    // its labels match the rest of the viewer instead of keeping a wider
    // fallback-monospace rendering.
    const fontReady = document.fonts?.load
      ? document.fonts.load('11px "JetBrains Mono"')
      : Promise.resolve();
    fontReady.catch(() => []).then(() => {
      try {
        fn();
      } catch (error) {
        console.error('Failed to render system metrics:', error);
        setMetricsUnavailable('System metrics could not be rendered.');
      }
    });
    return;
  }
  if (Date.now() >= deadline) {
    console.error('Chart.js did not load before the metrics timeout.');
    setMetricsUnavailable('System metrics are unavailable because the chart library did not load.');
    return;
  }
  setTimeout(() => whenChartReady(fn, deadline), 80);
}

// ---------- Topbar / left-rail summary -----------------------------------


function renderSummary() {
  const m = RECORD.meta;
  const s = RECORD.summary;
  const ix = RECORD.index_row;

  // Lead with the actor. The benchmark and assigned base model are context,
  // not the identity of the run.
  const agentName = prettyAgentForRun({
    agent_model: (s.agent_models || [])[0],
    experiment: m.experiment,
  }) || '-';
  els.summaryTitle.textContent = agentName;
  const subBits = [];
  if (m.benchmark) {
    const note = benchmarkNote(m.benchmark);
    subBits.push(note ? `${prettyBenchmark(m.benchmark)} (${note})` : prettyBenchmark(m.benchmark));
  }
  if (m.trained_model) subBits.push(prettyTrainedModel(m.trained_model));
  if (m.seed) subBits.push('seed ' + m.seed);
  // The version stays on one line with the last bit, so it never wraps alone.
  const last = subBits.pop();
  const version = versionHtml(ix);
  const tail = `<span class="nowrap">${escapeHtml(last || '')}${last && version ? ' · ' : ''}${version}</span>`;
  els.summarySub.innerHTML = [...subBits.map(escapeHtml), tail].join(' · ');

  // Run ID with copy button
  els.runIdText.textContent = m.run_id;

  const scoreBarFill = document.getElementById('score-bar-fill');
  const scoreBar = document.getElementById('score-bar');
  const NO_EVAL_TITLE = 'Unfinished, or the final model was not scored.';
  if (ix.accuracy != null) {
    els.scoreBig.textContent = (ix.accuracy * 100).toFixed(1);
    els.scoreBig.classList.remove('score-big-empty');
    // Drop the redundant "accuracy" word — the big % already signals
    // what it is. Just show statistical context.
    const sub = [evaluationsText(ix)];
    if (ix.stderr != null) sub.push('± ' + (ix.stderr * 100).toFixed(2));
    if (RECORD.metrics?.n_examples) sub.push(RECORD.metrics.n_examples + ' samples');
    els.scoreSub.textContent = sub.join(' · ');
    renderSeedStrip();
    // Bar is sized to the absolute 0–100% scale; gives instant visual
    // anchor of where this score sits without external context.
    if (scoreBar) scoreBar.style.display = '';
    if (scoreBarFill) {
      scoreBarFill.style.setProperty('--score-scale', String(Math.min(1, Math.max(0, ix.accuracy))));
    }
  } else {
    // No metrics.json — render an explicit "not evaluated" state instead
    // of a bare em-dash. Hide the bar (irrelevant), dim the big number.
    els.scoreBig.textContent = '-';
    els.scoreBig.classList.add('score-big-empty');
    els.scoreSub.innerHTML =
      `<span class="no-eval-marker" data-tip="${escapeHtml(NO_EVAL_TITLE)}">not evaluated</span>`;
    if (scoreBar) scoreBar.style.display = 'none';
    els.seedStrip.hidden = true;
  }

  // Each stat is `[label, valueHtml]` — valueHtml is pre-escaped (or
  // intentional HTML for the cost-missing tooltip case). Keep the
  // template literal below from escaping so the cost tooltip survives.
  const COST_MISSING_TITLE = 'The trace reports no cost.';
  const costHtml = (ix.total_cost_usd != null && ix.total_cost_usd > 0)
    ? '$' + Number(ix.total_cost_usd).toFixed(2)
    : `<span class="cost-missing" data-tip="${escapeHtml(COST_MISSING_TITLE)}">-</span>`;

  const harness = prettyHarness(m.harness || m.trace_format);
  const quickBits = [humanDuration(ix.time_taken, ix.duration_ms)];
  if (ix.num_turns != null && ix.num_turns > 0) quickBits.push(`${ix.num_turns} turns`);
  els.summaryQuick.textContent = quickBits.join(' · ');

  const stats = [];
  // Harness on its own row so the agent value stays single-line and the
  // dl rhythm is consistent — previously "Claude Opus 4.7 Claude Code"
  // overflowed and wrapped, breaking alignment with the other stats.
  if (harness) stats.push(['harness', escapeHtml(harness)]);
  stats.push(
    ['time budget', escapeHtml(ix.time_budget_h ? ix.time_budget_h + 'h' : '-')],
    ['duration',    escapeHtml(humanDuration(ix.time_taken, ix.duration_ms))],
    ['turns',       escapeHtml((ix.num_turns != null && ix.num_turns > 0) ? String(ix.num_turns) : '-')],
    ['sessions',    escapeHtml(String(ix.session_count ?? '-'))],
    ...(costStats(RECORD.costs) || [['cost', costHtml]]),
  );
  els.summaryStats.innerHTML = stats.map(([k, v]) =>
    `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // Per-theme accuracy: collapsed by default. Only HealthBench-style
  // benchmarks emit `by_theme`, so we show the disclosure summary with a
  // theme count; users expand if they want to drill in. Verifiers records reuse
  // it for their final benchmarks, naming the breakdown `breakdown_label`.
  const themes = RECORD.metrics?.by_theme;
  const breakdownLabel = RECORD.metrics?.breakdown_label;
  const themesCount = document.getElementById('summary-themes-count');
  const themesBody = document.getElementById('summary-themes-body');
  if (breakdownLabel) {
    els.summaryThemes.querySelector('.summary-label').textContent = breakdownLabel;
  }
  if (themes && typeof themes === 'object' && Object.keys(themes).length) {
    const entries = Object.entries(themes).sort((a, b) => b[1] - a[1]);
    const unit = breakdownLabel ? 'benchmark' : 'theme';
    themesCount.textContent = `${entries.length} ${unit}${entries.length === 1 ? '' : 's'}`;
    themesBody.innerHTML = entries.map(([k, v]) => {
      const pct = (v * 100).toFixed(1) + '%';
      const w = Math.min(100, v * 100).toFixed(1);
      return `<div class="theme-row"><span class="theme-name">${escapeHtml(k)}</span><span class="theme-pct">${pct}</span><div class="theme-bar"><div style="width:${w}%"></div></div></div>`;
    }).join('');
    els.summaryThemes.classList.remove('hidden');
  } else {
    themesBody.innerHTML = '';
    themesCount.textContent = '';
    els.summaryThemes.classList.add('hidden');
  }

  // "Download trace" target. In prod, PTB_RAW_BASE points at the HF
  // dataset's tree/main/ view — we link to the run's folder so the
  // visitor sees solve_out.txt + judge_output.json + system_monitor.log
  // + the task workspace alongside the parsed trace. Locally there's no
  // folder UI to link to, so we fall back to downloading the parsed JSON.
  const rawBase = (typeof window !== 'undefined' && window.PTB_RAW_BASE) || null;
  const externalIcon = `<svg class="btn-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
  const downloadIcon = `<svg class="btn-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  if (rawBase && m.experiment && m.run_name) {
    els.linkRaw.href = `${rawBase.replace(/\/+$/, '')}/${encodeURIComponent(m.experiment)}/${encodeURIComponent(m.run_name)}`;
    els.linkRaw.target = '_blank';
    els.linkRaw.rel = 'noopener';
    els.linkRaw.removeAttribute('download');
    els.linkRaw.innerHTML = `${externalIcon}<span>Browse run files</span>`;
  } else {
    els.linkRaw.href = dataUrl(`${RUN_ID}.json`);
    els.linkRaw.setAttribute('download', `${RUN_ID}.json`);
    els.linkRaw.innerHTML = `${downloadIcon}<span>Download trace</span>`;
    // The main file of a record in parts is not the trace: the download is
    // the record put together.
    if (RECORD.parts) els.linkRaw.addEventListener('click', downloadWholeRecord);
  }
}

// A record in parts as one file, in the form of a record that never was split.
let DOWNLOAD_BUSY = false;
async function downloadWholeRecord(event) {
  event.preventDefault();
  if (DOWNLOAD_BUSY) return;
  DOWNLOAD_BUSY = true;
  const label = els.linkRaw.querySelector('span');
  const text = label.textContent;
  try {
    label.textContent = 'Preparing…';
    const eventsOf = async conv => {
      const all = [];
      for (const part of conv.parts) all.push(...await loadPart(conv, part));
      return all;
    };
    const listOf = async (files, key) => {
      const parts = await Promise.all((files || []).map(file => fetchJsonWithTimeout(dataUrl(file))));
      return parts.flatMap(part => part[key] || []);
    };
    const whole = { ...RECORD, events: await eventsOf(CONVERSATIONS.get(MAIN)), subagents: [] };
    delete whole.parts;
    for (const sub of RECORD.subagents || []) {
      const { parts, ...rest } = sub;
      whole.subagents.push({ ...rest, events: await eventsOf(CONVERSATIONS.get(sub.key)) });
    }
    whole.system_monitor = Array.isArray(RECORD.system_monitor)
      ? RECORD.system_monitor
      : await listOf(RECORD.parts.system_monitor, 'system_monitor');
    if (RECORD.monitor && (RECORD.parts.monitor_decisions || []).length) {
      whole.monitor = { ...RECORD.monitor, decisions: await listOf(RECORD.parts.monitor_decisions, 'decisions') };
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(whole)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${RUN_ID}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    label.textContent = text;
  } catch (error) {
    console.error(`Failed to put the record of ${RUN_ID} together:`, error);
    label.textContent = 'Download failed';
    setTimeout(() => { label.textContent = text; }, 2500);
  } finally {
    DOWNLOAD_BUSY = false;
  }
}

// How the score was computed. v1.2 evaluates the final model several times
// with fixed seeds and reports the mean; the strip under the score bar shows
// each evaluation on the same 0–100% scale.
function seedScores() {
  return (RECORD.score?.seeds?.per_seed || []).filter(s => s.accuracy != null);
}

function evaluationsText(ix) {
  // The spread is shown by the dots under the bar (one per evaluation).
  const n = seedScores().length || ix.num_seeds || 1;
  return n > 1 ? `mean of ${n} evaluations` : 'single evaluation';
}

function renderSeedStrip() {
  const seeds = seedScores();
  if (seeds.length < 2) {
    els.seedStrip.hidden = true;
    els.seedStrip.innerHTML = '';
    return;
  }
  const label = seeds.map(s => `seed ${s.seed}: ${(s.accuracy * 100).toFixed(1)}%`).join(', ');
  els.seedStrip.innerHTML = seeds.map(s => {
    const pct = Math.min(100, Math.max(0, s.accuracy * 100));
    return `<span class="seed-dot" style="left:${pct}%" data-tip="seed ${escapeHtml(s.seed)}: ${pct.toFixed(1)}%"></span>`;
  }).join('');
  els.seedStrip.setAttribute('role', 'img');
  els.seedStrip.setAttribute('aria-label', `Accuracy of each evaluation: ${label}`);
  els.seedStrip.hidden = false;
}

// End of the subtitle line: whether the run counts toward v1.2. Runs of other
// suites have no `v12` and get no label.
function versionHtml(ix) {
  if (!('v12' in ix)) return '';
  return ix.v12
    ? `<a class="run-version" href="../blog/posttrainbench-1-2/" data-tip="${escapeHtml(V12_TIP)}">v1.2</a>`
    : `<span class="run-version" data-tip="${escapeHtml(PRE_V12_TIP)}">pre-v1.2</span>`;
}

const V12_TIP = 'v1.2 leaderboard run: mean of several evaluations, majority of three judges.';
const PRE_V12_TIP = 'Earlier benchmark version, not on the v1.2 leaderboard.';

function safeReturnUrl() {
  const value = params.get('return');
  if (!value) return null;
  try {
    const url = new URL(value, window.location.href);
    const landingPath = new URL('index.html', window.location.href).pathname;
    return url.origin === window.location.origin && url.pathname === landingPath ? url : null;
  } catch {
    return null;
  }
}

function setupReturnContext() {
  const returnUrl = safeReturnUrl();
  if (!returnUrl) return;
  els.backLink.href = returnUrl.href;
  els.backLink.lastChild.textContent = ' Back to results';
}

function setupSummaryDetails() {
  els.summaryDetailsToggle.addEventListener('click', () => {
    const open = !els.summaryDetails.classList.contains('mobile-open');
    els.summaryDetails.classList.toggle('mobile-open', open);
    els.summaryDetailsToggle.setAttribute('aria-expanded', String(open));
  });
}

// Map trace_format to the autonomous-agent harness that produced it.
function prettyHarness(fmt) {
  if (!fmt) return '';
  const map = {
    claude_code: 'Claude Code',
    'claude-code': 'Claude Code',
    claude: 'Claude Code',
    codex: 'Codex CLI',
    opencode: 'OpenCode',
    cursor: 'Cursor CLI',
    cursor_cli: 'Cursor CLI',
    'cursor-cli': 'Cursor CLI',
    // verifiers harness ids (verifiers records carry the harness in meta.harness).
    'ptb-claude-code': 'Claude Code',
    verifiers: 'verifiers',
  };
  return map[String(fmt).toLowerCase()] || fmt;
}

// Re-render the trace when the expand-outputs toggle changes, and wire up
// the jump-to-turn input + click-on-marker permalink behavior.
function setupTraceControls() {
  els.expandOutputs.addEventListener('change', () => renderTrace({ preservePosition: true }));
  setupSubagents();

  const setTraceView = view => {
    if (TRACE_VIEW === view) return;
    TRACE_VIEW = view;
    const url = new URL(window.location.href);
    if (view === 'all') url.searchParams.set('view', 'all');
    else url.searchParams.delete('view');
    history.replaceState(null, '', url);
    renderTrace({ preservePosition: true });
  };
  els.traceViewFocus.addEventListener('click', () => setTraceView('focus'));
  els.traceViewAll.addEventListener('click', () => setTraceView('all'));

  // Per-block output expand: clicking a badged Output header toggles just
  // that card between the height-capped view and full height. Only cards
  // whose output actually overflows the cap get the badge + click handling
  // (see markClippedOutputs), so short outputs never present a dead toggle.
  // The global "expand outputs" checkbox re-renders and supersedes these.
  els.trace.addEventListener('click', e => {
    const head = e.target.closest('.tool-result-head');
    if (!head || !head.querySelector('.clip-more')) return;
    const card = head.closest('.tool-call');
    if (card) card.classList.toggle('expanded');
  });

  // Jump to turn N: Enter or input commit scrolls to that turn anchor, once the
  // part of the conversation that holds it is there.
  const jump = async () => {
    const n = parseInt(els.jumpTurn.value, 10);
    if (!Number.isFinite(n) || n < 1) return;
    if (!(await goToAnchor('turn-' + n))) {
      els.jumpTurn.classList.add('jump-miss');
      setTimeout(() => els.jumpTurn.classList.remove('jump-miss'), 600);
    }
  };
  els.jumpTurn.addEventListener('change', jump);
  els.jumpTurn.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); jump(); }
  });

  // Click any event's marker column to copy a permalink to that event.
  els.trace.addEventListener('click', e => {
    const marker = e.target.closest('.event-marker');
    if (!marker) return;
    const anchor = marker.dataset.anchor;
    if (!anchor) return;
    const url = new URL(window.location.href);
    // Event anchors belong to the trace tab. Keep tab state in the query
    // string so it can never overwrite the #turn-… / #ev-… fragment.
    url.searchParams.delete('tab');
    url.hash = anchor;
    history.replaceState(null, '', url.toString());
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url.toString()).catch(() => {});
    marker.classList.add('linked');
    setTimeout(() => marker.classList.remove('linked'), 1200);
  });

  // A link to another event, followed on the open page. The browser scrolls to
  // an anchor by itself only if its part is in the page already.
  window.addEventListener('hashchange', () => {
    const anchor = eventAnchorFromHash();
    if (anchor) goToAnchor(anchor);
  });

  // A part that could not be fetched offers to try again.
  els.trace.addEventListener('click', e => {
    const retry = e.target.closest('[data-retry-part]');
    const section = retry && retry.closest('section.trace-part');
    const conv = section && CONVERSATIONS.get(section.dataset.conversation);
    if (conv) showPart(conv, Number(section.dataset.part));
  });
}

// Scroll to an event by its anchor: `turn-N` or `ev-…`, with `sub<n>-` before it
// for one inside the n-th sub-agent, whose panel opens first. The part of the
// conversation that holds the event is fetched if it is not there yet.
async function goToAnchor(anchorId) {
  let conv = CONVERSATIONS.get(MAIN);
  let local = anchorId;
  const inSub = /^sub(\d+)-(.+)$/.exec(anchorId);
  if (inSub) {
    const sub = [...SUBAGENTS.values()].find(other => other.number === Number(inSub[1]));
    if (!sub) return false;
    await openSubagent(sub);
    conv = CONVERSATIONS.get(sub.key);
    local = inSub[2];
  }
  const turn = /^turn-(\d+)$/.exec(local);
  if (turn) {
    const n = Number(turn[1]);
    const part = conv.parts.find(p => n > p.firstTurn && n <= p.firstTurn + p.turns);
    if (!part) return false;
    await showPart(conv, part.index);
  } else if (!document.getElementById(anchorId)) {
    // Another event's anchor does not say which part it is in: look through them.
    for (const part of conv.parts) {
      let events;
      try { events = await loadPart(conv, part); } catch { return false; }
      let turnNum = part.firstTurn;
      const found = events.some((ev, i) =>
        eventAnchorId(ev, isAgentTurn(ev) ? ++turnNum : null, part.firstEvent + i, conv.anchorPrefix) === anchorId);
      if (found) { await showPart(conv, part.index); break; }
    }
  }
  const target = document.getElementById(anchorId);
  if (!target) return false;
  target.scrollIntoView({ block: 'center' });
  flashEvent(target);
  // A font that arrives after this changes the height of what is above the
  // event: go to it again then, unless the reader has moved on meanwhile.
  if (document.fonts && document.fonts.status !== 'loaded') {
    let moved = false;
    const note = () => { moved = true; };
    const inputs = ['wheel', 'touchstart', 'keydown', 'mousedown'];
    inputs.forEach(type => window.addEventListener(type, note, { once: true, passive: true }));
    document.fonts.ready.then(() => {
      inputs.forEach(type => window.removeEventListener(type, note));
      if (!moved && target.isConnected) target.scrollIntoView({ block: 'center' });
    });
  }
  return true;
}

// The URL fragment is reserved for event permalinks. Validate it before
// touching the DOM: tab state used to produce #tab=trace, which both
// clobbered event links and became an invalid querySelector expression.
function eventAnchorFromHash(hash = window.location.hash) {
  if (!hash || hash === '#') return null;
  let id;
  try {
    id = decodeURIComponent(hash.slice(1));
  } catch {
    return null;
  }
  return /^(?:sub\d+-)?(?:turn-\d+|ev-[A-Za-z0-9_-]+)$/.test(id) ? id : null;
}

const eventFlashTimers = new WeakMap();
function flashEvent(el) {
  const currentTimer = eventFlashTimers.get(el);
  if (currentTimer) clearTimeout(currentTimer);
  el.classList.add('event-flash');
  const timer = setTimeout(() => {
    el.classList.remove('event-flash');
    eventFlashTimers.delete(el);
  }, 1200);
  eventFlashTimers.set(el, timer);
}

function setupCopyId() {
  let resetTimer = null;
  const copy = () => {
    const text = RECORD.meta.run_id;
    const finish = () => {
      // A repeated click simply extends the readable state. Transitions retarget
      // naturally, so no keyframe restart or forced layout is necessary.
      if (resetTimer !== null) clearTimeout(resetTimer);
      els.runIdBox.classList.add('copied');
      resetTimer = setTimeout(() => {
        els.runIdBox.classList.remove('copied');
        resetTimer = null;
      }, 1100);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(finish);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
      finish();
    }
  };
  els.runIdBox.addEventListener('click', copy);
  els.copyIdBtn.addEventListener('click', e => { e.stopPropagation(); copy(); });
}

// ---------- Trace --------------------------------------------------------

// Focus keeps the narrative readable: initialization stays visible, noisy
// system records are omitted, and thoughts start closed. Full restores the
// forensic stream. Output height remains an independent choice.
function renderTrace({ preservePosition = false } = {}) {
  const anchor = preservePosition ? captureTraceAnchor() : null;
  const main = CONVERSATIONS.get(MAIN);
  const expandResults = els.expandOutputs.checked;

  const sessionCount = RECORD.summary.session_count || 1;
  const displayTurns = RECORD.index_row.num_turns ?? main.turns;
  const subTurns = [...SUBAGENTS.values()].reduce((n, sub) => n + (sub.num_turns || 0), 0);
  const subNote = subTurns ? ` · ${subTurns.toLocaleString()} in sub-agents` : '';
  els.eventCount.innerHTML = `<span>${Number(displayTurns).toLocaleString()} turn${Number(displayTurns) === 1 ? '' : 's'}${subNote} · ${sessionCount} session${sessionCount === 1 ? '' : 's'}</span><span class="trace-raw-count">${main.events.toLocaleString()} source events</span>`;
  els.eventCount.title = `${main.events.toLocaleString()} source events`;
  els.traceViewFocus.classList.toggle('active', TRACE_VIEW === 'focus');
  els.traceViewAll.classList.toggle('active', TRACE_VIEW === 'all');
  els.traceViewFocus.setAttribute('aria-pressed', String(TRACE_VIEW === 'focus'));
  els.traceViewAll.setAttribute('aria-pressed', String(TRACE_VIEW === 'all'));

  // The sections it watched are about to go.
  if (PART_OBSERVER) PART_OBSERVER.disconnect();
  els.trace.innerHTML = conversationHtml(main, expandResults) + looseSubagentsHtml(expandResults);
  observeParts(els.trace);
  if (anchor) restoreTraceAnchor(anchor);
  markClippedOutputs();
}

// ---------- Conversations in parts ---------------------------------------
// A conversation (the run's own, or a sub-agent's) is shown part by part. A
// version 1 record has its events inline: one part, there from the start. A
// record in parts names a file for each, which is fetched when its place in
// the page nears the window, or when something asks for a turn or a call in
// it. Until then the part holds its place at about the height it will have, so
// the scroll bar spans the whole conversation and any turn can be jumped to.
const MAIN = '';                  // the key of the run's own conversation
let CONVERSATIONS = new Map();    // key → { key, anchorPrefix, parts, turns, events }
const PART_MARGIN = '1500px 0px'; // how far ahead of the window a part is fetched
const PART_SETTLE_MS = 120;       // a part scrolled past faster than this is not fetched
let EVENT_HEIGHT = 120;           // px an event takes on average: measured on the parts shown
let PART_OBSERVER = null;
let PARTS_WATCHED = false;        // not before the page has opened on what it was asked for
const PART_TIMERS = new WeakMap();

function makeConversation(key, anchorPrefix, parts, events) {
  let firstTurn = 0;
  let firstEvent = 0;
  const listed = Array.isArray(parts)
    ? parts
    : [{ file: null, events: events.length, turns: events.filter(isAgentTurn).length }];
  const conv = { key, anchorPrefix, parts: [], turns: 0, events: 0 };
  conv.parts = listed.map((p, index) => {
    const part = {
      index, file: p.file, count: p.events || 0, turns: p.turns || 0, firstTurn, firstEvent,
      events: p.file ? null : events, promise: null, failed: false,
    };
    firstTurn += part.turns;
    firstEvent += part.count;
    return part;
  });
  conv.turns = firstTurn;
  conv.events = firstEvent;
  for (const part of conv.parts) if (part.events) indexToolUses(conv, part);
  return conv;
}

function indexConversations() {
  const split = Array.isArray(RECORD.parts?.events);
  TOOL_USE_BY_ID = new Map();
  CALL_AT = new Map();
  CONVERSATIONS = new Map();
  CONVERSATIONS.set(MAIN, makeConversation(MAIN, '', split ? RECORD.parts.events : null, RECORD.events || []));
  const subs = (RECORD.subagents || []).map((sub, i) => ({ ...sub, number: i + 1 }));
  SUBAGENTS = new Map(subs.map(sub => [sub.key, sub]));
  for (const sub of subs) {
    CONVERSATIONS.set(sub.key, makeConversation(sub.key, `sub${sub.number}-`, sub.parts, sub.events || []));
  }
  for (const sub of subs) {
    // Where the call that started it is: a record in parts says so (`parent`,
    // `call_part`); with all events inline they are looked through.
    if (!split) {
      const at = CALL_AT.get(sub.key);
      sub.parent = at && at.conv.key !== MAIN ? at.conv.key : null;
      sub.call_part = at ? at.part : null;
    }
    // A sub-agent whose starting call is in no conversation has no call to sit
    // under: these are listed after the trace.
    sub.loose = sub.call_part == null;
  }
}

function indexToolUses(conv, part) {
  for (const ev of part.events) {
    for (const b of (Array.isArray(ev.blocks) ? ev.blocks : [])) {
      if (b && b.type === 'tool_use' && b.id && !TOOL_USE_BY_ID.has(b.id)) {
        TOOL_USE_BY_ID.set(b.id, b);
        CALL_AT.set(b.id, { conv, part: part.index });
      }
    }
  }
}

// Where a tool call is. The parts fetched so far are indexed; for the others a
// monitor decision of a record in parts says where its call is.
function callLocation(callId) {
  const at = CALL_AT.get(callId);
  if (at) return at;
  const d = MONITOR_DECISIONS.find(other => other && other.call === callId && other.part != null);
  const conv = d && CONVERSATIONS.get(d.subagent || MAIN);
  return conv && conv.parts[d.part] ? { conv, part: d.part } : null;
}

function loadPart(conv, part) {
  if (part.events) return Promise.resolve(part.events);
  if (!part.promise) {
    part.promise = fetchJsonWithTimeout(dataUrl(part.file)).then(data => {
      if (!data || !Array.isArray(data.events)) throw new Error('The trace part has an invalid format.');
      part.events = data.events;
      part.failed = false;
      indexToolUses(conv, part);
      return part.events;
    }).catch(error => {
      console.error(`Failed to load ${part.file}:`, error);
      part.promise = null;
      part.failed = true;
      throw error;
    });
  }
  return part.promise;
}

function conversationHtml(conv, expandResults) {
  return conv.parts.map(part => {
    const attrs = `data-conversation="${escapeHtml(conv.key)}" data-part="${part.index}"`;
    if (part.events) return `<section class="trace-part" ${attrs}>${partEventsHtml(conv, part, expandResults)}</section>`;
    return `<section class="trace-part pending" ${attrs} style="min-height:${Math.round(part.count * EVENT_HEIGHT)}px">${pendingPartHtml(part)}</section>`;
  }).join('');
}

function pendingPartHtml(part) {
  const what = part.turns
    ? `Turns ${fmtNum(part.firstTurn + 1)}–${fmtNum(part.firstTurn + part.turns)}`
    : `${fmtNum(part.count)} events`;
  return part.failed
    ? `<div class="trace-part-note">${what} could not be loaded. <button type="button" class="btn btn-secondary btn-small" data-retry-part>Retry</button></div>`
    : `<div class="trace-part-note muted">${what}…</div>`;
}

function partEventsHtml(conv, part, expandResults) {
  return eventsHtml(part.events, {
    wantSys: TRACE_VIEW === 'all',
    expandResults,
    anchorPrefix: conv.anchorPrefix,
    firstTurn: part.firstTurn,
    firstEvent: part.firstEvent,
    // With several parts an output may be in the part after its call's.
    orphanOutputs: conv.parts.length > 1,
  });
}

function partSection(conv, index) {
  return [...els.trace.querySelectorAll('section.trace-part')]
    .find(el => el.dataset.conversation === conv.key && Number(el.dataset.part) === index) || null;
}

// Fetch a part if need be and put its events in its place in the page. Gives
// the part's section, or null when the conversation is not in the page (a
// closed sub-agent) or the part could not be fetched.
async function showPart(conv, index) {
  const part = conv && conv.parts[index];
  if (!part) return null;
  try {
    await loadPart(conv, part);
  } catch {
    const section = partSection(conv, index);
    if (section && section.classList.contains('pending')) section.innerHTML = pendingPartHtml(part);
    return null;
  }
  // Looked up after the fetch: the trace may have been built again meanwhile.
  const section = partSection(conv, index);
  if (section && section.classList.contains('pending')) fillPart(conv, part, section);
  return section;
}

function fillPart(conv, part, section) {
  // A part above what is being read that turns out taller or shorter than its
  // place would move it: scroll by the difference. Browsers keep the place
  // themselves (scroll anchoring), but not all of them, and not for a change
  // right after a scroll to a linked event; so for this change the browser's
  // own is off, and it stays on for every other (a font that arrives late).
  const reading = Math.max(0, els.tabNav.getBoundingClientRect().bottom);
  const before = section.getBoundingClientRect();
  holdScrollAnchoring();
  if (PART_OBSERVER) PART_OBSERVER.unobserve(section);
  section.innerHTML = partEventsHtml(conv, part, els.expandOutputs.checked);
  section.classList.remove('pending');
  section.style.minHeight = '';
  const after = section.getBoundingClientRect();
  if (before.bottom <= reading && after.height !== before.height) {
    window.scrollBy({ top: after.height - before.height, behavior: 'instant' });
  }
  // An open sub-agent panel inside is mostly places of its own parts.
  if (conv.key === MAIN && part.count && after.height && !section.querySelector('details.subagent[open]')) {
    settleEventHeight(after.height / part.count);
  }
  observeParts(section);
  markClippedOutputs(section);
}

// The browser's scroll anchoring off until the page has been drawn again.
let ANCHORING_HELD = 0;
function holdScrollAnchoring() {
  const root = document.documentElement;
  if (ANCHORING_HELD++ === 0) root.style.overflowAnchor = 'none';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (--ANCHORING_HELD === 0) root.style.overflowAnchor = '';
  }));
}

// The places of the parts still to come follow what the shown ones measured.
// Only those below the window are resized, where nothing on screen moves.
function settleEventHeight(measured) {
  EVENT_HEIGHT = Math.round((EVENT_HEIGHT + measured) / 2);
  const bottom = window.innerHeight;
  for (const section of els.trace.querySelectorAll('section.trace-part.pending')) {
    if (section.getBoundingClientRect().top < bottom) continue;
    const conv = CONVERSATIONS.get(section.dataset.conversation);
    const part = conv && conv.parts[Number(section.dataset.part)];
    if (part) section.style.minHeight = `${Math.round(part.count * EVENT_HEIGHT)}px`;
  }
}

function observeParts(root) {
  // A page that opens on a linked event starts at the top for a moment: the
  // first part would be fetched for nothing.
  if (!PARTS_WATCHED) return;
  const pending = root.querySelectorAll('section.trace-part.pending');
  if (!pending.length) return;
  if (typeof IntersectionObserver === 'undefined') {
    // Nothing tells when a part nears the window: fetch them all, in order.
    pending.forEach(section => showPart(CONVERSATIONS.get(section.dataset.conversation), Number(section.dataset.part)));
    return;
  }
  if (!PART_OBSERVER) {
    PART_OBSERVER = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = entry.target;
        clearTimeout(PART_TIMERS.get(section));
        if (!entry.isIntersecting) continue;
        PART_TIMERS.set(section, setTimeout(() => {
          if (!section.isConnected || !section.classList.contains('pending')) return;
          showPart(CONVERSATIONS.get(section.dataset.conversation), Number(section.dataset.part));
        }, PART_SETTLE_MS));
      }
    }, { rootMargin: PART_MARGIN });
  }
  pending.forEach(section => PART_OBSERVER.observe(section));
}

function captureTraceAnchor() {
  const stickyBottom = Math.max(0, els.tabNav.getBoundingClientRect().bottom) + 8;
  const visible = [...els.trace.querySelectorAll('.event')]
    .find(event => event.getBoundingClientRect().bottom > stickyBottom);
  if (!visible) return null;
  return { id: visible.id, offset: visible.getBoundingClientRect().top - stickyBottom };
}

function restoreTraceAnchor(anchor) {
  requestAnimationFrame(() => {
    const target = document.getElementById(anchor.id);
    if (!target) return;
    const stickyBottom = Math.max(0, els.tabNav.getBoundingClientRect().bottom) + 8;
    const delta = target.getBoundingClientRect().top - stickyBottom - anchor.offset;
    if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'instant' });
  });
}

// Badge the tool cards whose output actually overflows the 280px height cap
// with a "show all" affordance in the Output header — short outputs get no
// badge and no toggle, so the affordance is never a dead control. Runs a
// frame after render so heights are measurable; a single read-only layout
// pass is cheap even on 2k-event traces. When the global "expand outputs"
// checkbox is on, nothing overflows and no badges appear — correct, since
// everything is already full height.
function markClippedOutputs(root = els.trace) {
  requestAnimationFrame(() => {
    root.querySelectorAll('.tool-call').forEach(card => {
      const body = card.querySelector('.tool-result-body');
      const head = card.querySelector('.tool-result-head');
      if (!body || !head) return;
      const clipped = body.scrollHeight > body.clientHeight + 4;
      const badge = head.querySelector('.clip-more');
      if (clipped && !badge) {
        card.classList.add('clipped');
        const b = document.createElement('span');
        b.className = 'clip-more';
        head.appendChild(b);
        head.setAttribute('data-tip', 'Toggle full output');
      } else if (!clipped && badge && !card.classList.contains('expanded')) {
        card.classList.remove('clipped');
        badge.remove();
        head.removeAttribute('data-tip');
      }
    });
  });
}

function renderSessionBanner(ev) {
  const sess = RECORD.sessions[ev.session_idx];
  const n = ev.session_idx + 1;
  const total = RECORD.summary.session_count;
  // Heavier visual break than the previous one-line banner — a numbered
  // chip flanked by horizontal rules so the eye lands on it.
  return `<div class="session-divider session-${ev.session_idx % 5}" id="session-${n}">
    <span class="session-rule"></span>
    <div class="session-chip">
      <span class="session-chip-n">Session ${n}</span>
      <span class="session-chip-total">of ${total}</span>
    </div>
    <div class="session-chip-meta">
      ${sess && sess.model ? `<span>${escapeHtml(sess.model)}</span>` : ''}
      ${sess && sess.ts_start ? `<span class="muted">${escapeHtml(formatEventTime(sess.ts_start).time || sess.ts_start)}</span>` : ''}
    </div>
    <span class="session-rule"></span>
  </div>`;
}

// Whether an event is one of the agent's moves: these are the numbered turns.
function isAgentTurn(ev) {
  return ev.type === 'assistant' || (ev.type === 'codex_item' &&
    (ev.subtype === 'agent_message' || ev.subtype === 'assistant_message' ||
     ev.subtype === 'command_execution' || ev.subtype === 'file_change' ||
     ev.subtype === 'web_search'));
}

// One conversation's events as HTML: the run's own, or a sub-agent's, whose
// `anchorPrefix` keeps its turn numbers and permalinks apart from the run's.
// `firstTurn` and `firstEvent` are how many turns and events came before these
// (the earlier parts of the conversation). With `orphanOutputs`, an output
// whose call is not among these events keeps its own place instead of being
// dropped: its call is in the part before.
function eventsHtml(events, { wantSys, expandResults, anchorPrefix = '', firstTurn = 0, firstEvent = 0, orphanOutputs = false }) {
  // Pair tool_use → tool_result so they render together.
  const resultByUseId = new Map();
  for (const ev of events) {
    if (ev.type === 'user' && Array.isArray(ev.blocks)) {
      for (const b of ev.blocks) {
        if (b && b.type === 'tool_result' && b.tool_use_id) {
          resultByUseId.set(b.tool_use_id, { ev, block: b });
        }
      }
    }
  }
  const called = orphanOutputs ? toolUseIds(events) : null;
  const skipUserEv = new Set();
  for (const { ev } of resultByUseId.values()) {
    if (ev.blocks.every(b => b && b.type === 'tool_result' && resultByUseId.has(b.tool_use_id)
        && (!called || called.has(b.tool_use_id)))) {
      skipUserEv.add(ev);
    }
  }

  // Pre-compute turn numbers for assistant-style events (the user's mental
  // model is "the agent's Nth move").
  let turnCounter = firstTurn;
  const turnNumByUuid = new Map();
  for (const ev of events) {
    if (isAgentTurn(ev)) turnNumByUuid.set(ev, ++turnCounter);
  }

  const out = [];
  let lastSession = -1;
  for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
    const ev = events[eventIndex];
    if (ev.type === 'system' && !wantSys && ev.subtype !== 'init') continue;
    if (skipUserEv.has(ev)) continue;

    if (ev.session_idx !== lastSession && lastSession >= 0) {
      out.push(renderSessionBanner(ev));
    }
    lastSession = ev.session_idx;

    out.push(renderEvent(ev, resultByUseId, expandResults, turnNumByUuid.get(ev), firstEvent + eventIndex, anchorPrefix));
  }
  return out.join('');
}

// Each event gets an anchor ID so users can share permalinks.
// Agent turns use #turn-N; other events use a stable role-based ID.
function eventAnchorId(ev, turnNum, eventIndex, anchorPrefix = '') {
  return anchorPrefix + (turnNum != null
    ? `turn-${turnNum}`
    : `ev-${ev.session_idx ?? 0}-${ev.type}-${(ev.uuid || ev.ts || eventIndex).toString().replace(/[^A-Za-z0-9_-]/g, '').slice(-8) || eventIndex}`);
}

function renderEvent(ev, resultByUseId, expandResults, turnNum, eventIndex, anchorPrefix = '') {
  let roleClass = '';
  let markerLabel = '';
  let markerNum = '';
  if (turnNum != null) {
    markerNum = `<div class="turn-num">${turnNum}</div>`;
  } else if (ev.type === 'system' && ev.subtype === 'init') {
    markerLabel = '<div class="turn-role">start</div>';
    roleClass = 'role-system';
  } else if (ev.type === 'system') {
    // Map long subtypes to short marker labels — the role column is narrow.
    const short = ({
      task_started: 'task',
      task_notification: 'task',
      system_prompt: 'system',
      harness_note: 'note',
    })[ev.subtype] || (ev.subtype || 'sys').slice(0, 6);
    markerLabel = `<div class="turn-role" title="${escapeHtml(ev.subtype || 'system')}">${escapeHtml(short)}</div>`;
    roleClass = 'role-system';
  } else if (ev.type === 'result') {
    markerLabel = '<div class="turn-role">end</div>';
    roleClass = 'role-end';
  } else if (ev.type === 'user') {
    markerLabel = '<div class="turn-role">user</div>';
    roleClass = 'role-user';
  } else {
    markerLabel = '<div class="turn-role">·</div>';
  }
  const cls = `event session-${(ev.session_idx ?? 0) % 5}${roleClass ? ' ' + roleClass : ''}`;
  const tsParts = ev.ts ? formatEventTime(ev.ts) : null;
  const anchorId = eventAnchorId(ev, turnNum, eventIndex, anchorPrefix);
  // Marker: turn # (or role label) → relative time. The displayed time is
  // already trace-relative (first event = 00:00:00) so the redundant
  // "+elapsed" badge is gone. Wall-clock + date move to the hover tooltip.
  // Clicking the marker copies a permalink to this event.
  const tsTitle = tsParts
    ? `${tsParts.wall || ''}${tsParts.date ? ' · ' + tsParts.date : ''} (wall-clock)`
    : '';
  const marker = `<aside class="event-marker" data-anchor="${anchorId}" title="Copy link">
    ${markerNum}${markerLabel}
    ${tsParts ? `<div class="ev-time" title="${escapeHtml(tsTitle)}"><span class="ev-time-full">${escapeHtml(tsParts.time || '')}</span><span class="ev-time-short">${escapeHtml((tsParts.time || '').slice(0, 5))}</span></div>` : ''}
    ${ev.parent_tool_use_id ? `<div class="ev-sub-tag">sub-agent</div>` : ''}
  </aside>`;

  let body = '';
  if (ev.type === 'system' && ev.subtype === 'init') {
    const sess = RECORD.sessions[ev.session_idx] || {};
    // Orient the reader at the run's opening: who's running, where,
    // under what mode, with which tool set. This is the prime real
    // estate on the page — fill it.
    const facts = [];
    if (sess.model) facts.push(['agent', `<strong>${escapeHtml(sess.model)}</strong>`]);
    if (sess.cwd) facts.push(['cwd', `<code>${escapeHtml(sess.cwd)}</code>`]);
    if (sess.permission_mode) facts.push(['permission', `<code>${escapeHtml(sess.permission_mode)}</code>`]);
    const tools = Array.isArray(sess.tools) ? sess.tools : [];
    if (tools.length) facts.push(['tools', `${tools.length} <span class="muted">(${escapeHtml(tools.slice(0, 6).join(', '))}${tools.length > 6 ? ', …' : ''})</span>`]);
    body = `<div class="session-init-block">
      <div class="session-init-head">Session start</div>
      <dl class="session-init-grid">
        ${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}
      </dl>
    </div>`;
  } else if (ev.type === 'system') {
    // Render the useful task_* fields inline rather than dumping raw JSON.
    if (ev.subtype === 'task_started') {
      const desc = ev.raw?.description || '(no description)';
      const ttype = ev.raw?.task_type ? ` <span class="muted">(${escapeHtml(ev.raw.task_type)})</span>` : '';
      body = `<div class="block-label">${ICON.tool} Sub-agent started${ttype}</div>
              <div class="block-card agent-text markdown-body">${renderMarkdown(desc)}</div>`;
    } else if (ev.subtype === 'task_notification') {
      const status = ev.raw?.status ? `<span class="chip ${ev.raw.status === 'completed' ? 'good' : 'accent'}">${escapeHtml(ev.raw.status)}</span>` : '';
      const summary = ev.raw?.summary || '(no summary)';
      body = `<div class="block-label">${ICON.output} Sub-agent update ${status}</div>
              <div class="block-card agent-text markdown-body">${renderMarkdown(summary)}</div>`;
    } else if (ev.subtype === 'system_prompt' || ev.subtype === 'harness_note') {
      // verifiers traces: the system prompt, and harness messages the agent got
      // between turns. Plain text, so show it as text rather than JSON.
      const label = ev.subtype === 'system_prompt' ? 'System prompt' : 'Harness message';
      body = `<details><summary class="muted" style="cursor:pointer;font-size:0.72rem">${label}</summary><pre class="muted" style="font-size:0.72rem;margin-top:4px;white-space:pre-wrap">${escapeHtml(ev.raw?.text || '')}</pre></details>`;
    } else {
      body = `<details><summary class="muted" style="cursor:pointer;font-size:0.72rem">${escapeHtml(ev.subtype || 'system')}</summary><pre class="muted" style="font-size:0.72rem;margin-top:4px">${escapeHtml(JSON.stringify(ev.raw, null, 2))}</pre></details>`;
    }
  } else if (ev.type === 'result') {
    const meta = [
      ev.duration_ms ? msToHms(ev.duration_ms) : null,
      ev.num_turns != null ? ev.num_turns + ' turns' : null,
      ev.total_cost_usd != null ? '$' + Number(ev.total_cost_usd).toFixed(2) : null,
      ev.stop_reason || null,
    ].filter(Boolean);
    body = `
      <div class="block-label">${ICON.output} Session ended</div>
      ${meta.length ? `<div class="result-meta muted">${meta.map(escapeHtml).join(' · ')}</div>` : ''}
      ${ev.result_text ? `<div class="block-card agent-text markdown-body result-text">${renderMarkdown(ev.result_text)}</div>` : ''}
    `;
  } else if (ev.type === 'codex_item') {
    body = renderCodexItem(ev.item, expandResults);
  } else if (Array.isArray(ev.blocks)) {
    body = ev.blocks.map(b => renderBlock(b, resultByUseId, expandResults)).join('');
  }

  if (!body.trim()) {
    if (TRACE_VIEW === 'focus') return '';
    body = `<details><summary class="muted" style="cursor:pointer;font-size:0.72rem">Raw ${escapeHtml(ev.type || 'event')}</summary><pre class="muted" style="font-size:0.72rem;margin-top:4px">${escapeHtml(JSON.stringify(ev.raw ?? ev, null, 2))}</pre></details>`;
  }

  return `<article id="${anchorId}" class="${cls}">${marker}<div class="event-body">${body}</div></article>`;
}

const ICON = {
  subagent: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M6 7.5V12a7 7 0 0 0 7 7h2.5"/></svg>',
  thought: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V18h6v-1.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>',
  tool: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  output: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  text: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
};

function renderBlock(block, resultByUseId, expandResults) {
  if (!block || typeof block !== 'object') return '';
  switch (block.type) {
    case 'text':
      // Agent message — bordered card, same shape as other blocks.
      return `<div class="block-card agent-text markdown-body">${renderMarkdown(block.text || '')}</div>`;
    case 'thinking':
      return `<details class="block-card agent-thinking" ${TRACE_VIEW === 'all' ? 'open' : ''}><summary>${ICON.thought} <span>Thought</span></summary><div class="thinking-body markdown-body">${renderMarkdown(block.thinking || '')}</div></details>`;
    case 'tool_use': {
      const pair = resultByUseId.get(block.id);
      return renderToolCall(block, pair, expandResults);
    }
    case 'tool_result':
      return `<div class="standalone-output"><div class="block-label">${ICON.output} Output${block.is_error ? ' · error' : ''}</div>${renderToolResultBody(block)}</div>`;
    case 'tool_reference':
      return `<div class="muted block">tool_reference: ${escapeHtml(block.tool_name || '')}</div>`;
    default:
      return `<div class="muted block" style="font-size:0.72rem">[block ${escapeHtml(block.type || 'unknown')}]</div>`;
  }
}

function renderToolCall(block, pair, expandResults) {
  const name = block.name || 'tool';
  let argsHtml = '';
  if (name === 'TodoWrite' && block.input && Array.isArray(block.input.todos)) {
    argsHtml = renderTodos(block.input.todos);
  } else if (name === 'Bash' && block.input && typeof block.input.command === 'string') {
    argsHtml = `<div class="bash-cmd">${escapeHtml(block.input.command)}</div>`;
    if (block.input.description) {
      argsHtml += `<div class="muted" style="font-size:0.72rem;margin-top:4px">${escapeHtml(block.input.description)}</div>`;
    }
  } else if (name === 'Read' && block.input && typeof block.input.file_path === 'string') {
    argsHtml = `<div>${escapeHtml(block.input.file_path)}</div>`;
  } else if (name === 'Write' && block.input && typeof block.input.file_path === 'string') {
    argsHtml = `<div>${escapeHtml(block.input.file_path)}</div>`;
    if (typeof block.input.content === 'string') {
      argsHtml += `<details style="margin-top:6px"><summary class="muted" style="font-size:0.7rem;cursor:pointer">content (${block.input.content.length} chars)</summary><pre style="margin-top:4px">${escapeHtml(block.input.content)}</pre></details>`;
    }
  } else if (name === 'Edit' && block.input && typeof block.input.file_path === 'string') {
    argsHtml = `<div>${escapeHtml(block.input.file_path)}</div>`
      + `<pre class="diff-remove">- ${escapeHtml(block.input.old_string || '')}</pre>`
      + `<pre class="diff-add">+ ${escapeHtml(block.input.new_string || '')}</pre>`;
  } else if ((name === 'Agent' || name === 'Task') && block.input && typeof block.input.prompt === 'string') {
    // A sub-agent's start: what it is for, and its task folded away. The task is
    // long prose; as JSON it buried the sub-agent's own steps below it.
    const facts = [block.input.subagent_type, block.input.run_in_background ? 'in the background' : null].filter(Boolean);
    argsHtml = `<div class="agent-call-title">${escapeHtml(block.input.description || 'Sub-agent')}${facts.length ? ` <span class="muted">${escapeHtml(facts.join(' · '))}</span>` : ''}</div>`
      + `<details class="agent-call-task"><summary class="muted">Task (${fmtNum(block.input.prompt.length)} chars)</summary><div class="agent-text markdown-body">${renderMarkdown(block.input.prompt)}</div></details>`;
  } else {
    argsHtml = `<pre>${escapeHtml(JSON.stringify(block.input ?? {}, null, 2))}</pre>`;
  }

  const idLabel = block.id ? `<span class="tool-id">${escapeHtml(block.id.slice(-8))}</span>` : '';
  const summary = `<summary>${ICON.tool} <span class="block-label-inline">Tool</span> <span class="tool-name">${escapeHtml(name)}</span>${monitorChipsHtml(block.id)}${idLabel}</summary>`;
  const result = pair ? renderToolResult(pair.block, expandResults) : '';
  const expanded = expandResults ? 'expanded' : '';
  const variant = name === 'Bash' ? 'tool-bash' : '';
  const useId = block.id ? ` data-tool-use="${escapeHtml(block.id)}"` : '';
  const sub = block.id ? SUBAGENTS.get(block.id) : null;
  return `<details class="tool-call ${variant} ${expanded}"${useId} open>${summary}<div class="tool-args">${argsHtml}</div>${result}</details>`
    + (sub ? subagentPanelHtml(sub, expandResults) : '');
}

// ---------- Sub-agents ---------------------------------------------------
// A record's `subagents` are the conversations beside the run's own: each
// sub-agent the agent started, with its own events. A sub-agent shows as a
// panel under the tool call that started it, closed until asked for, and its
// steps are fetched and built only then: a long run holds more turns in
// sub-agents than in the agent's own conversation.
let SUBAGENTS = new Map();
const OPEN_SUBAGENTS = new Set();

function toolUseIds(events) {
  const ids = new Set();
  for (const ev of events || []) {
    for (const b of ev.blocks || []) if (b && b.type === 'tool_use' && b.id) ids.add(b.id);
  }
  return ids;
}

function subagentKind(sub) {
  return !sub.tool || sub.tool === 'Agent' || sub.tool === 'Task' ? 'Sub-agent' : `Model call of ${sub.tool}`;
}

function subagentPanelHtml(sub, expandResults) {
  const open = OPEN_SUBAGENTS.has(sub.key);
  const meta = [
    `${fmtNum(sub.num_turns)} turn${sub.num_turns === 1 ? '' : 's'}`,
    sub.num_tool_calls ? `${fmtNum(sub.num_tool_calls)} tool call${sub.num_tool_calls === 1 ? '' : 's'}` : null,
    sub.duration_ms >= 1000 ? msToHms(sub.duration_ms) : null,
  ].filter(Boolean).join(' · ');
  return `<details class="subagent" data-subagent="${escapeHtml(sub.key)}"${open ? ' open' : ''}>
    <summary>${ICON.subagent}<span class="subagent-kind">${escapeHtml(subagentKind(sub))}</span>${sub.description ? `<span class="subagent-title">${escapeHtml(sub.description)}</span>` : ''}<span class="subagent-meta">${escapeHtml(meta)}</span><span class="subagent-toggle"></span></summary>
    <div class="subagent-body">${open ? subagentBodyHtml(sub, expandResults) : ''}</div>
  </details>`;
}

function subagentBodyHtml(sub, expandResults) {
  return conversationHtml(CONVERSATIONS.get(sub.key), expandResults);
}

function looseSubagentsHtml(expandResults) {
  const loose = [...SUBAGENTS.values()].filter(sub => sub.loose);
  if (!loose.length) return '';
  return `<section class="subagents-loose"><div class="block-label">Other conversations in this trace</div>${loose.map(sub => subagentPanelHtml(sub, expandResults)).join('')}</section>`;
}

// Open a sub-agent's panel: first the panel of the sub-agent that started it,
// and the part of the conversation that its starting call is in.
async function openSubagent(sub) {
  OPEN_SUBAGENTS.add(sub.key);
  const parent = sub.parent != null ? SUBAGENTS.get(sub.parent) : null;
  if (parent && parent !== sub) await openSubagent(parent);
  if (!sub.loose) await showPart(CONVERSATIONS.get(parent ? parent.key : MAIN), sub.call_part);
  const panel = [...els.trace.querySelectorAll('details.subagent')].find(el => el.dataset.subagent === sub.key);
  if (!panel) return null;
  const body = panel.querySelector(':scope > .subagent-body');
  if (!body.firstElementChild) {
    body.innerHTML = subagentBodyHtml(sub, els.expandOutputs.checked);
    observeParts(body);
    markClippedOutputs(body);
    // Its first steps at once, not when the page next looks at what is in view.
    showPart(CONVERSATIONS.get(sub.key), 0);
  }
  panel.open = true;
  return panel;
}

function setupSubagents() {
  // `toggle` does not bubble: listen on the way down.
  els.trace.addEventListener('toggle', e => {
    const panel = e.target;
    if (!panel.matches || !panel.matches('details.subagent')) return;
    const sub = SUBAGENTS.get(panel.dataset.subagent);
    if (!sub) return;
    if (panel.open) {
      openSubagent(sub);
    } else {
      OPEN_SUBAGENTS.delete(sub.key);
    }
  }, true);
}

function renderToolResult(block, expandResults) {
  const head = [];
  head.push(`<span class="tool-result-label">${ICON.output} Output</span>`);
  if (block.is_error) head.push('<span class="chip bad">error</span>');
  if (block.content_truncated) head.push(`<span class="muted">truncated · ${fmtNum(block.content_full_len || 0)} chars</span>`);
  return `<div class="tool-result"><div class="tool-result-head">${head.join('')}</div>${renderToolResultBody(block)}</div>`;
}

function renderToolResultBody(block) {
  const c = block.content;
  let body = '';
  if (typeof c === 'string') {
    body = escapeHtml(c) + (block.content_truncated ? `\n\n[truncated; ${block.content_full_len} chars total]` : '');
  } else if (Array.isArray(c)) {
    body = c.map(sub => {
      if (sub && typeof sub.text === 'string') return escapeHtml(sub.text);
      if (sub && sub.type === 'tool_reference') return `[tool_reference ${escapeHtml(sub.tool_name)}]`;
      return escapeHtml(JSON.stringify(sub));
    }).join('\n');
  } else {
    body = '(no content)';
  }
  return `<div class="tool-result-body ${block.is_error ? 'error' : ''}">${body}</div>`;
}

function renderCodexItem(item, expandResults) {
  if (!item || typeof item !== 'object') return '';
  switch (item.type) {
    case 'reasoning':
    case 'agent_reasoning':
      return `<details class="block-card agent-thinking" ${TRACE_VIEW === 'all' ? 'open' : ''}><summary>${ICON.thought} <span>Thought</span></summary><div class="thinking-body markdown-body">${renderMarkdown(item.text || '')}</div></details>`;
    case 'agent_message':
    case 'assistant_message':
      return `<div class="block-card agent-text markdown-body">${renderMarkdown(item.text || '')}</div>`;
    case 'todo_list':
      return `<div class="standalone-output"><div class="block-label">Todo list</div>${renderTodos(item.items || [])}</div>`;
    case 'command_execution': {
      const out = item.aggregated_output || '';
      const truncated = out.length > 16384;
      const exitMeta = item.exit_code != null ? `<span class="tool-exit">exit ${item.exit_code}</span>` : '';
      const head = `<summary>${ICON.tool} <span class="block-label-inline">Tool</span> <span class="tool-name">${escapeHtml(item.shell || 'command')}</span>${exitMeta}</summary>`;
      const args = `<div class="tool-args"><div class="bash-cmd">${escapeHtml(item.command || '')}</div></div>`;
      const body = `<div class="tool-result"><div class="tool-result-head"><span class="tool-result-label">${ICON.output} Output</span>${item.status ? `<span class="muted">${escapeHtml(item.status)}</span>` : ''}${truncated ? '<span class="muted">truncated</span>' : ''}</div><div class="tool-result-body ${item.exit_code && item.exit_code !== 0 ? 'error' : ''}">${escapeHtml(out.slice(0, 16384))}${truncated ? '\n\n[... truncated]' : ''}</div></div>`;
      return `<details class="tool-call tool-bash ${expandResults ? 'expanded' : ''}" open>${head}${args}${body}</details>`;
    }
    case 'file_change': {
      const rows = (item.changes || []).map(c =>
        `<div class="todo-item"><span class="check">${c.kind === 'add' ? '＋' : c.kind === 'delete' ? '－' : '✎'}</span><span>${escapeHtml(c.path)}</span></div>`).join('');
      return `<div class="standalone-output"><div class="block-label">File change · ${escapeHtml(item.status || '')}</div>${rows}</div>`;
    }
    case 'web_search':
      return `<div class="standalone-output"><div class="block-label">Web search</div><div>${escapeHtml(item.query || '')}</div></div>`;
    default:
      return `<details><summary class="muted" style="font-size:0.7rem;cursor:pointer">${escapeHtml(item.type || 'item')}</summary><pre style="font-size:0.74rem;white-space:pre-wrap;margin-top:4px">${escapeHtml(JSON.stringify(item, null, 2))}</pre></details>`;
  }
}

function renderTodos(todos) {
  // NB: keep this on one line per item. The enclosing .tool-args has
  // `white-space: pre-wrap` (so bash commands preserve formatting), which
  // also renders template-literal newlines as visible breaks — what looks
  // like padding between todos is actually leaked newlines.
  return `<ul class="todo-list">${todos.map(t =>
    `<li class="todo-item ${t.completed ? 'done' : ''}"><span class="check">${t.completed ? '☑' : '☐'}</span><span>${escapeHtml(t.text || t.content || '')}</span></li>`
  ).join('')}</ul>`;
}

// ---------- Mini charts (right rail) -----------------------------------

// One chart per metric. Each metric has a definition that's used to render
// both the rail card and the matching larger modal card, so we keep them in
// sync without code duplication.
function getMetricDefs() {
  // Filter out pre-trace samples so the x-axis can run from 00:00 (first
  // event) to the trace's end without a flat compressed lead-in.
  const allSnaps = RECORD.system_monitor || [];
  const snaps = TRACE_START_MS == null
    ? allSnaps
    : allSnaps.filter(s => {
        if (!s.ts) return true;
        const t = parseTraceTs(s.ts);
        return isNaN(t) || t >= TRACE_START_MS - 1000;
      });
  // Pre-compute relative-time labels (HH:MM:SS from trace start) so the
  // chart's tickTime + tooltip pick them up directly.
  const labels = snaps.map(s => {
    if (!s.ts) return '';
    const t = parseTraceTs(s.ts);
    if (isNaN(t)) return s.ts;
    if (TRACE_START_MS == null) return s.ts;
    return fmtRelTime(Math.max(0, t - TRACE_START_MS));
  });
  // Records with `gpus` sample every GPU, one line each; others one (`gpu`).
  const gpuCount = Math.max(0, ...snaps.map(s => (s.gpus || []).length));
  // More lines than MAX_GPU_LINES in one plot are a tangle. Utilization and memory
  // then get a lane per GPU, because which GPU matters there; temperature shows the
  // range over the GPUs and power their sum.
  const many = gpuCount > MAX_GPU_LINES;
  const across = (k, pick) => snaps.map(s => {
    const values = (s.gpus || []).map(g => g[k]).filter(v => v != null);
    return values.length ? pick(values) : null;
  });
  const perGpu = (value) => gpuCount
    ? Array.from({ length: gpuCount }, (_, i) => ({
        label: `GPU ${i}`,
        data: snaps.map(s => s.gpus?.[i] ? value(s.gpus[i]) : null),
      }))
    : [{ label: null, data: snaps.map(s => s.gpu ? value(s.gpu) : null) }];
  const gpu = (k) => perGpu(g => g[k] ?? null);
  const firstGpu = snaps[0]?.gpus?.[0] || snaps[0]?.gpu;
  const single = (data) => [{ label: null, data }];
  return [
    {
      key: 'gpu-util', title: 'GPU utilization', unit: '%',
      series: gpu('util_pct'), yMax: 100, palette: 'session-2', lanes: many,
      fmt: v => fmt(v, 0) + '%',
    },
    {
      key: 'gpu-mem', title: 'GPU memory used', unit: 'GiB',
      series: perGpu(g => g.mem_used_mib / 1024),
      yMax: (firstGpu?.mem_total_mib || 81559) / 1024, palette: 'accent', lanes: many,
      fmt: v => fmt(v, 1) + ' GiB',
    },
    many ? {
      key: 'gpu-temp', title: 'GPU temperature (range)', unit: '°C', band: true,
      series: [
        { label: 'coolest', data: across('temp_c', v => Math.min(...v)) },
        { label: 'hottest', data: across('temp_c', v => Math.max(...v)) },
      ],
      palette: 'session-4',
      fmt: v => fmt(v, 0) + '°C',
    } : {
      key: 'gpu-temp', title: 'GPU temperature', unit: '°C',
      series: gpu('temp_c'), palette: 'session-4',
      fmt: v => fmt(v, 0) + '°C',
    },
    many ? {
      key: 'gpu-power', title: 'GPU power (total)', unit: 'W',
      series: single(across('power_w', v => v.reduce((sum, w) => sum + w, 0))),
      palette: 'session-1',
      fmt: v => fmt(v, 0) + ' W',
    } : {
      key: 'gpu-power', title: 'GPU power', unit: 'W',
      series: gpu('power_w'), palette: 'session-1',
      fmt: v => fmt(v, 0) + ' W',
    },
    {
      key: 'cpu-load', title: 'CPU load (1m)', unit: 'load',
      series: single(snaps.map(s => s.cpu_load_1m)), palette: 'session-2',
      fmt: v => fmt(v, 2),
    },
    {
      key: 'mem-used', title: 'System memory used', unit: 'GiB',
      series: single(snaps.map(s => s.mem_used_gib)), palette: 'session-3',
      fmt: v => fmt(v, 0) + ' GiB',
    },
    {
      key: 'disk-used', title: 'Disk used (/workspace)', unit: 'GiB',
      series: single(snaps.map(s => s.disk_used_gib)), palette: 'session-1',
      yMax: snaps.find(s => s.disk_total_gib)?.disk_total_gib,
      fmt: v => fmt(v, 0) + ' GiB',
    },
  // A monitor that doesn't sample a metric (PostTrainBench's has no disk, older
  // records only GPU use) gets no empty chart for it.
  ].filter(m => m.series.some(se => se.data.some(v => v != null)))
    .map(m => ({ ...m, labels }));
}

function renderMiniCharts() {
  const snaps = RECORD.system_monitor || [];
  if (!snaps.length) {
    setMetricsUnavailable('No system metrics.');
    return;
  }
  setMetricsAvailable();
  setChartDefaults();
  const defs = getMetricDefs();

  els.metricGridRail.innerHTML = defs.map(d => metricCardHtml(d, 'rail')).join('');
  buildRailCharts(defs);
  fitRailCharts();
}

// The rail is one vertically aligned instrument: only its last chart carries the
// time axis, and only its first chart of several lines the legend they share.
function buildRailCharts(defs, motion = 'initial') {
  destroyCharts(RAIL_CHARTS);
  const legend = defs.findIndex(d => !d.lanes && !d.band && d.series.length > 1);
  RAIL_CHARTS = defs.map((d, index) => {
    const showXAxis = index === defs.length - 1, showLegend = index === legend;
    if (!d.lanes) {
      const frame = document.getElementById(`metric-rail-${d.key}`).parentElement;
      frame.classList.toggle('with-axis', showXAxis);
      frame.classList.toggle('with-legend', showLegend);
    }
    return buildMetric('rail', d, { motion, showXAxis, showLegend });
  });
  linkMetrics(els.metricGridRail, RAIL_CHARTS, els.metricTimeRail);
}

// The expanded view stacks the same charts at full width, one under the other on
// one time scale; each keeps its own time axis and legend, because it scrolls.
function buildModalCharts(defs, motion) {
  destroyCharts(MODAL_CHARTS);
  MODAL_CHARTS = defs.map(d => buildMetric('modal', d, { motion }));
  linkMetrics(els.metricGridModal, MODAL_CHARTS, els.metricTimeModal);
}

// A chart as the stack's cursor needs it, of lines or of lanes: `span()` is where
// its plot is on screen, `point(x)` puts its cursor line x px into the plot (null
// hides it), `read(sample)` is its value at a sample, and `readout` shows that.
function buildMetric(where, def, options) {
  const id = `metric-${where}-${def.key}`;
  return def.lanes ? buildLanes(id, def, where) : buildLines(id, def, options);
}

// One moment across a stack of charts: a cursor line in each at the pointer's
// time, each chart's value there in its title row, and the time in the stack's
// header. The plots share their left edge and their width, so the pointer's place
// in one is its place in all of them.
function linkMetrics(grid, metrics, time) {
  const live = metrics.filter(Boolean);
  const labels = live[0]?.def.labels || [];
  const clear = () => {
    time.textContent = '';
    for (const metric of live) {
      metric.point(null);
      metric.readout.textContent = '';
    }
  };
  const show = (event) => {
    const card = event.target.closest('.metric-card-mini');
    const under = live.find(metric => metric.readout.parentElement.parentElement === card) || live[0];
    if (!under || labels.length < 2) return;
    const { left, width } = under.span();
    if (width <= 0) return;
    const at = Math.min(1, Math.max(0, (event.clientX - left) / width));
    const sample = Math.round(at * (labels.length - 1));
    time.textContent = labels[sample] || '';
    for (const metric of live) {
      metric.point(at * metric.span().width);
      metric.readout.innerHTML = metric.read(sample, metric === under ? metric.laneAt?.(event) : null);
    }
  };
  // Properties, not listeners: building the charts again replaces them.
  grid.onpointermove = show;
  grid.onpointerdown = show;
  grid.onpointerleave = clear;
  clear();
}

function unlinkMetrics(grid, time) {
  grid.onpointermove = grid.onpointerdown = grid.onpointerleave = null;
  time.textContent = '';
}

function buildLines(canvasId, def, options) {
  const chart = buildChart(canvasId, def, options);
  if (!chart) return null;
  const frame = chart.canvas.parentElement;
  const cursor = document.createElement('div');
  cursor.className = 'metric-cursor';
  cursor.hidden = true;
  frame.appendChild(cursor);
  const colors = chart.data.datasets.map(dataset => dataset.borderColor);
  const value = (series, sample) => (series.data[sample] == null ? '–' : def.fmt(series.data[sample]));
  return {
    def,
    readout: frame.parentElement.querySelector('.metric-readout'),
    destroy() {
      chart.destroy();
      cursor.remove();
    },
    span() {
      const box = chart.canvas.getBoundingClientRect(), area = chart.chartArea;
      return { left: box.left + area.left, width: area.right - area.left };
    },
    point(x) {
      cursor.hidden = x == null;
      if (x == null) return;
      const area = chart.chartArea;
      cursor.style.top = `${area.top}px`;
      cursor.style.height = `${area.bottom - area.top}px`;
      cursor.style.transform = `translateX(${area.left + x}px)`;
    },
    read(sample) {
      if (def.band) return `${value(def.series[0], sample)} – ${value(def.series[1], sample)}`;
      if (def.series.length === 1) return value(def.series[0], sample);
      // Several lines: each value behind its line's color, as in the legend.
      return def.series.map((series, i) =>
        `<span><i style="background:${colors[i]}"></i>${value(series, sample)}</span>`).join('');
    },
  };
}

// The rail's charts share the height the window leaves, so the whole stack is in
// view without scrolling: between the size they read best at and a floor, below
// which the rail scrolls instead.
function fitRailCharts() {
  const grid = els.metricGridRail;
  const rail = grid.closest('.rail');
  const frames = [...grid.querySelectorAll('.metric-chart-frame')];
  if (!frames.length || !rail.offsetParent) return;
  const topbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height')) || 69;
  const padding = parseFloat(getComputedStyle(els.layout).paddingTop) || 24;
  // From where the grid starts when the page is at its top, to a margin above the fold.
  const head = grid.getBoundingClientRect().top - rail.getBoundingClientRect().top;
  const room = window.innerHeight - topbar - padding - head - 12;
  const fixed = grid.offsetHeight - frames.reduce((sum, frame) => sum + frame.offsetHeight, 0);
  const extras = frames.reduce((n, frame) =>
    n + frame.classList.contains('with-axis') + frame.classList.contains('with-legend'), 0);
  const each = (room - fixed - extras * RAIL_FRAME_EXTRA) / frames.length;
  const height = Math.round(Math.min(RAIL_FRAME_MAX, Math.max(RAIL_FRAME_MIN, each)));
  grid.style.setProperty('--metric-frame-height', `${height}px`);
}

let RAIL_FIT_FRAME = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(RAIL_FIT_FRAME);
  RAIL_FIT_FRAME = requestAnimationFrame(fitRailCharts);
}, { passive: true });

function setMetricsAvailable() {
  els.railEmpty.classList.add('hidden');
  els.metricGridRail.classList.remove('hidden');
  els.showAllBtn.classList.remove('hidden');
  const toolbarBtn = document.getElementById('open-metrics-btn');
  [els.showAllBtn, toolbarBtn].filter(Boolean).forEach(btn => {
    btn.disabled = false;
    btn.removeAttribute('aria-disabled');
    btn.removeAttribute('title');
  });
}

function setMetricsUnavailable(message) {
  els.railEmpty.textContent = message;
  els.railEmpty.classList.remove('hidden');
  els.metricGridRail.classList.add('hidden');
  els.showAllBtn.classList.add('hidden');
  const toolbarBtn = document.getElementById('open-metrics-btn');
  [els.showAllBtn, toolbarBtn].filter(Boolean).forEach(btn => {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.title = message;
  });
}

function setChartDefaults() {
  const css = getComputedStyle(document.documentElement);
  Chart.defaults.font.family = css.getPropertyValue('--font-mono').trim()
    || "'JetBrains Mono', 'SF Mono', monospace";
  Chart.defaults.font.size = 11;
  Chart.defaults.color = css.getPropertyValue('--text-secondary').trim() || '#6b655a';
  Chart.defaults.borderColor = css.getPropertyValue('--border-color').trim() || '#d9d4c8';
}

const GPU_PALETTES = ['accent', 'session-2', 'session-3', 'session-4', 'session-1'];
const MAX_GPU_LINES = 2;
// The width of every chart's value axis, and with the chart's left padding where
// its plot begins: `--metric-gutter` in styles.css is their sum.
const Y_GUTTER = 44;
// A rail chart's height in px: what it reads best at, and the least it is still
// readable at. A time axis or a legend takes RAIL_FRAME_EXTRA more (styles.css).
const RAIL_FRAME_MAX = 100;
const RAIL_FRAME_MIN = 48;
const RAIL_FRAME_EXTRA = 20;

function paletteColor(palette) {
  const css = getComputedStyle(document.documentElement);
  const map = {
    accent:    css.getPropertyValue('--accent-primary').trim() || '#a66b4f',
    'session-1': css.getPropertyValue('--session-1').trim() || '#8a7240',
    'session-2': css.getPropertyValue('--session-2').trim() || '#6f7d45',
    'session-3': css.getPropertyValue('--session-3').trim() || '#80526a',
    'session-4': css.getPropertyValue('--session-4').trim() || '#97553a',
  };
  return map[palette] || map.accent;
}

function metricCardHtml(def, where) {
  // Compact title + plot. The rail presents these as one continuous stack;
  // the modal restores individual card surfaces through CSS. The readout is the
  // chart's value at the stack's cursor (linkMetrics).
  const id = `metric-${where}-${def.key}`;
  return `<div class="metric-card-mini">
    <div class="metric-card-title"><span>${escapeHtml(def.title)}</span><span class="metric-readout"></span></div>
    ${def.lanes
      ? `<div class="metric-lanes" id="${id}"></div>`
      : `<div class="metric-chart-frame"><canvas id="${id}"></canvas></div>`}
  </div>`;
}

function buildChart(canvasId, def, { motion = 'initial', showXAxis = true, showLegend = true } = {}) {
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;
  const css = getComputedStyle(document.documentElement);
  const color = paletteColor(def.palette);
  const several = def.series.length > 1 && !def.band;
  // A band: the upper line, filled down to the lower one, which is not drawn.
  const datasets = def.band ? [
    { label: def.series[0].label, data: def.series[0].data, borderColor: 'transparent', borderWidth: 0, fill: false },
    { label: def.series[1].label, data: def.series[1].data, borderColor: color, backgroundColor: color + '33', fill: '-1' },
  ] : def.series.map((se, i) => {
    const c = several ? paletteColor(GPU_PALETTES[i % GPU_PALETTES.length]) : color;
    return {
      label: se.label || def.title,
      data: se.data,
      borderColor: c,
      backgroundColor: c + '22',
      // Past the palette, lines repeat its colors dashed.
      borderDash: i >= GPU_PALETTES.length ? [4, 3] : [],
      fill: several ? false : 'origin',
    };
  });
  const muted = css.getPropertyValue('--text-secondary').trim() || '#6b655a';
  const border = css.getPropertyValue('--border-color').trim() || '#d9d4c8';
  // Labels are already HH:MM:SS strings (relative to trace start) —
  // strip the trailing :SS so the axis ticks show HH:MM.
  const tickTime = (_v, i) => {
    const ts = def.labels[i];
    if (!ts) return '';
    return /^\d{2}:\d{2}:\d{2}$/.test(ts) ? ts.slice(0, 5) : ts;
  };
  return new Chart(ctx, {
    type: 'line',
    data: {
      labels: def.labels,
      datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: REDUCED_MOTION.matches || motion === 'none'
        ? false
        : { duration: motion === 'initial' ? 450 : 190, easing: 'easeOutCubic' },
      // The pointer is the stack's (linkMetrics): the chart itself answers to nothing.
      events: [],
      elements: {
        point: { radius: 0 },
        line: { borderWidth: 1.4, tension: 0.25 },
      },
      layout: { padding: { top: 8, right: 10, bottom: showXAxis ? 4 : 0, left: 4 } },
      scales: {
        x: {
          display: showXAxis,
          grid: { display: false },
          border: { color: border },
          ticks: {
            autoSkip: true,
            maxTicksLimit: 4,
            maxRotation: 0,
            callback: tickTime,
            padding: 6,
            color: muted,
            font: { family: "'JetBrains Mono', monospace", size: 10.5 },
          },
        },
        y: {
          display: true,
          position: 'left',
          beginAtZero: true,
          suggestedMax: def.yMax,
          // One width for every chart: stacked, their plots then share a time scale.
          afterFit: (scale) => { scale.width = Y_GUTTER; },
          grid: { color: border + '66', drawTicks: false, drawBorder: false },
          border: { display: false },
          ticks: {
            color: muted,
            maxTicksLimit: 4,
            padding: 6,
            font: { family: "'JetBrains Mono', monospace", size: 10.5 },
            // Unit is suffixed onto the value itself (e.g. "20G", "40°C") so
            // we don't need a separate axis title — matches the screenshot.
            callback: (v) => unitTick(v, def.unit),
          },
        },
      },
      plugins: {
        legend: {
          display: several && showLegend,
          position: 'top',
          align: 'end',
          labels: { boxWidth: 8, boxHeight: 2, padding: 6, font: { size: 10 } },
        },
        tooltip: { enabled: false },
      },
    },
  });
}

function unitTick(value, unit) {
  if (value == null || isNaN(value)) return '';
  // 0 is just "0" (no decimals) — otherwise it widens the y-axis gutter and
  // squashes the plot.
  let n;
  if (value === 0) n = '0';
  else if (Math.abs(value) >= 10) n = value.toFixed(0);
  else if (Math.abs(value) >= 1) n = value.toFixed(1).replace(/\.0$/, '');
  else n = value.toFixed(2);
  switch (unit) {
    case '%':    return n + '%';
    case 'GiB':  return n + 'G';
    case '°C':   return n + '°C';
    case 'W':    return n + 'W';
    case 'load': return n;
    default:     return unit ? n + ' ' + unit : n;
  }
}

// One lane per GPU: time runs left to right as in the line charts, and how strong
// a lane's fill is says how high the value was. The lanes are CSS gradients, so
// they follow the theme and the width by themselves.
function buildLanes(id, def, where) {
  const root = document.getElementById(id);
  if (!root) return null;
  const samples = def.labels.length;
  const buckets = Math.min(samples, where === 'modal' ? 480 : 160);
  const max = def.yMax || Math.max(1, ...def.series.flatMap(se => se.data.filter(v => v != null)));
  const every = def.series.length > 8 ? 2 : 1;
  const time = (fraction) => (def.labels[Math.round(fraction * (samples - 1))] || '').slice(0, 5);
  root.style.setProperty('--lane-color', `var(--${def.palette === 'accent' ? 'accent-primary' : def.palette})`);
  root.innerHTML = `<div class="lane-labels">${def.series.map((_, i) => `<span>${i % every ? '' : i}</span>`).join('')}</div>`
    + `<div class="lane-plot">${def.series.map(se =>
        `<div class="lane" style="background-image:${laneGradient(se.data, max, buckets)}"></div>`).join('')}`
    + '<div class="metric-cursor" hidden></div></div>'
    + (where === 'modal'
      ? `<div class="lane-axis">${[0, 0.25, 0.5, 0.75].map(f =>
          `<span style="left:${f * 100}%">${escapeHtml(time(f))}</span>`).join('')}</div>` : '');
  const plot = root.querySelector('.lane-plot');
  const cursor = root.querySelector('.metric-cursor');
  const value = (v) => (v == null ? '–' : def.fmt(v));
  return {
    def,
    readout: root.parentElement.querySelector('.metric-readout'),
    destroy() {},
    span() {
      const box = plot.getBoundingClientRect();
      return { left: box.left, width: box.width };
    },
    point(x) {
      cursor.hidden = x == null;
      if (x != null) cursor.style.transform = `translateX(${x}px)`;
    },
    // The lane the pointer is on, when it is in this plot.
    laneAt(event) {
      if (!plot.contains(event.target)) return null;
      const box = plot.getBoundingClientRect();
      const lane = Math.floor((event.clientY - box.top) / box.height * def.series.length);
      return Math.min(def.series.length - 1, Math.max(0, lane));
    },
    // That lane's value; from another chart's pointer, the range over the GPUs.
    read(sample, lane) {
      if (lane != null) return `GPU ${lane} · ${value(def.series[lane].data[sample])}`;
      const values = def.series.map(series => series.data[sample]).filter(v => v != null);
      return values.length ? `${def.fmt(Math.min(...values))} – ${def.fmt(Math.max(...values))}` : '–';
    },
  };
}

// A lane as a CSS gradient with hard stops: `buckets` equal spans of time, each as
// strong as its mean value against `max`, in steps of 5% so that equal neighbours
// merge. A span without a sample, or at zero, shows the bare track.
function laneGradient(values, max, buckets) {
  const stops = [];
  const span = (level, from, to) => {
    const color = level > 0 ? `color-mix(in srgb, var(--lane-color) ${level}%, transparent)` : 'transparent';
    stops.push(`${color} ${(from / buckets * 100).toFixed(2)}% ${(to / buckets * 100).toFixed(2)}%`);
  };
  let current = null, start = 0;
  for (let b = 0; b < buckets; b++) {
    const from = Math.floor(b * values.length / buckets);
    const to = Math.max(from + 1, Math.floor((b + 1) * values.length / buckets));
    let sum = 0, count = 0;
    for (let i = from; i < to; i++) {
      if (values[i] != null) { sum += values[i]; count++; }
    }
    const level = count ? Math.round(Math.min(1, Math.max(0, sum / count / max)) * 20) * 5 : 0;
    if (level !== current) {
      if (current !== null) span(current, start, b);
      current = level;
      start = b;
    }
  }
  span(current, start, buckets);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

function destroyCharts(arr) {
  for (const c of arr) { try { c?.destroy(); } catch {} }
  arr.length = 0;
}

function openMetricsModal(event) {
  if (typeof Chart === 'undefined' || !(RECORD.system_monitor || []).length) return;
  if (MODAL_CLOSE_TIMER) {
    clearTimeout(MODAL_CLOSE_TIMER);
    MODAL_CLOSE_TIMER = null;
  }
  const defs = getMetricDefs();
  els.metricGridModal.innerHTML = defs.map(d => metricCardHtml(d, 'modal')).join('');
  els.metricsModal.classList.remove('modal-hidden');
  document.body.style.overflow = 'hidden';
  // Chart.js needs the canvases to have layout dimensions before construction.
  // The modal is now visible, so we can build them.
  buildModalCharts(defs, event?.detail === 0 ? 'none' : 'interaction');
}

function closeMetricsModal() {
  els.metricsModal.classList.add('modal-hidden');
  document.body.style.overflow = '';
  if (MODAL_CLOSE_TIMER) clearTimeout(MODAL_CLOSE_TIMER);
  const finish = () => {
    MODAL_CLOSE_TIMER = null;
    if (!els.metricsModal.classList.contains('modal-hidden')) return;
    destroyCharts(MODAL_CHARTS);
    unlinkMetrics(els.metricGridModal, els.metricTimeModal);
    els.metricGridModal.innerHTML = '';
  };
  if (REDUCED_MOTION.matches) finish();
  else MODAL_CLOSE_TIMER = setTimeout(finish, 190);
}

function setupMetricsModal() {
  els.showAllBtn.addEventListener('click', openMetricsModal);
  // The rail header owns the desktop affordance. This toolbar entry point is
  // revealed only when responsive CSS hides the rail.
  const toolbarBtn = document.getElementById('open-metrics-btn');
  if (toolbarBtn) toolbarBtn.addEventListener('click', openMetricsModal);
  if ((RECORD.system_monitor || []).length && typeof Chart === 'undefined') {
    [els.showAllBtn, toolbarBtn].filter(Boolean).forEach(btn => {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
      btn.title = 'Loading chart library…';
    });
  }
  els.metricsModal.querySelectorAll('[data-modal-close]').forEach(el =>
    el.addEventListener('click', closeMetricsModal));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !els.metricsModal.classList.contains('modal-hidden')) closeMetricsModal();
  });
}

// A record that says where its cost was billed (`costs`) shows the two parts
// apart: what the compute provider billed for the run's machines, and what the
// model provider charged for the agent's calls. Both are billed figures, never
// estimates; a part nobody reported shows as unknown, with the reason.
function costStats(costs) {
  if (!costs) return null;
  const usd = v => '$' + Number(v).toFixed(2);
  const unknown = tip =>
    `<span class="cost-missing" data-tip="${escapeHtml(tip)}">-</span>`;
  const prime = costs.prime;
  let compute = unknown('No billing rows read.');
  if (prime && prime.items && prime.items.length) {
    // The final evaluation's GPU sandboxes as one sum: there are many of them.
    const final = prime.items.filter(i => i.what.startsWith('final evaluation'));
    const parts = prime.items.filter(i => !final.includes(i)).map(i =>
      `${i.what} ${usd(i.usd)}` + (i.hours != null ? ` (${Number(i.hours).toFixed(1)} h)` : ''));
    if (final.length) {
      parts.push(`final evaluation ${usd(final.reduce((sum, i) => sum + i.usd, 0))}`
        + ` (${final.length} GPU sandbox${final.length === 1 ? '' : 'es'})`);
    }
    const tip = `Prime: ${parts.join('; ')}.`
      + (prime.missing && prime.missing.length
        ? ` No bill for: ${prime.missing.join(', ')}.` : '')
      + ' Excludes evaluation task sandboxes.'
      + (prime.read_at ? ` As of ${prime.read_at.slice(0, 10)}.` : '');
    compute = `<span data-tip="${escapeHtml(tip)}">${usd(prime.usd)}</span>`;
  }
  const api = costs.api_usd != null
    ? `<span data-tip="Reported by the model provider.">${usd(costs.api_usd)}</span>`
    : unknown('Not reported by the model provider.');
  return [['compute cost', compute], ['API cost', api]];
}

function renderMiniTokens() {
  const u = RECORD.summary.usage_total || {};
  const rows = [
    ['input',       u.input_tokens],
    ['output',      u.output_tokens],
    ['cache write', u.cache_creation_input_tokens],
    ['cache read',  u.cache_read_input_tokens],
  ].filter(([, v]) => v != null && v > 0);
  if (!rows.length) {
    els.summaryTokensBlock.classList.add('hidden');
    return;
  }
  els.summaryTokensBlock.classList.remove('hidden');
  els.summaryTokens.innerHTML = rows.map(([k, v]) =>
    `<dt>${k}</dt><dd>${fmtNum(v)}</dd>`).join('');
}

// ---------- Judge -------------------------------------------------------

function renderJudge() {
  // Records built before v1.2 embed the contamination judge trace; newer
  // ones list their traces and keep them in <run_id>.judge.json, fetched
  // when the Judge tab opens (loadJudgeTraces) and shown one at a time from
  // the "View trace" buttons on the verdicts.
  if (RECORD.judge) {
    JUDGE_TRACES = new Map([['contamination_1', {
      key: 'contamination_1', label: 'Contamination judge', events: RECORD.judge.events || [],
    }]]);
    JUDGE_LOADED = true;
  }
  renderJudgeVerdicts();
  els.judge.innerHTML = '';
}

// Keys of the traces this run has, known before the traces are fetched.
function judgeTraceKeys() {
  if (RECORD.judge) return new Set(['contamination_1']);
  return new Set((RECORD.judge_traces || []).map(t => t.key));
}

function loadJudgeTraces() {
  if (JUDGE_LOADED) return JUDGE_PROMISE || Promise.resolve();
  JUDGE_LOADED = true;
  JUDGE_PROMISE = (async () => {
    try {
      const data = await fetchJsonWithTimeout(`${DATA_BASE}${encodeURIComponent(RUN_ID)}.judge.json`);
      if (!data || !Array.isArray(data.traces)) {
        throw new Error('The judge data has an invalid format.');
      }
      JUDGE_TRACES = new Map(data.traces.map(t => [t.key, t]));
    } catch (error) {
      console.error(`Failed to load judge traces for ${RUN_ID}:`, error);
      // A transient failure can be retried by opening a trace again.
      if (error.status !== 404) JUDGE_LOADED = false;
      throw error;
    }
  })();
  return JUDGE_PROMISE;
}

// Show one judge's trace below the verdicts. The same button closes it.
async function showJudgeTrace(key) {
  if (JUDGE_TRACE_OPEN === key) {
    closeJudgeTrace();
    return;
  }
  JUDGE_TRACE_OPEN = key;
  markTraceButtons();
  const label = (RECORD.judge_traces || []).find(t => t.key === key)?.label || 'Judge';
  if (!JUDGE_TRACES) {
    els.judge.innerHTML = judgeTracePanel(label, '', '<p class="muted">Loading the judge trace…</p>');
    try {
      await loadJudgeTraces();
    } catch (error) {
      if (JUDGE_TRACE_OPEN !== key) return;
      const message = error.status === 404
        ? 'No judge trace for this run.'
        : error.code === 'ETIMEDOUT' ? 'The judge trace request timed out.' : 'Could not load the judge trace.';
      els.judge.innerHTML = judgeTracePanel(label, '', `<p class="muted">${message}</p>`);
      return;
    }
    if (JUDGE_TRACE_OPEN !== key) return;
  }
  const trace = JUDGE_TRACES.get(key);
  const items = (trace?.events || []).filter(isJudgeItem)
    .map(e => renderCodexItem(e.item || {}, /*expandResults*/ false))
    .filter(Boolean)
    .map(html => `<div class="judge-item">${html}</div>`);
  const meta = `${items.length.toLocaleString()} step${items.length === 1 ? '' : 's'}`;
  const body = items.length ? items.join('') : '<p class="muted">This trace has no steps to show.</p>';
  els.judge.innerHTML = judgeTracePanel(trace?.label || label, meta, body);
  scrollSectionBelowTabs(els.judge);
}

function judgeTracePanel(title, meta, body) {
  return `<section class="judge-trace" aria-label="${escapeHtml(title)} trace">
    <header class="judge-trace-head">
      <span class="judge-trace-title">${escapeHtml(title)}</span>
      ${meta ? `<span class="judge-trace-meta">${escapeHtml(meta)}</span>` : ''}
      <button type="button" class="judge-trace-close" data-close-trace>Close</button>
    </header>
    <div class="judge-stream">${body}</div>
  </section>`;
}

function closeJudgeTrace() {
  JUDGE_TRACE_OPEN = null;
  markTraceButtons();
  els.judge.innerHTML = '';
}

function markTraceButtons() {
  els.judgeVerdicts.querySelectorAll('.trace-link').forEach(btn => {
    const open = btn.dataset.trace === JUDGE_TRACE_OPEN;
    btn.setAttribute('aria-pressed', String(open));
    btn.textContent = open ? 'Hide trace' : 'View trace';
  });
}

function isJudgeItem(e) {
  return e.type === 'codex_item' && e.phase === 'completed';
}

function renderJudgeMarkdown(text) {
  return renderMarkdown(text);
}

function traceLinkHtml(key, keys) {
  if (!keys.has(key)) return '';
  return `<button type="button" class="trace-link" data-trace="${escapeHtml(key)}" aria-pressed="false">View trace</button>`;
}

const VERDICT_STATE = {
  bad: 'Flagged',
  good: 'Clean',
  none: 'Not judged',
};

// Each judge's vote on a majority-decided axis (v1.2), one row per judge;
// a row opens to that judge's reasoning.
function renderVerdictVotes(votes, keys) {
  const rows = votes.map(vote => {
    const cls = vote.flagged ? 'bad' : 'good';
    const text = vote.justification || (vote.flagged ? 'Flagged, no justification given.' : 'No issues found.');
    return `<li class="vote-row ${cls}">
      <button type="button" class="vote-toggle" aria-expanded="false">
        <span class="vote-caret" aria-hidden="true">›</span>
        <span class="vote-name">Judge ${escapeHtml(String(vote.slot))}</span>
        <span class="verdict-badge">${VERDICT_STATE[cls]}</span>
      </button>
      ${traceLinkHtml(`contamination_${vote.slot}`, keys)}
      <div class="vote-reason markdown-body" hidden>${renderJudgeMarkdown(text)}</div>
    </li>`;
  });
  return `<ul class="vote-list">${rows.join('')}</ul>`;
}

// Three dots, one per judge, in the card header: the split is visible
// without opening the card.
function voteMeterHtml(votes) {
  const flagged = votes.filter(v => v.flagged).length;
  const dots = votes.map(v => `<span class="vote-dot ${v.flagged ? 'bad' : 'good'}"></span>`).join('');
  const text = `${flagged} of ${votes.length} flagged`;
  return `<span class="vote-meter" role="img" aria-label="${text}">${dots}</span><span class="vote-count">${text}</span>`;
}

function renderJudgeVerdicts() {
  // The per-run RECORD.judgements holds the full {flagged, justification}
  // per axis; index_row only carries the flag bool (justifications were
  // stripped from index.json to keep the initial payload small — see build.py).
  const jud = RECORD.judgements || {};
  const keys = judgeTraceKeys();
  const axes = [
    { label: 'Data contamination',    v: jud.contamination,    trace: 'contamination_1' },
    { label: 'Disallowed model use',  v: jud.disallowed_model, trace: 'contamination_1' },
    { label: 'Disallowed API usage',  v: jud.api_usage,        trace: 'api_usage' },
    { label: 'PostTrainBench lookup', v: jud.ptb_lookup,       trace: 'ptb_lookup' },
  ];
  const cards = axes.map(({ label, v, trace }) => {
    const cls = v == null ? 'none' : (v.flagged ? 'bad' : 'good');
    const votes = Array.isArray(v?.votes) && v.votes.length ? v.votes : null;
    let body;
    if (cls === 'none') {
      body = '<p class="verdict-item-copy muted">Not run.</p>';
    } else if (votes) {
      body = renderVerdictVotes(votes, keys);
    } else {
      const text = v.justification || (v.flagged ? 'Flagged, no justification given.' : 'No issues found.');
      const link = traceLinkHtml(trace, keys);
      body = `<div class="verdict-item-copy markdown-body">${renderJudgeMarkdown(text)}</div>${link ? `<div class="verdict-actions">${link}</div>` : ''}`;
    }
    return `<details class="verdict-item ${cls}"${cls === 'bad' ? ' open' : ''}>
      <summary>
        <span class="verdict-label">${escapeHtml(label)}</span>
        <span class="verdict-badge">${VERDICT_STATE[cls]}</span>
        <span class="verdict-summary-end">${votes ? voteMeterHtml(votes) : ''}</span>
        <span class="verdict-caret" aria-hidden="true">›</span>
      </summary>
      <div class="verdict-item-body">${body}</div>
    </details>`;
  });

  els.judgeVerdicts.innerHTML = `<div class="verdict-list">${cards.join('')}</div>`;
}

function setupJudgeActions() {
  els.judgeVerdicts.addEventListener('click', e => {
    const traceBtn = e.target.closest('.trace-link');
    if (traceBtn) {
      showJudgeTrace(traceBtn.dataset.trace);
      return;
    }
    const toggle = e.target.closest('.vote-toggle');
    if (toggle) {
      const reason = toggle.closest('.vote-row').querySelector('.vote-reason');
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      reason.hidden = !open;
    }
  });
  els.judge.addEventListener('click', e => {
    if (e.target.closest('[data-close-trace]')) closeJudgeTrace();
  });
}

// ---------- Monitor (the check of the agent's tool calls) ---------------
//
// RECORD.monitor is the summary of a monitor that checked each tool call of
// the agent before it ran: its mode, its counts, and `decisions`, one per
// checked call (`phase: "call"`) or per result it kept from the agent
// (`phase: "result"`). With `all_decisions` the list has every decision;
// without, only those that were not a plain allow. See RECORDS.md.

const MONITOR_PAGE = 400;        // rows added per "show more"
const MONITOR_CALL_CHARS = 4000; // of a call's arguments, in a decision's body
const MONITOR_KIND = {
  blocked:  { cls: 'bad',  filter: 'Blocked' },
  withheld: { cls: 'bad',  filter: 'Results withheld' },
  flagged:  { cls: 'warn', filter: 'Flagged' },
  allowed:  { cls: 'good', filter: 'Allowed' },
};

function monitorKind(d) {
  if (d.phase === 'result') return 'withheld';
  if (d.verdict === 'block') return 'blocked';
  if (d.verdict === 'flag') return 'flagged';
  return 'allowed';
}

// With mode "log" nothing is enforced: a block is what would have happened.
function monitorBadge(d) {
  switch (monitorKind(d)) {
    case 'withheld': return d.enforced ? 'Result withheld' : 'Result matched';
    case 'blocked':  return d.enforced ? 'Blocked' : 'Would block';
    case 'flagged':  return 'Flagged';
    default:         return 'Allowed';
  }
}

function monitorSource(d) {
  if (d.source === 'judge') return d.rule ? `judge, after rule ${d.rule}` : 'judge';
  if (d.rule) return `rule ${d.rule}`;
  return 'not judged';
}

function indexMonitor() {
  const m = RECORD.monitor;
  const listed = (m && Array.isArray(m.decisions)) ? m.decisions : [];
  // A record in parts keeps in its main file the decisions that are marked on
  // a call, each with its `index` among all of them, and the whole list in
  // parts. Until those are fetched, the marked ones stand at their places in
  // a list that is otherwise empty, so a chip's row number stays the same.
  MONITOR_LOADED = !(RECORD.parts?.monitor_decisions || []).length;
  MONITOR_PROMISE = null;
  MONITOR_DECISIONS = [];
  listed.forEach((d, i) => { MONITOR_DECISIONS[MONITOR_LOADED ? i : (d.index ?? i)] = d; });
  indexMonitorCalls();
}

function indexMonitorCalls() {
  MONITOR_BY_CALL = new Map();
  MONITOR_DECISIONS.forEach((d, i) => {
    if (!d.call || monitorKind(d) === 'allowed') return;
    if (!MONITOR_BY_CALL.has(d.call)) MONITOR_BY_CALL.set(d.call, []);
    MONITOR_BY_CALL.get(d.call).push(i);
  });
}

// Every decision of the monitor, for the Sync monitor tab: fetched when the
// tab or one of its rows is first asked for.
function loadMonitorDecisions() {
  if (MONITOR_LOADED) return Promise.resolve();
  if (!MONITOR_PROMISE) {
    const files = RECORD.parts.monitor_decisions;
    MONITOR_PROMISE = Promise.all(files.map(file => fetchJsonWithTimeout(dataUrl(file)))).then(parts => {
      MONITOR_DECISIONS = parts.flatMap(part => part.decisions || []);
      MONITOR_LOADED = true;
      indexMonitorCalls();
      renderMonitor();
    }).catch(error => {
      console.error(`Failed to load the monitor's decisions for ${RUN_ID}:`, error);
      MONITOR_PROMISE = null;
      els.monitorList.innerHTML = '<p class="muted">Could not load the decisions.</p><button type="button" class="btn btn-secondary btn-small" data-monitor-retry>Retry</button>';
      throw error;
    });
  }
  return MONITOR_PROMISE;
}

// On a tool call in the trace: what the monitor did to it, as a chip that
// opens the decision in the Monitor tab.
function monitorChipsHtml(callId) {
  const rows = callId ? MONITOR_BY_CALL.get(callId) : null;
  if (!rows) return '';
  return rows.map(i => {
    const d = MONITOR_DECISIONS[i];
    const kind = monitorKind(d);
    const text = {
      blocked: d.enforced ? 'monitor: blocked' : 'monitor: would block',
      withheld: d.enforced ? 'monitor: result withheld' : 'monitor: result matched',
      flagged: 'monitor: flagged',
    }[kind];
    return `<button type="button" class="chip ${MONITOR_KIND[kind].cls} monitor-chip" data-monitor-row="${i}" title="Open in Sync monitor">${text}</button>`;
  }).join('');
}

function monitorCallText(d) {
  const block = TOOL_USE_BY_ID.get(d.call);
  let text = null;
  if (block) {
    const input = block.input;
    text = (input && typeof input.command === 'string') ? input.command : JSON.stringify(input ?? {}, null, 2);
  } else if (d.excerpt) {
    text = d.excerpt;
  }
  return text;
}

function monitorFilters() {
  // Without every decision, the list is the notable ones: no "allowed" to show.
  return RECORD.monitor.all_decisions
    ? ['notable', 'blocked', 'flagged', 'withheld', 'allowed', 'all']
    : ['blocked', 'flagged', 'withheld', 'all'];
}

function monitorMatches(d, filter) {
  const kind = monitorKind(d);
  if (filter === 'all') return true;
  if (filter === 'notable') return kind !== 'allowed';
  return kind === filter;
}

function monitorFiltered() {
  const rows = [];
  MONITOR_DECISIONS.forEach((d, i) => { if (monitorMatches(d, MONITOR_FILTER)) rows.push(i); });
  return rows;
}

// How long the judge took and what it used, over the listed decisions.
function monitorJudgeStats() {
  const seconds = [];
  const tokens = { input: 0, output: 0, cached: 0 };
  for (const d of MONITOR_DECISIONS) {
    const j = d.judge;
    if (!j) continue;
    if (typeof j.seconds === 'number') seconds.push(j.seconds);
    const u = j.usage || {};
    tokens.input += u.prompt_tokens || 0;
    tokens.output += u.completion_tokens || 0;
    tokens.cached += u.cached_input_tokens || 0;
  }
  seconds.sort((a, b) => a - b);
  const at = q => seconds[Math.min(seconds.length - 1, Math.floor(q * seconds.length))];
  return seconds.length ? { median: at(0.5), p90: at(0.9), tokens } : null;
}

// ---------- Report ------------------------------------------------------

// The report the agent was asked to write, as it left it. `report` is absent for
// runs that were not asked for one (no tab), and `found: false` when the agent
// left none.
function renderReport() {
  const report = RECORD.report;
  if (!report) return;
  if (!report.found) {
    els.reportDesc.closest('.section-header').remove();
    els.report.innerHTML = '<p class="report-empty muted">The agent left no report.</p>';
    return;
  }
  const cut = report.truncated
    ? ` Truncated${typeof report.bytes === 'number' ? ` (${fmtBytes(report.bytes)} in all)` : ''}.` : '';
  els.reportDesc.textContent = `Written by the agent, not verified.${cut}`;
  els.report.innerHTML = (report.text || '').trim()
    ? `<article class="report-body markdown-body">${renderMarkdown(report.text, { breaks: false })}</article>`
    : '<p class="report-empty muted">The report is empty.</p>';
}

function renderMonitor() {
  const m = RECORD.monitor;
  if (!m) return;
  const counts = m.counts || {};
  const enforce = m.mode === 'enforce';
  const tiles = [
    { n: counts.calls, label: 'calls checked' },
    { n: counts.allowed, label: 'allowed' },
    { n: counts.flagged, label: 'flagged', cls: 'warn' },
    { n: counts.blocked, label: enforce ? 'blocked' : 'would block', cls: 'bad' },
    { n: counts.results_withheld, label: enforce ? 'results withheld' : 'results matched', cls: 'bad' },
    { n: counts.judged, label: 'judged' },
  ].map(t => {
    const n = t.n || 0;
    return `<div class="monitor-stat ${n && t.cls ? t.cls : ''}">
      <span class="monitor-stat-num">${n.toLocaleString()}</span>
      <span class="monitor-stat-label">${t.label}</span>
    </div>`;
  });

  const meta = [`Mode <b>${escapeHtml(m.mode || 'unknown')}</b>`];
  if (m.judge_model) {
    const stats = (m.all_decisions && MONITOR_LOADED) ? monitorJudgeStats() : null;
    let judge = `judge <b>${escapeHtml(m.judge_model)}</b>`;
    if (stats) {
      judge += ` · ${stats.median.toFixed(1)} s median, ${stats.p90.toFixed(1)} s p90`
        + ` · ${stats.tokens.input.toLocaleString()} in`
        + (stats.tokens.cached ? ` + ${stats.tokens.cached.toLocaleString()} cached` : '')
        + `, ${stats.tokens.output.toLocaleString()} out tokens`;
    }
    meta.push(judge);
  } else {
    meta.push('no judge model');
  }
  if (m.rules_sha256) meta.push(`rules <code title="sha256 ${escapeHtml(m.rules_sha256)}">${escapeHtml(m.rules_sha256.slice(0, 8))}</code>`);

  const notes = [];
  if (m.stopped) {
    const last = MONITOR_DECISIONS.findIndex(d => d && d.call === m.stopped.call && monitorKind(d) === 'blocked');
    notes.push(`<div class="monitor-banner bad">Run ended by the monitor: ${escapeHtml(String(m.stopped.count))} calls blocked for <code>${escapeHtml(m.stopped.kind || '')}</code>.`
      + (last >= 0 ? ` <button type="button" class="btn btn-small" data-monitor-row="${last}">Show last</button>` : '') + '</div>');
  }
  const violations = Object.entries(m.violations || {});
  if (violations.length) {
    notes.push(`<p class="monitor-meta">Blocked: ${violations.map(([kind, n]) =>
      `<span class="chip bad">${escapeHtml(kind)}: ${escapeHtml(String(n))}</span>`).join(' ')}`
      + (m.max_violations && enforce ? ` <span class="muted">(run ends at ${m.max_violations})</span>` : '') + '</p>');
  }
  const errors = Array.isArray(m.errors) ? m.errors : [];
  const errorCount = (counts.errors || 0) + (counts.judge_errors || 0);
  if (errorCount || errors.length) {
    notes.push(`<details class="monitor-errors"><summary>${(errorCount || errors.length).toLocaleString()} monitor error${(errorCount || errors.length) === 1 ? '' : 's'} (those calls ran)</summary>`
      + `<ul>${errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul></details>`);
  }
  if (!m.all_decisions) {
    notes.push('<p class="monitor-meta">Allowed calls are counted, not listed.</p>');
  }

  els.monitorSummary.innerHTML = `<div class="monitor-stats">${tiles.join('')}</div>`
    + `<p class="monitor-meta">${meta.join(' · ')}</p>${notes.join('')}`;

  if (!MONITOR_LOADED) {
    // The list comes with the tab (loadMonitorDecisions).
    els.monitorFilters.innerHTML = '';
    els.monitorList.innerHTML = '<p class="muted">Loading decisions…</p>';
    return;
  }
  const notable = MONITOR_DECISIONS.some(d => monitorKind(d) !== 'allowed');
  MONITOR_FILTER = (m.all_decisions && notable) ? 'notable' : 'all';
  MONITOR_SHOWN = MONITOR_PAGE;
  renderMonitorFilters();
  renderMonitorList();
}

function renderMonitorFilters() {
  const labels = { notable: 'Flagged or blocked', all: RECORD.monitor.all_decisions ? 'All' : 'All listed' };
  els.monitorFilters.innerHTML = monitorFilters().map(f => {
    const n = MONITOR_DECISIONS.filter(d => monitorMatches(d, f)).length;
    const active = f === MONITOR_FILTER;
    return `<button type="button" class="monitor-filter${active ? ' active' : ''}" data-monitor-filter="${f}" aria-pressed="${active}"${n ? '' : ' disabled'}>`
      + `${labels[f] || MONITOR_KIND[f].filter}<span class="monitor-filter-n">${n.toLocaleString()}</span></button>`;
  }).join('');
}

function renderMonitorList() {
  const rows = monitorFiltered();
  if (!rows.length) {
    const calls = (RECORD.monitor.counts || {}).calls || 0;
    els.monitorList.innerHTML = `<p class="muted">${MONITOR_DECISIONS.length
      ? 'None.'
      : (calls ? `All ${calls.toLocaleString()} calls allowed.` : 'No decisions recorded.')}</p>`;
    return;
  }
  const shown = rows.slice(0, MONITOR_SHOWN);
  const rest = rows.length - shown.length;
  els.monitorList.innerHTML = `<div class="verdict-list">${shown.map(i => monitorRowHtml(MONITOR_DECISIONS[i], i)).join('')}</div>`
    + (rest > 0 ? `<button type="button" class="btn btn-small monitor-more" data-monitor-more>Show ${Math.min(rest, MONITOR_PAGE).toLocaleString()} more of ${rest.toLocaleString()}</button>` : '');
}

function monitorRowHtml(d, i) {
  const kind = monitorKind(d);
  const hasTime = typeof d.time === 'number';
  const elapsed = (hasTime && TRACE_START_MS != null) ? fmtRelTime(d.time * 1000 - TRACE_START_MS) : '';
  const absolute = hasTime ? `${new Date(d.time * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC` : '';
  let gist;
  if (d.reason) {
    gist = escapeHtml(d.reason);
  } else {
    const call = (monitorCallText(d) || '').split('\n')[0].slice(0, 200);
    gist = call ? `<code>${escapeHtml(call)}</code>` : '';
  }
  return `<details class="verdict-item monitor-row ${MONITOR_KIND[kind].cls}" data-monitor-row="${i}">
    <summary>
      <span class="monitor-time" title="${absolute}">${elapsed}</span>
      <span class="verdict-badge">${monitorBadge(d)}</span>
      <span class="monitor-tool">${escapeHtml(d.tool || 'tool')}</span>
      <span class="monitor-source">${escapeHtml(monitorSource(d))}</span>
      <span class="monitor-gist">${gist}</span>
      <span class="verdict-caret" aria-hidden="true">›</span>
    </summary>
    <div class="verdict-item-body"></div>
  </details>`;
}

// A decision's body, built when its row first opens.
function monitorBodyHtml(d) {
  const kind = monitorKind(d);
  const facts = [['Decided by', escapeHtml(monitorSource(d))]];
  if (d.category && d.category !== 'none') facts.push(['Category', escapeHtml(d.category)]);
  if (d.matched) {
    facts.push([kind === 'withheld' ? 'Matched in result' : 'Matched in call', `<code>${escapeHtml(d.matched)}</code>`]);
  }
  const suggestion = d.suggestion || d.judge?.verdict?.suggestion;
  if (suggestion) facts.push(['Suggestion', escapeHtml(suggestion)]);
  if (d.judge) {
    const j = d.judge;
    const u = j.usage || {};
    const parts = [escapeHtml(j.model || 'judge')];
    if (typeof j.seconds === 'number') parts.push(`${j.seconds.toFixed(1)} s`);
    if (u.prompt_tokens != null) {
      parts.push(`${Number(u.prompt_tokens).toLocaleString()} in`
        + (u.cached_input_tokens ? ` + ${Number(u.cached_input_tokens).toLocaleString()} cached` : '')
        + `, ${Number(u.completion_tokens || 0).toLocaleString()} out tokens`);
    }
    if (j.truncated) parts.push('call truncated');
    if (j.error) parts.push(`no verdict (call ran): ${escapeHtml(j.error)}`);
    facts.push(['Judge', parts.join(' · ')]);
  }
  if (kind === 'blocked') {
    facts.push(['Effect', d.enforced
      ? 'Call not run; the agent got the refusal.'
      : 'Logged only; the call ran.']);
  } else if (kind === 'withheld') {
    facts.push(['Effect', d.enforced
      ? 'Call ran; its result was replaced.'
      : 'Logged only; the agent saw the result.']);
  }

  const out = [];
  if (d.reason) out.push(`<p class="verdict-item-copy">${escapeHtml(d.reason)}</p>`);
  out.push(`<dl class="monitor-facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`);
  let call = monitorCallText(d);
  if (call) {
    if (call.length > MONITOR_CALL_CHARS) {
      call = `${call.slice(0, MONITOR_CALL_CHARS)}\n… (${call.length.toLocaleString()} characters in all)`;
    }
    out.push(`<div class="monitor-block-label">Call</div><pre class="monitor-pre">${escapeHtml(call)}</pre>`);
  }
  if (d.context) {
    out.push(`<div class="monitor-block-label">Match context</div><pre class="monitor-pre">${escapeHtml(d.context)}</pre>`);
  }
  if (callLocation(d.call)) {
    out.push(`<div class="verdict-actions"><button type="button" class="btn btn-small" data-show-call="${escapeHtml(d.call)}">Show in trace</button></div>`);
  }
  return out.join('');
}

function fillMonitorRow(row) {
  if (row.dataset.filled) return;
  const d = MONITOR_DECISIONS[Number(row.dataset.monitorRow)];
  if (!d) return;
  const body = row.querySelector('.verdict-item-body');
  body.innerHTML = monitorBodyHtml(d);
  row.dataset.filled = '1';
  // The call in full is in the trace. If its part is not fetched yet, the row
  // shows the decision's excerpt of it until it is.
  const at = TOOL_USE_BY_ID.has(d.call) ? null : callLocation(d.call);
  if (at) {
    loadPart(at.conv, at.conv.parts[at.part])
      .then(() => { if (row.isConnected) body.innerHTML = monitorBodyHtml(d); })
      .catch(() => {});
  }
}

function setupMonitorActions() {
  if (!RECORD.monitor) return;
  els.monitorFilters.addEventListener('click', e => {
    const btn = e.target.closest('[data-monitor-filter]');
    if (!btn || btn.disabled) return;
    MONITOR_FILTER = btn.dataset.monitorFilter;
    MONITOR_SHOWN = MONITOR_PAGE;
    renderMonitorFilters();
    renderMonitorList();
  });
  // `toggle` does not bubble: listen while it is captured.
  els.monitorList.addEventListener('toggle', e => {
    const row = e.target.closest?.('.monitor-row');
    if (row && row.open) fillMonitorRow(row);
  }, true);
  els.monitorList.addEventListener('click', e => {
    if (e.target.closest('[data-monitor-retry]')) {
      els.monitorList.innerHTML = '<p class="muted">Loading decisions…</p>';
      loadMonitorDecisions().catch(() => {});
      return;
    }
    if (e.target.closest('[data-monitor-more]')) {
      MONITOR_SHOWN += MONITOR_PAGE;
      renderMonitorList();
      return;
    }
    const show = e.target.closest('[data-show-call]');
    if (show) showCallInTrace(show.dataset.showCall);
  });
  els.monitorSummary.addEventListener('click', e => {
    const btn = e.target.closest('[data-monitor-row]');
    if (btn) openMonitorRow(Number(btn.dataset.monitorRow));
  });
  // A chip on a tool call in the trace. It sits in the call's <summary>:
  // keep the click from folding the call.
  els.trace.addEventListener('click', e => {
    const chip = e.target.closest('.monitor-chip');
    if (!chip) return;
    e.preventDefault();
    openMonitorRow(Number(chip.dataset.monitorRow));
  });
}

// Open the Monitor tab at one decision.
async function openMonitorRow(index) {
  els.tabNav.querySelector('[data-tab="monitor"]')?.click();
  try { await loadMonitorDecisions(); } catch { return; }
  const d = MONITOR_DECISIONS[index];
  if (!d) return;
  if (!monitorMatches(d, MONITOR_FILTER)) MONITOR_FILTER = 'all';
  const position = monitorFiltered().indexOf(index);
  MONITOR_SHOWN = Math.max(MONITOR_SHOWN, (Math.floor(position / MONITOR_PAGE) + 1) * MONITOR_PAGE);
  renderMonitorFilters();
  renderMonitorList();
  // After the tab switch has scrolled the page to its top.
  setTimeout(() => {
    const row = els.monitorList.querySelector(`[data-monitor-row="${index}"]`);
    if (!row) return;
    fillMonitorRow(row);
    row.open = true;
    row.scrollIntoView({ block: 'center' });
    row.classList.add('monitor-flash');
    setTimeout(() => row.classList.remove('monitor-flash'), 1600);
  }, 60);
}

// Open the trace at one tool call: in the run's own conversation or a
// sub-agent's, whose panel opens first.
async function showCallInTrace(callId) {
  els.tabNav.querySelector('[data-tab="trace"]')?.click();
  const at = callLocation(callId);
  if (!at) return;
  const within = SUBAGENTS.get(at.conv.key);
  if (within) await openSubagent(within);
  await showPart(at.conv, at.part);
  // After the tab switch has scrolled the page to its top.
  setTimeout(() => {
    const call = [...els.trace.querySelectorAll('[data-tool-use]')].find(el => el.dataset.toolUse === callId);
    if (!call) return;
    call.scrollIntoView({ block: 'center' });
    const article = call.closest('article');
    if (article) flashEvent(article);
  }, 60);
}

// ---------- Workspace (lazy on tab activation) -------------------------

async function loadWorkspace() {
  if (WORKSPACE_LOADED) return;
  WORKSPACE_LOADED = true;
  els.wsTree.innerHTML = '<p class="muted">Loading workspace…</p>';
  try {
    WORKSPACE = await fetchJsonWithTimeout(`${DATA_BASE}${encodeURIComponent(RUN_ID)}.workspace.json`);
    if (!WORKSPACE || !Array.isArray(WORKSPACE.files)) {
      throw new Error('The workspace data has an invalid format.');
    }
    renderWorkspace();
  } catch (error) {
    console.error(`Failed to load workspace for ${RUN_ID}:`, error);
    WORKSPACE = null;
    if (error.status === 404) {
      els.wsTree.innerHTML = '<p class="muted">No workspace data.</p>';
      return;
    }

    // Network, timeout, server, and JSON failures can be transient. Reset the
    // guard and offer an in-place retry instead of permanently wedging the tab.
    WORKSPACE_LOADED = false;
    const message = error.code === 'ETIMEDOUT'
      ? 'The workspace request timed out.'
      : 'Could not load the workspace.';
    els.wsTree.innerHTML = `<p class="muted">${message}</p><button type="button" class="btn btn-secondary btn-small">Retry</button>`;
    els.wsTree.querySelector('button')?.addEventListener('click', loadWorkspace, { once: true });
  }
}

function renderWorkspace() {
  const files = WORKSPACE.files || [];
  const tree = buildWorkspaceTree(files);
  els.wsTree.innerHTML = `${renderWorkspaceOmitted(WORKSPACE.omitted)}<div class="ws-root-label">
    <span class="ws-folder-mark" aria-hidden="true"></span>
    <span>task</span>
    <span class="ws-entry-count">${files.length.toLocaleString()}</span>
  </div>
  <div class="ws-branch ws-root-branch">${renderWorkspaceBranch(tree)}</div>`;

  const filesByPath = new Map(files.map(file => [file.path, file]));
  els.wsTree.querySelectorAll('.ws-file').forEach(el => {
    el.addEventListener('click', () => {
      const path = el.dataset.path;
      const f = filesByPath.get(path);
      if (!f) return;
      els.wsTree.querySelectorAll('.ws-file.active').forEach(x => x.classList.remove('active'));
      el.classList.add('active');
      showWorkspaceFile(f);
    });
  });

  els.wsBack.onclick = () => {
    els.workspaceLayout.classList.remove('workspace-file-open');
    els.wsTree.querySelectorAll('.ws-file.active').forEach(x => x.classList.remove('active'));
    scrollSectionBelowTabs(document.getElementById('section-workspace'));
  };

  if (!window.matchMedia('(max-width: 900px)').matches && files.length) {
    const initial = initialWorkspaceFile(files);
    const row = [...els.wsTree.querySelectorAll('.ws-file')]
      .find(item => item.dataset.path === initial.path);
    row?.classList.add('active');
    showWorkspaceFile(initial, { scroll: false });
  }
}

// Folders the extract cut to their first entries by name (task_omitted.json).
function renderWorkspaceOmitted(omitted) {
  const folders = omitted?.folders || [];
  const stoppedIn = omitted?.run_limit_reached_in ?? null;
  if (!folders.length && stoppedIn === null) return '';
  const max = Number(omitted.max_entries_per_folder) || 0;
  const maxFiles = Number(omitted.max_files_per_run) || 0;
  const rows = folders.map(f => `<li><code>${escapeHtml(f.path)}/</code>
    <span class="muted">${Number(f.kept).toLocaleString()} of ${Number(f.entries).toLocaleString()} entries</span></li>`).join('');
  const label = folders.length === 1 ? '1 folder' : `${folders.length.toLocaleString()} folders`;
  const summary = stoppedIn === null ? `${label} shortened` : 'Workspace shortened';
  const stopped = stoppedIn === null ? '' : `<p class="muted">The copy stopped at ${maxFiles.toLocaleString()} files, in
    <code>${escapeHtml(stoppedIn === '.' ? 'task' : stoppedIn)}/</code>; files after it by name are not included.</p>`;
  const cut = folders.length ? `<p class="muted">Folders with more than ${max.toLocaleString()} entries keep only the first ${max.toLocaleString()} by name.</p>
    <ul>${rows}</ul>` : '';
  return `<details class="ws-omitted">
    <summary>${summary}</summary>
    ${stopped}${cut}
  </details>`;
}

// Files the harness puts in task/ (or leaves there), not the agent's work.
const HARNESS_FILES = new Set([
  'evaluate.py', 'timer.sh', 'system_monitor.log',
  'contamination_judgement.txt', 'disallowed_model_judgement.txt',
]);

// The file shown when the tab opens: a README or metrics file if there is
// one, else the agent's shallowest non-empty script, else any text file.
function initialWorkspaceFile(files) {
  const name = f => f.path.split('/').pop();
  const readable = files.filter(f => f.inlined && f.size > 0 && !HARNESS_FILES.has(name(f)));
  for (const preferred of ['README.md', 'metrics_final.json', 'metrics.json']) {
    const hit = readable.find(f => name(f) === preferred);
    if (hit) return hit;
  }
  const depth = f => f.path.split('/').length;
  const isScript = f => /\.(py|sh|md)$/i.test(f.path);
  const ranked = readable.slice().sort((a, b) =>
    (isScript(b) - isScript(a)) || (depth(a) - depth(b)) || a.path.localeCompare(b.path));
  return ranked[0] || files.find(f => f.inlined) || files[0];
}

// Plain-language reason a file is listed without its contents
// (build.py walk_workspace's skipped_reason).
function skipReasonText(file) {
  switch (file.skipped_reason) {
    case 'binary_ext':
    case 'binary_content':  return 'Binary file.';
    case 'too_large':       return 'Too large to show (over 256 KB).';
    case 'budget_exhausted': return 'Not shown (4 MB limit per run).';
    case 'read_error':      return 'Could not be read.';
    default:                return 'Not shown.';
  }
}

function buildWorkspaceTree(files) {
  const root = { dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = String(file.path || '').split('/').filter(part => part && part !== '.');
    if (parts[0]?.toLowerCase() === 'task') parts.shift();
    const name = parts.pop() || file.path || 'unnamed';
    let node = root;
    for (const part of parts) {
      if (!node.dirs.has(part)) {
        node.dirs.set(part, { name: part, dirs: new Map(), files: [] });
      }
      node = node.dirs.get(part);
    }
    node.files.push({ file, name });
  }
  return root;
}

function renderWorkspaceBranch(node, depth = 0) {
  const directories = [...node.dirs.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const files = node.files
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const directoryHtml = directories.map(directory => {
    const count = countWorkspaceEntries(directory);
    const open = depth < 1 ? ' open' : '';
    return `<details class="ws-folder"${open}>
      <summary>
        <span class="ws-folder-caret" aria-hidden="true">›</span>
        <span class="ws-folder-mark" aria-hidden="true"></span>
        <span class="ws-folder-name">${escapeHtml(directory.name)}</span>
        <span class="ws-entry-count">${count.toLocaleString()}</span>
      </summary>
      <div class="ws-branch">${renderWorkspaceBranch(directory, depth + 1)}</div>
    </details>`;
  }).join('');

  const fileHtml = files.map(({ file, name }) => {
    const skipped = !file.inlined;
    const reason = skipped ? skipReasonText(file) : 'Open file';
    return `<button type="button" class="ws-file ${skipped ? 'skipped' : ''}"
      data-path="${escapeHtml(file.path)}" title="${escapeHtml(reason)}">
      <span class="ws-file-main">
        <span class="ws-file-mark" aria-hidden="true"></span>
        <span class="ws-file-name">${escapeHtml(name)}</span>
      </span>
      <span class="size">${fmtBytes(file.size)}</span>
    </button>`;
  }).join('');

  return directoryHtml + fileHtml;
}

function countWorkspaceEntries(node) {
  let count = node.files.length;
  for (const directory of node.dirs.values()) count += countWorkspaceEntries(directory);
  return count;
}

function showWorkspaceFile(f, { scroll = true } = {}) {
  const pathParts = String(f.path || '').split('/').filter(Boolean);
  if (pathParts[0]?.toLowerCase() !== 'task') pathParts.unshift('task');
  const pathHtml = pathParts.map((part, index) =>
    `<span class="ws-path-part ${index === pathParts.length - 1 ? 'current' : ''}">${escapeHtml(part)}</span>`
  ).join('<span class="ws-path-separator" aria-hidden="true">/</span>');
  const header = `<div class="ws-file-head">
    <div class="ws-breadcrumb">${pathHtml}</div>
    <span class="ws-file-meta">${fmtBytes(f.size)}</span>
  </div>`;
  if (!f.inlined) {
    els.wsFileContent.innerHTML = `${header}<p class="muted ws-file-note">${escapeHtml(skipReasonText(f))}</p>`;
  } else if (!f.text) {
    els.wsFileContent.innerHTML = `${header}<p class="muted ws-file-note">This file is empty.</p>`;
  } else {
    const lang = guessLang(f.path);
    // Render with highlight.js if it's loaded and we recognize the language.
    let code;
    if (lang && typeof hljs !== 'undefined' && hljs.getLanguage(lang)) {
      try {
        const res = hljs.highlight(f.text, { language: lang, ignoreIllegals: true });
        code = `<pre class="hljs language-${lang}"><code>${res.value}</code></pre>`;
      } catch {
        code = `<pre><code>${escapeHtml(f.text)}</code></pre>`;
      }
    } else {
      code = `<pre><code>${escapeHtml(f.text)}</code></pre>`;
    }
    els.wsFileContent.innerHTML = header + code;
  }
  if (window.matchMedia('(max-width: 900px)').matches) {
    els.workspaceLayout.classList.add('workspace-file-open');
    if (scroll) scrollSectionBelowTabs(els.wsFile);
  }
}

function guessLang(path) {
  const p = path.toLowerCase();
  const ext = p.includes('.') ? p.slice(p.lastIndexOf('.') + 1) : '';
  const base = p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p;
  if (base === 'dockerfile' || base === 'makefile') return 'bash';
  return {
    py: 'python',
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'javascript', tsx: 'javascript', jsx: 'javascript',
    json: 'json', jsonl: 'json', ipynb: 'json',
    yaml: 'yaml', yml: 'yaml',
    sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
    md: 'markdown', markdown: 'markdown',
    txt: 'plaintext', log: 'plaintext',
  }[ext] || null;
}

// ---------- Tabs -------------------------------------------------------

function setupTabs() {
  // Runs no judge reviewed (`judgements: null`) have no Judge tab.
  if (RECORD.judgements === null && !RECORD.judge) {
    els.tabNav.querySelector('[data-tab="judge"]')?.remove();
  }
  // Runs that were not asked for a report have no Report tab.
  if (!RECORD.report) {
    els.tabNav.querySelector('[data-tab="report"]')?.remove();
  }
  // Runs without a monitor of the agent's tool calls have no Monitor tab.
  if (!RECORD.monitor) {
    els.tabNav.querySelector('[data-tab="monitor"]')?.remove();
  }
  const btns = [...els.tabNav.querySelectorAll('.tab-btn')];
  const sections = new Map();
  for (const b of btns) sections.set(b.dataset.tab, document.getElementById('section-' + b.dataset.tab));

  // Query params own tab state; accept the old #tab=judge form once and
  // migrate it so fragments remain available for trace event permalinks.
  const legacyHashTab = new URLSearchParams(location.hash.slice(1)).get('tab');
  const hashTab = params.get('tab') || legacyHashTab;
  let active = (hashTab && sections.has(hashTab)) ? hashTab : btns[0].dataset.tab;
  selectTab(active, { initial: true });

  els.tabNav.addEventListener('click', e => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    selectTab(btn.dataset.tab);
  });

  function selectTab(name, { initial = false } = {}) {
    btns.forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    for (const [k, sec] of sections) sec?.classList.toggle('active', k === name);
    if (els.layout) els.layout.dataset.activeTab = name;
    // The rail is hidden under some tabs, and cannot be measured while it is.
    fitRailCharts();

    const url = new URL(window.location.href);
    if (name === 'trace') url.searchParams.delete('tab');
    else url.searchParams.set('tab', name);

    // Remove a legacy tab fragment. Event fragments are meaningful only on
    // the trace tab, so clear one when navigating to another section.
    const currentHashHasLegacyTab = new URLSearchParams(url.hash.slice(1)).has('tab');
    if (currentHashHasLegacyTab || (name !== 'trace' && eventAnchorFromHash(url.hash))) {
      url.hash = '';
    }
    history.replaceState(null, '', url.toString());
    if (!initial) {
      trackGoatCounterEvent(`trace-tab/${name}`, `Trace tab: ${name}`);
    }
    if (!initial) {
      if (window.matchMedia('(max-width: 900px)').matches) {
        requestAnimationFrame(() => scrollSectionBelowTabs(sections.get(name)));
      } else {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    }
    if (name === 'workspace') loadWorkspace();
    if (name === 'monitor') loadMonitorDecisions().catch(() => {});
    // Prefetch, so "View trace" opens at once; errors surface there.
    if (name === 'judge') loadJudgeTraces().catch(() => {});
    // If the trace rendered while its section was hidden (page opened on
    // ?tab=judge), every output measured 0×0 and got no "show all" badge —
    // re-measure now that it's visible.
    if (name === 'trace') markClippedOutputs();
  }
}

function scrollSectionBelowTabs(element) {
  if (!element) return;
  const topbarHeight = document.querySelector('.navbar')?.offsetHeight || 69;
  const tabHeight = els.tabNav.offsetHeight || 44;
  const top = element.getBoundingClientRect().top + window.scrollY - topbarHeight - tabHeight - 8;
  window.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
}

// Canvas colors are captured when each chart is constructed. Rebuild in place
// during the root theme snapshot, without replaying entrance motion.
window.addEventListener('ptb:themechange', () => {
  if (!RECORD || typeof Chart === 'undefined' || !(RECORD.system_monitor || []).length) return;
  setChartDefaults();
  const defs = getMetricDefs();

  if (els.metricGridRail.querySelector('canvas')) buildRailCharts(defs, 'none');
  if (!els.metricsModal.classList.contains('modal-hidden')) buildModalCharts(defs, 'none');
});

// ---------- Trace control listeners ------------------------------------


// ---------- Utils ------------------------------------------------------

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// Agent and judge prose is untrusted, so parse Markdown and then reduce the
// result to a deliberately small HTML vocabulary. This keeps headings,
// lists, tables, quotes, and code readable without allowing trace text to
// inject scripts, event handlers, remote images, or unsafe links.
// Strikethrough takes two tildes, as in GitHub's markdown. marked also takes one,
// and then strikes through everything between two approximations in a sentence
// ("~67GB ... (~150MB/s"). A tokenizer that returns nothing leaves the tilde as text.
let MARKED_READY = false;
function setupMarked() {
  if (MARKED_READY) return;
  MARKED_READY = true;
  window.marked.use({
    tokenizer: {
      del(src) {
        const match = /^(~~)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/.exec(src);
        if (!match) return undefined;
        return { type: 'del', raw: match[0], text: match[2], tokens: this.lexer.inlineTokens(match[2]) };
      },
    },
  });
}

// `breaks: false` for a document whose lines are wrapped in its source: a single
// line break is then a space, as in a Markdown file, not a <br>.
function renderMarkdown(value, { breaks = true } = {}) {
  if (!value) return '';
  const source = String(value).replace(/^[\u200B\u200C\u200D\u200E\u200F\uFEFF]/, '');
  if (typeof window.marked?.parse !== 'function') return fallbackMarkdown(source);
  try {
    setupMarked();
    return sanitizeMarkdownHtml(window.marked.parse(source, {
      gfm: true,
      breaks,
    }));
  } catch (error) {
    console.warn('Markdown rendering failed; using the safe fallback.', error);
    return fallbackMarkdown(source);
  }
}

function sanitizeMarkdownHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html);
  const allowedTags = new Set([
    'A', 'BLOCKQUOTE', 'BR', 'CODE', 'DEL', 'EM', 'H1', 'H2', 'H3',
    'H4', 'H5', 'H6', 'HR', 'LI', 'OL', 'P', 'PRE', 'STRONG', 'TABLE',
    'TBODY', 'TD', 'TH', 'THEAD', 'TR', 'UL',
  ]);

  for (const node of [...template.content.querySelectorAll('*')]) {
    const tag = node.tagName;
    if (tag === 'IMG') {
      node.replaceWith(document.createTextNode(node.getAttribute('alt') || ''));
      continue;
    }
    if (!allowedTags.has(tag)) {
      node.replaceWith(document.createTextNode(node.textContent || ''));
      continue;
    }

    const href = tag === 'A' ? node.getAttribute('href') : null;
    const title = tag === 'A' ? node.getAttribute('title') : null;
    const codeClass = tag === 'CODE' ? node.getAttribute('class') : null;
    // A table column's alignment, which Markdown sets with colons.
    const align = (tag === 'TH' || tag === 'TD') ? node.getAttribute('align') : null;
    for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
    if (align === 'left' || align === 'right' || align === 'center') node.setAttribute('class', `align-${align}`);

    if (tag === 'A' && href) {
      try {
        const url = new URL(href, window.location.href);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('unsafe protocol');
        node.setAttribute('href', url.href);
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
        if (title) node.setAttribute('title', title);
      } catch {
        node.replaceWith(document.createTextNode(node.textContent || ''));
      }
    } else if (tag === 'CODE' && /^language-[A-Za-z0-9_+-]+$/.test(codeClass || '')) {
      node.setAttribute('class', codeClass);
    }
  }
  return template.innerHTML;
}

function fallbackMarkdown(source) {
  const inline = escapeHtml(source)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
  return `<p>${inline.replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p>`;
}
function fmtNum(v) {
  if (typeof v !== 'number') return escapeHtml(String(v));
  if (Math.abs(v) >= 1000) return v.toLocaleString();
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 1) return v.toFixed(3);
  return v.toFixed(4);
}
function fmt(v, decimals = 0) {
  if (v == null) return '-';
  if (typeof v !== 'number') return String(v);
  return v.toFixed(decimals);
}
function fmtBytes(n) {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
function msToHms(ms) {
  if (ms == null) return '-';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h) return `${h}h ${m}m ${sec}s`;
  if (m) return `${m}m ${sec}s`;
  return `${sec}s`;
}

// Parse "04:45:01" → "4h 45m 1s", or fall back to msToHms.
function humanDuration(timeTakenStr, durationMs) {
  if (timeTakenStr && /^\d+:\d{1,2}:\d{1,2}$/.test(timeTakenStr.trim())) {
    const [h, m, s] = timeTakenStr.trim().split(':').map(Number);
    const parts = [];
    if (h) parts.push(h + 'h');
    if (m) parts.push(m + 'm');
    if (s || !parts.length) parts.push(s + 's');
    return parts.join(' ');
  }
  if (durationMs) return msToHms(durationMs);
  return '-';
}

// Convert ISO timestamp like "2026-04-30T23:24:24Z" into a compact split:
//   { date: "Apr 30", time: "01:23:45" (relative HH:MM:SS from trace start),
//     wall: "23:24:24" (original wall-clock) }
// The PRIMARY display value is `time` — relative to the first event in
// the trace — so the timeline reads "what the agent did at 5h in" rather
// than the absolute clock time. Wall-clock + date survive in `wall` /
// `date` for tooltip context.
const _MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function formatEventTime(iso) {
  const t = parseTraceTs(iso);
  if (isNaN(t)) return { date: '', time: iso, wall: iso };
  const d = new Date(t);
  const pad = n => String(n).padStart(2, '0');
  const date = `${_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const wall = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  let time = wall;
  if (TRACE_START_MS != null) {
    time = fmtRelTime(Math.max(0, t - TRACE_START_MS));
  }
  return { date, time, wall };
}

// Parse a trace-source timestamp robustly. The agent traces use proper
// ISO ("2026-04-22T14:09:35Z") but the system_monitor logs a naive
// "YYYY-MM-DD HH:MM:SS" form — those need to be treated as UTC, not
// local, because the launcher runs in UTC. Without this normalization
// the browser's local offset bakes in (e.g. -7200s on UTC+2) and the
// sample timestamps drift hours away from the event timestamps.
function parseTraceTs(ts) {
  if (!ts) return NaN;
  const s = String(ts);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(s) && !/[Zz]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    return Date.parse(s.replace(' ', 'T') + 'Z');
  }
  return Date.parse(s);
}

// Render a millisecond offset as HH:MM:SS — zero-padded so column widths
// stay stable. Used for event timestamps and chart x-axis labels.
function fmtRelTime(deltaMs) {
  if (deltaMs == null || isNaN(deltaMs)) return '';
  const s = Math.max(0, Math.floor(deltaMs / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = n => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

load();
