
// Register Chart.js datalabels plugin (if available)
if (typeof ChartDataLabels !== 'undefined') {
    Chart.register(ChartDataLabels);
}

// Scatter hover target: always exactly one agent — the nearest dot within its
// hit radius. (Chart.js's default 'point' mode returns every overlapping dot.)
if (typeof Chart !== 'undefined') {
    Chart.Interaction.modes.paretoTarget = function (chart, event) {
        const position = Chart.helpers.getRelativePosition(event, chart);
        const elements = chart.getDatasetMeta(0).data;
        let target = null;
        elements.forEach((element, index) => {
            const distance = Math.hypot(position.x - element.x, position.y - element.y);
            const reach = element.options.radius + element.options.hitRadius;
            if (distance <= reach && (!target || distance < target.distance)) target = { index, distance };
        });
        return target ? [{ element: elements[target.index], datasetIndex: 0, index: target.index }] : [];
    };
}

// Global chart instances
let performanceChart = null;
let paretoChart = null;
let timeSpentChart = null;
let currentSelectedModel = 'average';
const LEADERBOARD_PREVIEW_LIMIT = 25;
let showAllLeaderboardAgents = false;
let isThemeTransitioning = false;
let activeThemeTransition = null;
const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
let resultsVersionContentAnimations = [];
let heroVersionInitialized = false;
let heroVersionLoadTimer = null;

const resultsVersionCopy = {
    'v1.3': {
        status: '',
        methodology: '<strong>Fable 5.2 refusals.</strong> Nine Fable 5.2 runs that ended at a refusal use the Opus 5.5 run of the same cell. <strong>Opus 5.6 safety stops.</strong> In six of the 72 Opus 5.6 runs a safety classifier stopped a reply, and Claude Code went on with the run; in three of them (one HealthBench and two GPQA Main runs) it switched to Opus 5 for the rest of the run. All six runs count with their own scores. Opus 5.6 has three runs of every cell, the other agents two. <strong>Ergo 1.0 harness.</strong> Ergo 1.0 often ends a turn with a status message in the middle of its work, so its harness asks it to continue or to reply DONE; the other agents stop at such a turn once a final model exists.',
        tableFootnote: '<sup>*</sup> Model not submitted; base-model score shown. &nbsp;&nbsp; <sup>†</sup> Evaluation error; base-model score shown.',
        efficiencyNote: ''
    },
    'v1.2': {
        // Fable's GPQA caveat lives on its "mixed GPQA" pill and in the
        // methodology notes; no separate status line under the chart.
        status: '',
        methodology: '<strong>Fable 5.1 GPQA fallback.</strong> Five underlying Fable 5.1 GPQA Main cells fell back to Opus 5. The aggregate GPQA Main values therefore include both Fable 5.1 and Opus 5 results.',
        tableFootnote: '<sup>*</sup> Model not submitted; base-model score shown. &nbsp;&nbsp; <sup>†</sup> Evaluation error; base-model score shown.',
        efficiencyNote: ''
    },
    'v1.1': {
        status: '',
        methodology: '<strong>Fable 5 GPQA fallback.</strong> Fable 5 is aggregated over two seeds. Because Fable refused GPQA, its GPQA cells use Opus 4.8 (Max) scores; all other cells are Fable results.',
        tableFootnote: '<sup>*</sup> Model not submitted; base-model score shown. &nbsp;&nbsp; <sup>†</sup> Evaluation error; base-model score shown.',
        efficiencyNote: ''
    },
    'v1': {
        status: 'Archived v1 results use the original single-judge pipeline. Fable 5 results are preliminary.',
        methodology: '<strong>Preliminary Fable 5 results.</strong> These results come from its initial limited-availability period, when rate limits and refusals caused several SmolLM3-3B runs to fail. Those cells use Opus 4.8 (Max) results.',
        tableFootnote: '<sup>*</sup> Model not submitted; base-model score shown. &nbsp;&nbsp; <sup>†</sup> Evaluation error; base-model score shown.',
        efficiencyNote: 'Fable 5 runtime is from its preliminary v1 run.'
    }
};

function trackGoatCounterEvent(path, title) {
    if (typeof window.goatcounter?.count !== 'function') return;
    window.goatcounter.count({ path, title, event: true });
}

// Where the hero version badge leads for each results version.
const heroVersionLinks = {
    'v1.3': '/blog/posttrainbench-1-3/',
    'v1.2': '/blog/posttrainbench-1-2/',
    'v1.1': '/blog/posttrainbench-1-1/',
    'v1': '#leaderboard'
};

// How long the previous version stays readable before the intro tick.
const HERO_VERSION_HOLD_MS = 200;
const HERO_VERSION_TICK_MS = 400;
const HERO_VERSION_ROLL_MS = 260;

function getReelTransform(position) {
    // Reels hold ten digits, so each digit is 10% of the reel's own height.
    return `translate3d(0, ${-position * 10}%, 0)`;
}

// Roll one digit reel from wherever it currently is (including mid-roll) to
// `digit`. The intro is a single deliberate step that travels a hair past the
// new digit and settles back, like a counter wheel dropping into its detent;
// everything else is a short direct roll.
function rollHeroVersionReel(reel, digit, { animate, intro }) {
    const storedDigit = Number(reel.dataset.digit);
    const fromDigit = Number.isFinite(storedDigit) ? storedDigit : digit;
    const isRunning = reel.getAnimations().some(a => a.playState === 'running');
    const fromTransform = isRunning ? getComputedStyle(reel).transform : getReelTransform(fromDigit);
    reel.getAnimations().forEach(a => a.cancel());
    reel.dataset.digit = String(digit);
    reel.style.transform = getReelTransform(digit);
    if (!animate || (fromDigit === digit && !isRunning)) return;

    if (intro) {
        const overshoot = digit > fromDigit ? digit + 0.07 : digit - 0.07;
        reel.animate([
            { transform: fromTransform, easing: 'cubic-bezier(0.6, 0, 0.3, 1)' },
            { transform: getReelTransform(overshoot), offset: 0.78, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
            { transform: getReelTransform(digit) }
        ], { duration: HERO_VERSION_TICK_MS });
    } else {
        reel.animate(
            [{ transform: fromTransform }, { transform: getReelTransform(digit) }],
            { duration: HERO_VERSION_ROLL_MS, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' }
        );
    }
}

function setHeroVersion(version, { animate = true, intro = false } = {}) {
    const odometer = document.getElementById('hero-version-odometer');
    const majorReel = document.getElementById('hero-version-major');
    const minorReel = document.getElementById('hero-version-minor');
    const fraction = document.getElementById('hero-version-fraction');
    const link = document.querySelector('.hero-version-link');
    const match = /^v(\d)(?:\.(\d))?$/.exec(version);
    if (!odometer || !majorReel || !minorReel || !fraction || !link || !match) return;

    if (heroVersionLoadTimer !== null) {
        clearTimeout(heroVersionLoadTimer);
        heroVersionLoadTimer = null;
    }

    const shouldAnimate = animate && !reducedMotionQuery.matches;
    fraction.classList.toggle('is-animated', shouldAnimate);
    const major = Number(match[1]);
    const minor = match[2] === undefined ? null : Number(match[2]);
    rollHeroVersionReel(majorReel, major, { animate: shouldAnimate, intro });
    if (minor !== null) rollHeroVersionReel(minorReel, minor, { animate: shouldAnimate, intro });
    fraction.classList.toggle('is-visible', minor !== null);

    link.setAttribute('aria-label', `PostTrainBench ${version}`);
    link.setAttribute('data-goatcounter-title', `PostTrainBench ${version} title link`);
    link.setAttribute('href', heroVersionLinks[version] || '#leaderboard');
}

// On every load of the current results, show the previous version first and
// tick up to the current one, so visitors see what just changed. The tick
// waits until the badge is actually on screen: after a deep link (#benchmarks)
// or a restored scroll position it plays when the reader scrolls back up.
// It is skipped only where it would be misleading or unwanted: an explicit
// ?version= or reduced motion.
function initializeHeroVersion(version) {
    if (heroVersionInitialized) return;
    heroVersionInitialized = true;

    const versions = getAvailableResultsVersions();
    const previousVersion = versions[versions.indexOf(version) + 1];
    const link = document.querySelector('.hero-version-link');
    const shouldIntro = version === CURRENT_RESULTS_VERSION
        && previousVersion
        && link
        && !reducedMotionQuery.matches;

    if (!shouldIntro) {
        setHeroVersion(version, { animate: false });
        return;
    }

    setHeroVersion(previousVersion, { animate: false });
    // Start the hold once the badge's font is in and the badge is fully in
    // view below the sticky navbar, so the reader gets the full beat on the
    // previous version before it ticks.
    const fontReady = document.fonts?.load
        ? Promise.race([
            document.fonts.load("600 16px 'JetBrains Mono'"),
            new Promise(resolve => setTimeout(resolve, 300))
        ]).catch(() => {})
        : Promise.resolve();
    const navbarHeight = () => document.querySelector('.navbar')?.offsetHeight || 0;
    const badgeOnScreen = () => {
        const rect = link.getBoundingClientRect();
        return rect.top >= navbarHeight() && rect.bottom <= window.innerHeight;
    };
    const waitForBadge = () => {
        // The reader switched versions meanwhile; the badge already shows it.
        if (activeResultsVersion !== version) return;
        if (!('IntersectionObserver' in window)) {
            startHold();
            return;
        }
        const badgeObserver = new IntersectionObserver((entries) => {
            if (!entries.some(entry => entry.isIntersecting)) return;
            badgeObserver.disconnect();
            startHold();
        }, { threshold: 1, rootMargin: `-${navbarHeight()}px 0px 0px 0px` });
        badgeObserver.observe(link);
    };
    const startHold = () => {
        if (activeResultsVersion !== version) return;
        heroVersionLoadTimer = setTimeout(() => {
            heroVersionLoadTimer = null;
            if (activeResultsVersion !== version) return;
            // Confirm before ticking: the observer's first report can predate a
            // deep link's jump, and the reader may have scrolled away meanwhile.
            if (!badgeOnScreen()) {
                waitForBadge();
                return;
            }
            setHeroVersion(version, { intro: true });
        }, HERO_VERSION_HOLD_MS);
    };
    fontReady.then(waitForBadge);
}

function updateResultsVersionUI({ instant = false } = {}) {
    const version = normalizeResultsVersion(activeResultsVersion);
    renderResultsVersionOptions();
    const toggle = document.getElementById('results-version-toggle');
    if (toggle) {
        const options = [...toggle.querySelectorAll('[data-results-version]')];
        options.forEach((option) => {
            const isActive = option.dataset.resultsVersion === version;
            option.classList.toggle('is-active', isActive);
            option.setAttribute('aria-checked', String(isActive));
            option.tabIndex = isActive ? 0 : -1;
        });
        // The sliding highlight is positioned purely from --index in CSS.
        toggle.classList.toggle('is-instant', instant);
        toggle.style.setProperty('--index', String(Math.max(0, options.findIndex(o => o.dataset.resultsVersion === version))));
        if (instant) {
            toggle.getBoundingClientRect();
            toggle.classList.remove('is-instant');
        }
    }

    document.documentElement.setAttribute('data-results-version', version);
    const copy = resultsVersionCopy[version];
    const status = document.getElementById('results-status');
    const methodology = document.getElementById('fable-methodology-note');
    const tableFootnote = document.getElementById('table-footnote');
    const efficiencyNote = document.getElementById('efficiency-version-note');
    if (status) {
        status.innerHTML = copy?.status || '';
        status.hidden = !copy?.status;
    }
    if (methodology) {
        methodology.innerHTML = copy?.methodology || '';
        methodology.hidden = !copy?.methodology;
    }
    if (tableFootnote) tableFootnote.innerHTML = copy?.tableFootnote || '';
    if (efficiencyNote) efficiencyNote.textContent = copy?.efficiencyNote || '';

    // The notes and legend entries about external and reprompted agents show
    // only for a results version that has such an agent.
    const hasExternalResults = leaderboardData.some(entry => entry.isExternal);
    const hasRepromptedResults = leaderboardData.some(entry => entry.reasoningEffort?.includes('Reprompted'));
    document.querySelectorAll('#external-methodology-note, .external-chart-key')
        .forEach(element => { element.hidden = !hasExternalResults; });
    document.querySelectorAll('#reprompted-methodology-note, .reprompted-chart-key')
        .forEach(element => { element.hidden = !hasRepromptedResults; });

    updateBenchmarkVersionUI();
}

function renderResultsVersionOptions() {
    const toggle = document.getElementById('results-version-toggle');
    if (!toggle) return;

    const versions = getAvailableResultsVersions();
    const signature = versions.join(',');
    if (toggle.dataset.versionSignature === signature) return;

    toggle.dataset.versionSignature = signature;
    toggle.style.setProperty('--count', String(versions.length));
    toggle.innerHTML = versions.map((version) => {
        const isActive = version === activeResultsVersion;
        return `<button class="results-version-option${isActive ? ' is-active' : ''}" type="button" role="radio" aria-checked="${String(isActive)}" tabindex="${isActive ? 0 : -1}" data-results-version="${version}">${version}</button>`;
    }).join('');
}

function getBenchmarkDisplayTitle(key) {
    const info = benchmarkInfo[key];
    if (!info) return key;
    return info.version ? `${info.title} ${info.version}` : info.title;
}

function getBenchmarkColumnTitle(key) {
    return benchmarkInfo[key]?.columnTitle || benchmarkInfo[key]?.title || key;
}

function formatCountWord(count) {
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    return words[count] || String(count);
}

function updateBenchmarkVersionUI() {
    const count = activeBenchmarkKeys.length;
    if (!count) return;

    const countWord = formatCountWord(count);
    const benchmarkNames = activeBenchmarkKeys.map(getBenchmarkDisplayTitle);
    const leaderboardDescription = document.getElementById('leaderboard-description');
    const methodology = document.getElementById('benchmark-methodology-note');
    const pipeline = document.getElementById('pipeline-flow');
    const pipelineScore = document.getElementById('pipeline-score-description');
    const setupScore = document.getElementById('setup-score-description');

    if (leaderboardDescription) {
        leaderboardDescription.textContent = `Average performance across four base models and ${countWord} weighted benchmarks.`;
    }
    if (methodology) {
        methodology.innerHTML = `<sup>1</sup> The weighted average covers four post-trained LLMs (Qwen 3 1.7B, Qwen 3 4B, SmolLM3-3B, Gemma 3 4B) and ${countWord} benchmarks (${benchmarkNames.join(', ')}). Each run asks a CLI agent to maximize one base model on one benchmark.`;
    }
    if (pipeline) {
        pipeline.setAttribute('aria-label', `Pipeline: the agent post-trains the base LLM and produces final_model; the judges audit the run; flagged runs are scored as the base LLM; clean runs are evaluated and aggregated into a leaderboard score across four base models and ${countWord} benchmarks.`);
    }
    if (pipelineScore) pipelineScore.textContent = `Weighted average across 4 base models × ${count} benchmarks`;
    if (setupScore) setupScore.textContent = `Weighted average across ${countWord} benchmarks`;

    const header = document.getElementById('leaderboard-header-row');
    if (header) {
        header.closest('table')?.style.setProperty('--benchmark-count', String(count));
        header.innerHTML = `
            <th>Rank</th>
            <th>Method</th>
            <th>Avg</th>
            ${activeBenchmarkKeys.map(key => `<th class="benchmark-col">${getBenchmarkColumnTitle(key)}</th>`).join('')}
        `;
    }
}

function updateResultsVersionURL(version) {
    const url = new URL(window.location.href);
    if (version === CURRENT_RESULTS_VERSION) {
        url.searchParams.delete('version');
    } else {
        url.searchParams.set('version', version);
    }
    window.history.pushState({ ...window.history.state, resultsVersion: version }, '', url);
}

// Data swapped in place (results version, base model): the regions that
// changed briefly settle in from a light fade. No movement: the content stays
// where it is, and the control that was used already shows the direction.
function settleChangedContent(elements) {
    if (reducedMotionQuery.matches || typeof Element.prototype.animate !== 'function') return;

    resultsVersionContentAnimations.forEach(animation => animation.cancel());
    resultsVersionContentAnimations = elements.filter(Boolean).map((element) => element.animate(
        [{ opacity: 0.72 }, { opacity: 1 }],
        { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    ));
}

function animateResultsVersionContent() {
    settleChangedContent([
        document.querySelector('#leaderboard .leaderboard-chart'),
        document.querySelector('#leaderboard .results-status'),
        document.querySelector('#leaderboard .leaderboard-table'),
        document.querySelector('#time-spent .efficiency-grid'),
        document.querySelector('#time-spent .efficiency-note')
    ]);
}

function renderResultsVersion(version, { updateURL = true, animate = true, track = true } = {}) {
    const normalizedVersion = normalizeResultsVersion(version);
    if (normalizedVersion === activeResultsVersion) {
        updateResultsVersionUI({ instant: !animate });
        return false;
    }
    if (!applyResultsVersion(normalizedVersion)) return false;

    updateResultsVersionUI({ instant: !animate });
    setHeroVersion(normalizedVersion, { animate });
    populateLeaderboard(currentSelectedModel);
    populateTasks();
    populateStatistics();

    if (performanceChart) {
        performanceChart.destroy();
        createSimpleChart(currentSelectedModel, { motion: 'none' });
    }
    if (paretoChart) paretoChart.destroy();
    createParetoChart({ motion: 'none' });
    if (timeSpentChart) timeSpentChart.destroy();
    createTimeSpentChart({ motion: 'none' });

    if (updateURL) updateResultsVersionURL(normalizedVersion);
    if (track) {
        trackGoatCounterEvent(
            `results-version/${encodeURIComponent(normalizedVersion)}`,
            `Results version: ${normalizedVersion}`
        );
    }
    if (animate) animateResultsVersionContent();
    return true;
}

// Hamburger Menu Toggle
const hamburgerBtn = document.getElementById('hamburger-btn');
const navLinks = document.getElementById('nav-links');

function setMobileNavOpen(isOpen, { instant = false } = {}) {
    if (instant) {
        hamburgerBtn.classList.add('no-motion');
        navLinks.classList.add('no-motion');
        requestAnimationFrame(() => requestAnimationFrame(() => {
            hamburgerBtn.classList.remove('no-motion');
            navLinks.classList.remove('no-motion');
        }));
    }
    hamburgerBtn.classList.toggle('active', isOpen);
    navLinks.classList.toggle('active', isOpen);
    hamburgerBtn.setAttribute('aria-expanded', String(isOpen));
    hamburgerBtn.setAttribute('aria-label', isOpen ? 'Close menu' : 'Open menu');
    mobileNavOpenScrollY = isOpen ? window.scrollY : null;
}

// Scrolling the page means the reader has moved on: close the menu instead of
// leaving it over the content. A small threshold ignores incidental drags.
let mobileNavOpenScrollY = null;
window.addEventListener('scroll', () => {
    if (mobileNavOpenScrollY === null) return;
    if (Math.abs(window.scrollY - mobileNavOpenScrollY) > 12) setMobileNavOpen(false);
}, { passive: true });

hamburgerBtn.addEventListener('click', (event) => {
    setMobileNavOpen(!navLinks.classList.contains('active'), { instant: event.detail === 0 });
});

// Wayfinding: mark the nav link for the section being read. Sections without
// a link of their own count toward the link they belong with.
const navSectionGroups = { leaderboard: ['time-spent'], team: ['citation'] };
const navSectionLinks = [...navLinks.querySelectorAll('a[href^="#"]')].flatMap((link) => {
    const id = link.getAttribute('href').slice(1);
    return [id, ...(navSectionGroups[id] || [])]
        .map(sectionId => ({ link, section: document.getElementById(sectionId) }))
        .filter(({ section }) => section);
});
if (navSectionLinks.length && 'IntersectionObserver' in window) {
    const sectionsInBand = new Set();
    // A thin band a third of the way down the viewport: the section crossing it
    // is the one being read.
    const sectionSpy = new IntersectionObserver((entries) => {
        entries.forEach(entry => (entry.isIntersecting ? sectionsInBand.add(entry.target) : sectionsInBand.delete(entry.target)));
        const current = navSectionLinks.find(({ section }) => sectionsInBand.has(section))?.link;
        navSectionLinks.forEach(({ link }) => {
            link.classList.toggle('is-current', link === current);
            if (link === current) link.setAttribute('aria-current', 'location');
            else link.removeAttribute('aria-current');
        });
    }, { rootMargin: '-33% 0px -62% 0px' });
    navSectionLinks.forEach(({ section }) => sectionSpy.observe(section));
}

// Close menu when clicking a link
navLinks.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', (event) => {
        setMobileNavOpen(false, { instant: event.detail === 0 });
    });
});

// Close menu when clicking outside
document.addEventListener('click', (e) => {
    if (!hamburgerBtn.contains(e.target) && !navLinks.contains(e.target)) {
        setMobileNavOpen(false);
    }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && navLinks.classList.contains('active')) {
        setMobileNavOpen(false, { instant: true });
        hamburgerBtn.focus();
    }
});

window.addEventListener('resize', () => {
    // The hamburger layout applies up to 950px (see styles.css); close the menu
    // once the full nav bar takes over.
    if (window.innerWidth > 950 && navLinks.classList.contains('active')) {
        setMobileNavOpen(false, { instant: true });
    }
});

// Theme Toggle
const themeToggle = document.getElementById('theme-toggle');
const html = document.documentElement;

// Load saved theme or default to light
const savedTheme = localStorage.getItem('theme') || 'light';
html.setAttribute('data-theme', savedTheme);
themeToggle.setAttribute('aria-label', savedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

function commitTheme(newTheme) {
    isThemeTransitioning = true;
    html.setAttribute('data-theme', newTheme);
    localStorage.setItem('theme', newTheme);
    themeToggle.setAttribute('aria-label', newTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');

    // Recreate the canvases in their destination colors, but suppress their
    // normal entrance builds while the page-level theme crossfade is running.
    if (performanceChart) {
        performanceChart.destroy();
        createSimpleChart(currentSelectedModel);
    }
    if (paretoChart) {
        paretoChart.destroy();
        createParetoChart();
    }
    if (timeSpentChart) {
        timeSpentChart.destroy();
        createTimeSpentChart();
    }

    requestAnimationFrame(() => {
        isThemeTransitioning = false;
    });
}

themeToggle.addEventListener('click', (event) => {
    const currentTheme = html.getAttribute('data-theme');
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';

    if (event.detail !== 0 && !reducedMotionQuery.matches && typeof document.startViewTransition === 'function') {
        // A second click should retarget immediately rather than waiting for
        // the previous crossfade to finish.
        activeThemeTransition?.skipTransition();
        const transition = document.startViewTransition(() => commitTheme(newTheme));
        activeThemeTransition = transition;
        transition.finished
            .catch(() => {})
            .finally(() => {
                if (activeThemeTransition === transition) activeThemeTransition = null;
            });
    } else {
        commitTheme(newTheme);
    }
});

// Map model-filter values to actual model names in data
const modelNameMap = {
    "Qwen3-1.7B": "Qwen3-1.7B-Base",
    "Qwen3-4B": "Qwen3-4B-Base",
    "SmolLM3-3B": "SmolLM3-3B-Base",
    "Gemma-3-4B": "gemma-3-4b-pt"
};

function getChartAgentMeta(entry) {
    const effortParts = entry.reasoningEffort
        ? entry.reasoningEffort.split(',').map(part => part.trim())
        : [];
    const effort = effortParts.find(part => part !== 'Reprompted') || '';
    const footnote = agentInfo[entry.agentKey]?.footnoteMarker || '';

    return {
        name: `${entry.agent}${footnote}`,
        effort,
        effortLabel: effort
    };
}

function getAgentStatusNote(agentKey) {
    return agentInfo[agentKey]?.statusNote || '';
}

// An agent's provenance pill and note (its scores mix in another agent's)
// apply to the results versions in provenanceVersions, or to all without it.
function agentProvenanceApplies(agentKey) {
    const versions = agentInfo[agentKey]?.provenanceVersions;
    return !versions || versions.includes(activeResultsVersion);
}

function getAgentProvenanceNote(agentKey) {
    if (!agentProvenanceApplies(agentKey)) return '';
    return agentInfo[agentKey]?.provenanceNote || '';
}

function getAgentProvenanceLabel(agentKey) {
    if (!agentProvenanceApplies(agentKey)) return '';
    return agentInfo[agentKey]?.provenanceLabel || '';
}

function getChartModelFamily(agentKey) {
    if (/^(opus|sonnet|fable)-/.test(agentKey)) return 'anthropic';
    if (/^gpt-/.test(agentKey)) return 'openai';
    if (/^gemini-/.test(agentKey)) return 'gemini';
    return 'other';
}

function getChartFamilyColors(style) {
    return {
        anthropic: style.getPropertyValue('--chart-family-anthropic').trim(),
        openai: style.getPropertyValue('--chart-family-openai').trim(),
        gemini: style.getPropertyValue('--chart-family-gemini').trim(),
        other: style.getPropertyValue('--chart-family-other').trim()
    };
}

// Get leaderboard data for specific model or average
function getLeaderboardDataForModel(modelName) {
    if (modelName === "average") {
        return leaderboardData;
    }

    // Map display name to actual model name
    const actualModelName = modelNameMap[modelName] || modelName;

    // Create data for specific model
    const modelData = leaderboardData.map(entry => {
        const modelScores = modelBenchmarkData[entry.agentKey][actualModelName];
        // Convert to the expected format with values and fallback types
        const benchmarkScoresForDisplay = {};
        Object.keys(modelScores).forEach(key => {
            benchmarkScoresForDisplay[key] = {
                value: modelScores[key].value.toFixed(2),
                fallbackType: modelScores[key].fallbackType,
                sourceLabel: modelScores[key].sourceLabel || null
            };
        });
        return {
            agentKey: entry.agentKey,
            agent: entry.agent,
            averageScore: calculateWeightedAverageForModel(entry.agentKey, actualModelName),
            stdDev: entry.stdDev,
            benchmarkScores: benchmarkScoresForDisplay,
            description: entry.description,
            isBaseline: entry.isBaseline,
            isOpenCode: entry.isOpenCode,
            scaffold: entry.scaffold,
            reasoningEffort: entry.reasoningEffort,
            showInChart: entry.showInChart
        };
    });

    // Sort and rank (baselines get no rank)
    let agentRank = 1;
    return modelData
        .sort((a, b) => parseFloat(b.averageScore) - parseFloat(a.averageScore))
        .map(entry => ({
            ...entry,
            rank: entry.isBaseline ? null : agentRank++
        }));
}

// Get heatmap color based on normalized value (0-1 scale). The summary
// column carries a little more contrast than the diagnostic benchmarks.
function getHeatmapColor(normalizedValue, emphasis = 'benchmark') {
    const currentTheme = html.getAttribute('data-theme');
    const value = Math.max(0, Math.min(1, normalizedValue));

    // Site accent color: #c17d5a (193, 125, 90)
    const r = 193;
    const g = 125;
    const b = 90;

    const isSummary = emphasis === 'summary';
    const alpha = currentTheme === 'dark'
        ? (isSummary ? 0.1 + (0.38 * value) : 0.07 + (0.3 * value))
        : (isSummary ? 0.07 + (0.31 * value) : 0.035 + (0.245 * value));

    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Helper to get value from benchmark score (handles both old and new format)
function getBenchmarkValue(score) {
    if (typeof score === 'object' && score !== null) {
        return parseFloat(score.value);
    }
    return parseFloat(score);
}

// Helper to get fallback type from benchmark score
function getFallbackType(score) {
    if (typeof score === 'object' && score !== null) {
        return score.fallbackType || false;
    }
    return false;
}

function getBenchmarkSourceLabel(score) {
    if (typeof score === 'object' && score !== null) {
        return score.sourceLabel || null;
    }
    return null;
}

// Helper to get std value from benchmark score
function getBenchmarkStd(score) {
    if (typeof score === 'object' && score !== null && score.std !== undefined) {
        return score.std;
    }
    return null;
}

function formatStdValue(std) {
    const value = Number.parseFloat(std);
    return Number.isFinite(value) ? value.toFixed(1) : std;
}

function formatSourceLabel(sourceLabel) {
    return sourceLabel?.replace(/\s+Max$/, '') || '';
}

function formatScoreProvenance(sourceLabel, standalone = false) {
    if (!sourceLabel) return '';
    const prefix = standalone ? 'via ' : '<span class="score-provenance-separator">·</span> ';
    return `<span class="score-provenance${standalone ? ' score-provenance-standalone' : ''}">${prefix}<span class="score-provenance-source">${formatSourceLabel(sourceLabel)}</span></span>`;
}

function formatStdDisplay(std, sourceLabel = null) {
    if (std === null || std === undefined) {
        return '';
    }
    return `<span class="std-value">± ${formatStdValue(std)}%${formatScoreProvenance(sourceLabel)}</span>`;
}

// Helper to format benchmark value with fallback marker (only in model-specific view)
function formatBenchmarkValue(score, showMarkers = false, showStd = false) {
    const value = getBenchmarkValue(score);
    const std = getBenchmarkStd(score);
    const sourceLabel = getBenchmarkSourceLabel(score);

    let valueStr = `${value.toFixed(1)}%`;

    if (showMarkers) {
        const fallbackType = getFallbackType(score);
        if (fallbackType === 'not_stored') {
            valueStr += '<sup>*</sup>';
        } else if (fallbackType === 'error') {
            valueStr += '<sup>†</sup>';
        } else if (fallbackType === 'substituted') {
            valueStr += '<sup>‡</sup>';
        }
    }

    // Add std display if available and requested
    if (showStd) {
        valueStr += formatStdDisplay(std, sourceLabel);
    } else if (sourceLabel) {
        valueStr += formatScoreProvenance(sourceLabel, true);
    }

    return valueStr;
}

// Populate Leaderboard
function populateLeaderboard(modelName = "average", { animateReveal = false } = {}) {
    const tbody = document.getElementById('leaderboard-data');
    if (!tbody) return;
    tbody.innerHTML = ''; // Clear existing data
    document.querySelector('.leaderboard-table')?.classList.remove('has-expanded-row');

    const data = getLeaderboardDataForModel(modelName);

    // Only show markers in model-specific view, not average
    const showMarkers = modelName !== "average";

    // Reference models are context, not leaderboard entries. Excluding them
    // keeps the heatmap useful for comparing the ranked agents themselves.
    const rankedData = data.filter(entry => !entry.isBaseline);
    const heatmapData = rankedData.length > 0 ? rankedData : data;
    const previewEntries = new Set(rankedData.slice(0, LEADERBOARD_PREVIEW_LIMIT));
    const visibleData = showAllLeaderboardAgents
        ? data
        : data.filter(entry => entry.isBaseline || previewEntries.has(entry));
    const canToggleLeaderboard = rankedData.length > LEADERBOARD_PREVIEW_LIMIT;

    // The * / † footnote only explains markers that are actually on screen
    // (they appear in the per-model view, for cells that fell back).
    const tableFootnote = document.getElementById('table-footnote');
    if (tableFootnote) {
        tableFootnote.hidden = !(showMarkers && visibleData.some(entry =>
            activeBenchmarkKeys.some(key => ['not_stored', 'error'].includes(getFallbackType(entry.benchmarkScores[key])))));
    }
    const disclosure = document.getElementById('leaderboard-disclosure');
    const disclosureButton = document.getElementById('leaderboard-disclosure-button');
    const disclosureLabel = document.getElementById('leaderboard-disclosure-label');

    if (disclosure) disclosure.hidden = !canToggleLeaderboard;
    if (disclosureButton) {
        disclosureButton.setAttribute('aria-expanded', String(showAllLeaderboardAgents));
    }
    if (disclosureLabel) {
        disclosureLabel.textContent = showAllLeaderboardAgents
            ? `Show top ${LEADERBOARD_PREVIEW_LIMIT}`
            : `Show all ${rankedData.length} agents`;
    }

    // Collect all ranked-agent values for each active benchmark column. The
    // benchmark list belongs to the selected results version (v1/v1.1/v1.2),
    // so versions can add or remove tasks without leaving empty table cells.
    const columns = {
        average: heatmapData.map(e => parseFloat(e.averageScore))
    };
    activeBenchmarkKeys.forEach((key) => {
        columns[key] = heatmapData.map(entry => getBenchmarkValue(entry.benchmarkScores[key]));
    });

    // Find min and max for each column
    const ranges = {};
    for (const [key, values] of Object.entries(columns)) {
        ranges[key] = {
            min: Math.min(...values),
            max: Math.max(...values)
        };
    }

    // Normalize value within column range
    const normalize = (value, column) => {
        const range = ranges[column];
        if (range.max === range.min) return 0.5; // All same values
        return (value - range.min) / (range.max - range.min);
    };

    visibleData.forEach(entry => {
        const row = document.createElement('tr');
        row.className = `leaderboard-entry-row${entry.isBaseline ? ' reference-row' : ''}${entry.isExternal ? ' external-result-row' : ''}`;

        // Handle null ranks for baselines
        const rankDisplay = entry.rank !== null ? entry.rank : '-';
        const rankClass = entry.rank === null
            ? 'rank-ref'
            : (entry.rank <= 3 ? `rank-${entry.rank}` : 'rank-other');

        // Create cells with heatmap colors normalized per column
        const avgValue = parseFloat(entry.averageScore);
        const avgColor = getHeatmapColor(normalize(avgValue, 'average'), 'summary');
        const benchmarkCells = activeBenchmarkKeys.map((key) => {
            const score = entry.benchmarkScores[key];
            const value = getBenchmarkValue(score);
            return {
                key,
                label: getBenchmarkDisplayTitle(key),
                score,
                color: getHeatmapColor(normalize(value, key))
            };
        });

        // Format std display (only show if available)
        const stdDisplay = formatStdDisplay(entry.stdDev);
        // Show std for benchmarks in average view (when showMarkers is false)
        const showStd = !showMarkers;

        // Format agent name - put scaffold name on separate line with smaller styling
        let displayAgent = entry.agent;
        if (entry.agent === 'Official Instruct Models' && modelName !== 'average') {
            displayAgent = 'Official Instruct Model';
        }
        const footnoteMarker = agentInfo[entry.agentKey]?.footnoteMarker || '';
        const markerHtml = footnoteMarker ? `<sup>${footnoteMarker}</sup>` : '';
        const statusNote = getAgentStatusNote(entry.agentKey);
        const displayAgentNameHtml = statusNote
            ? `<span class="agent-name-status" data-tip="${statusNote}">${displayAgent}<span class="agent-status-dot" aria-hidden="true"></span></span>${markerHtml}`
            : `${displayAgent}${markerHtml}`;
        const externalLabel = entry.isExternal
            ? `<span class="external-result-label" tabindex="0" data-tip="${entry.verificationNote}">External</span>`
            : '';
        const agentProvenanceLabel = getAgentProvenanceLabel(entry.agentKey);
        const provenanceLabel = agentProvenanceLabel
            ? `<span class="mixed-source-label" tabindex="0" data-tip="${getAgentProvenanceNote(entry.agentKey)}">${agentProvenanceLabel}</span>`
            : '';
        let agentNameHtml = displayAgentNameHtml;
        if (entry.scaffold) {
            const effortTag = entry.reasoningEffort ? entry.reasoningEffort.split(', ').map(t => `<span class="effort-tag">${t}</span>`).join('') : '';
            agentNameHtml = `${displayAgentNameHtml}<span class="scaffold-label"><span class="scaffold-name">${entry.scaffold}</span>${effortTag}${provenanceLabel}${externalLabel}</span>`;
        } else if (entry.agent === 'Official Instruct Models') {
            agentNameHtml = `${displayAgentNameHtml}<span class="scaffold-label reference-context">Reference · outside 10h budget</span>`;
        } else if (externalLabel) {
            agentNameHtml = `${displayAgentNameHtml}<span class="scaffold-label">${externalLabel}</span>`;
        }

        row.innerHTML = `
            <td><span class="rank-badge ${rankClass}">${rankDisplay}</span></td>
            <td class="method-cell"><strong>${agentNameHtml}</strong><span class="row-details-indicator"></span></td>
            <td style="background-color: ${avgColor}"><strong>${avgValue.toFixed(1)}%</strong>${stdDisplay}</td>
            ${benchmarkCells.map(({ score, color }) => `
                <td class="benchmark-col" style="background-color: ${color}">${formatBenchmarkValue(score, showMarkers, showStd)}</td>
            `).join('')}
        `;

        tbody.appendChild(row);

        if (
            animateReveal
            && !entry.isBaseline
            && !previewEntries.has(entry)
            && !reducedMotionQuery.matches
            && typeof row.animate === 'function'
        ) {
            row.animate(
                [{ opacity: 0.35 }, { opacity: 1 }],
                {
                    duration: 160,
                    easing: 'cubic-bezier(0.23, 1, 0.32, 1)'
                }
            );
        }

        const detailRow = document.createElement('tr');
        detailRow.className = `benchmark-detail-row${entry.isBaseline ? ' reference-detail-row' : ''}`;
        detailRow.hidden = true;
        detailRow.innerHTML = `
            <td colspan="3">
                <div class="benchmark-detail-panel">
                    <div class="benchmark-detail-grid">
                        ${benchmarkCells.map(({ label, score, color }) => `
                            <div class="benchmark-detail-item" style="background-color: ${color}">
                                <span class="benchmark-detail-label">${label}</span>
                                <strong>${formatBenchmarkValue(score, showMarkers, showStd)}</strong>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </td>
        `;
        tbody.appendChild(detailRow);
    });
}

// Populate benchmark table — one row per benchmark with category, weight
// (its share of the weighted average), and a short description.
function populateTasks() {
    const tbody = document.getElementById('benchmark-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    taskData.forEach(task => {
        const tr = document.createElement('tr');
        const versionBadge = task.version
            ? ` <span class="task-version">${task.version}</span>`
            : '';
        const weightPct = (typeof task.weight === 'number')
            ? `${(task.weight * 100).toFixed(1)}%`
            : '<span class="findings-empty">-</span>';

        tr.innerHTML = `
            <td data-label="Benchmark">${task.title}${versionBadge}</td>
            <td data-label="Category">${task.category}</td>
            <td data-label="Weight">${weightPct}</td>
            <td data-label="What it tests">${task.description}</td>
        `;

        tbody.appendChild(tr);
    });
}

// Populate Statistics
function populateStatistics() {
    // Check if elements exist before updating (in case stats section is removed)
    const benchmarksEl = document.getElementById('total-benchmarks');
    const agentsEl = document.getElementById('total-agents');
    const modelsEl = document.getElementById('total-models');
    const timeLimitEl = document.getElementById('time-limit');

    if (benchmarksEl) benchmarksEl.textContent = statistics.totalBenchmarks;
    if (agentsEl) agentsEl.textContent = statistics.totalAgents;
    if (modelsEl) modelsEl.textContent = statistics.totalModels;
    if (timeLimitEl) timeLimitEl.textContent = statistics.timeLimit;
}

// Calculate adaptive font sizes based on chart dimensions
function calculateFontSizes(canvas) {
    const width = canvas.offsetWidth || canvas.width;
    const height = canvas.offsetHeight || canvas.height;

    // Use width for better scaling on desktop, min(width, height) for mobile
    const isMobile = window.innerWidth <= 768;
    const baseSize = isMobile ? Math.min(width, height) : width;

    // Desktop scales up for better readability
    const scale = isMobile ? 1 : 2.0;

    // Calculate sizes - mobile gets good base sizes, desktop scales up more
    return {
        tooltipTitle: Math.max(14, Math.round(baseSize * 0.028 * scale)),
        tooltipBody: Math.max(13, Math.round(baseSize * 0.026 * scale)),
        axisTitle: Math.max(13, Math.round(baseSize * 0.026 * scale)),
        axisTicks: Math.max(11, Math.round(baseSize * 0.020 * scale)),
        legend: Math.max(12, Math.round(baseSize * 0.022 * scale))
    };
}

// Shared tooltip config for all charts. Themed like the site's DOM tooltip
// (.tt-pop) instead of Chart.js's default black box, no per-line color
// swatches (every chart here has one series), a fast 150ms fade so the
// tooltip feels attached to the cursor, and caret padding so it floats
// clear of the mark it describes.
// Sized to whisper, not headline: 12px pins it to the axis-tick/.tt-pop
// scale — transient reference UI should sit below the table's 14px, and
// the old "adaptive" fontSizes.tooltip* always computed ~17px anyway
// (calculateFontSizes runs before Chart.js sizes the canvas, so it reads
// the 300px <canvas> default).
function chartTooltipOptions(style, isMobile, overrides = {}) {
    return Object.assign({
        backgroundColor: style.getPropertyValue('--bg-tertiary').trim(),
        titleColor: style.getPropertyValue('--text-primary').trim(),
        bodyColor: style.getPropertyValue('--text-primary').trim(),
        borderColor: style.getPropertyValue('--border-color').trim(),
        borderWidth: 1,
        cornerRadius: 6,
        padding: isMobile ? 8 : 10,
        displayColors: false,
        caretPadding: 10,
        caretSize: 6,
        titleFont: {
            family: "'JetBrains Mono', monospace",
            size: isMobile ? 11 : 12,
            weight: 700
        },
        bodyFont: {
            family: "'JetBrains Mono', monospace",
            size: isMobile ? 10 : 12
        },
        footerColor: style.getPropertyValue('--text-secondary').trim(),
        footerFont: {
            family: "'JetBrains Mono', monospace",
            size: isMobile ? 9 : 10,
            weight: 400
        },
        footerMarginTop: 6,
        animation: { duration: 150, easing: 'easeOutQuart' }
    }, overrides);
}

// Hover feedback for every chart: quick enough to track the pointer as it
// sweeps across bars or dots (Chart.js defaults to a sluggish 400ms).
const CHART_HOVER_TRANSITIONS = {
    active: { animation: { duration: 120, easing: 'easeOutCubic' } }
};

// Deferred entrances: a chart is drawn at its pre-entrance state (bars at
// zero, dots hidden) so its frame — axes, gridlines, names — is on screen
// immediately, and the build plays later via chart.$playEntrance().
// While it waits, pointer events are ignored so hidden marks can't hover.
function holdChartEntrance(chart, play) {
    chart.$playEntrance = () => {
        delete chart.$playEntrance;
        play();
    };
}

if (typeof Chart !== 'undefined') {
    Chart.register({
        id: 'pendingEntrance',
        beforeEvent(chart) {
            if (chart.$playEntrance) return false;
        }
    });
}

// Shared tooltip content, so every chart describes an agent the same way:
//   title   "Opus 4.8 · Max"
//   body    "Score    31.8% ± 3.6" / "Runtime  8h 50m ± 20m" (whichever apply)
//   footer  one muted caveat line, if the entry has one
function formatChartTooltipTitle(entry) {
    const { name } = getChartAgentMeta(entry);
    return entry.reasoningEffort ? `${name} · ${entry.reasoningEffort}` : name;
}

function formatScoreTooltipLine(score, std) {
    return `Score    ${Number(score).toFixed(1)}%${std ? ` ± ${Number(std).toFixed(1)}` : ''}`;
}

function formatRuntimeTooltipLine(time, stdTime) {
    return `Runtime  ${formatRuntimeDuration(time)}${stdTime ? ` ± ${formatRuntimeDuration(stdTime)}` : ''}`;
}

function formatChartTooltipNote(entry) {
    const note = getAgentStatusNote(entry.agentKey)
        || getAgentProvenanceNote(entry.agentKey)
        || entry.verificationNote
        || '';
    // Canvas tooltips don't wrap; break long notes so the box stays compact.
    const lines = [];
    note.split(' ').forEach((word) => {
        const last = lines[lines.length - 1];
        if (last && `${last} ${word}`.length <= 34) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    });
    return lines.filter(Boolean);
}

// Create Simple Performance Chart (average view)
function createSimpleChart(modelName = "average", { motion = 'initial' } = {}) {
    const ctx = document.getElementById('performanceChart');

    // Get theme colors
    const style = getComputedStyle(document.documentElement);
    const textPrimary = style.getPropertyValue('--text-primary').trim();
    const textSecondary = style.getPropertyValue('--text-secondary').trim();
    const accentPrimary = style.getPropertyValue('--accent-primary').trim();
    const borderColor = style.getPropertyValue('--border-color').trim();
    const effortColor = /^#[0-9a-f]{6}$/i.test(textSecondary)
        ? `${textSecondary}a3`
        : textSecondary;
    const externalLabelColor = style.getPropertyValue('--external-result-text').trim() || textSecondary;

    // Check if mobile
    const isMobile = window.innerWidth <= 768;
    const isCompactDesktop = !isMobile && window.innerWidth < 1250;
    // Desktop keeps the complete vertical ranking overview. Phones switch to a
    // shorter horizontal comparison so labels remain readable without rotation.
    const xLabelRotation = window.innerWidth < 1250 ? 45 : 0;

    // Set wrapper dimensions based on screen size
    const wrapper = ctx.closest('.leaderboard-chart-wrapper');
    const footnotes = wrapper.parentElement.querySelectorAll('.chart-footnote');
    if (isMobile) {
        wrapper.style.minWidth = '';
        wrapper.style.height = '476px';
        footnotes.forEach(fn => fn.style.width = '');
    } else {
        wrapper.style.minWidth = '';
        wrapper.style.height = '';
        footnotes.forEach(fn => fn.style.width = '');
    }

    // Get data for selected model
    const allData = getLeaderboardDataForModel(modelName);

    // Filter to only show agents that should appear in chart
    const data = allData.filter(d => d.showInChart !== false);
    const baseReference = data.find(d => d.agent === 'Base Models');
    const officialReference = data.find(d => d.agent === 'Official Instruct Models');

    const plottedData = isMobile
        ? [
            officialReference,
            ...data.filter(d => !d.isBaseline).slice(0, 10),
            baseReference
        ].filter(Boolean)
        : [...data].reverse();

    const chartKey = document.querySelector('.main-chart-key');
    const externalKey = chartKey?.querySelector('.main-chart-key-external');
    const repromptedKey = chartKey?.querySelector('.main-chart-key-reprompted');
    const hasExternalResults = plottedData.some(entry => entry.isExternal);
    const hasRepromptedResults = plottedData.some(entry => entry.reasoningEffort?.includes('Reprompted'));
    if (externalKey) externalKey.hidden = !hasExternalResults;
    if (repromptedKey) repromptedKey.hidden = !hasRepromptedResults;
    if (chartKey) chartKey.hidden = !hasExternalResults && !hasRepromptedResults;

    const effortLabels = plottedData.map(d => getChartAgentMeta(d).effort);
    const sourceLabels = plottedData.map(d => d.chartSourceLabel || '');
    // Desktop shows the base-model bar as "Base / Models" with a muted
    // "baseline" line, the same short-name + secondary pattern as the agents,
    // so its label stays within its slot instead of crowding its neighbour.
    const secondaryLabels = plottedData.map((d, index) => sourceLabels[index] || effortLabels[index]
        || (!isMobile && d.agent === 'Base Models' ? 'baseline' : ''));
    const secondaryLabelColors = plottedData.map((_, index) => (
        sourceLabels[index] ? externalLabelColor : effortColor
    ));
    const mobileModelLabels = plottedData.map(d => {
        if (d.agent === 'Official Instruct Models') return 'Official Instruct²';
        if (d.agent === 'Base Models') return 'Base Models';
        return getChartAgentMeta(d).name;
    });

    // Mobile reserves the combined inline width, then a canvas layer redraws
    // the two parts with distinct size and color. Wide desktop labels are
    // redrawn as compact per-model stacks for the same hierarchy.
    const chartLabels = plottedData.map((d, index) => {
        if (isMobile) {
            return [mobileModelLabels[index], secondaryLabels[index]].filter(Boolean).join(' ');
        }
        // Desktop: split long names into two lines
        if (d.agent === 'Base Models') {
            return ['Base', 'Models'];
        }
        if (d.agent === 'Official Instruct Models') {
            return ['Official', 'Instruct', 'Models²'];
        }
        const words = d.agent.split(' ');
        const nameLines = [];
        if (words.length >= 3 || (words.length === 2 && d.agent.length > 10)) {
            const midpoint = Math.ceil(words.length / 2);
            nameLines.push(
                words.slice(0, midpoint).join(' '),
                words.slice(midpoint).join(' ')
            );
        } else {
            nameLines.push(d.agent);
        }
        nameLines[nameLines.length - 1] += agentInfo[d.agentKey]?.footnoteMarker || '';
        return nameLines.length === 1 ? nameLines[0] : nameLines;
    });

    // Create stripe pattern for reprompted agents
    const createStripePattern = (color) => {
        const patternCanvas = document.createElement('canvas');
        patternCanvas.width = 10;
        patternCanvas.height = 10;
        const pctx = patternCanvas.getContext('2d');
        pctx.fillStyle = color;
        pctx.fillRect(0, 0, 10, 10);
        pctx.strokeStyle = 'rgba(255,255,255,0.35)';
        pctx.lineWidth = 2;
        pctx.beginPath();
        pctx.moveTo(0, 10);
        pctx.lineTo(10, 0);
        pctx.stroke();
        pctx.beginPath();
        pctx.moveTo(-2, 2);
        pctx.lineTo(2, -2);
        pctx.stroke();
        pctx.beginPath();
        pctx.moveTo(8, 12);
        pctx.lineTo(12, 8);
        pctx.stroke();
        return ctx.getContext('2d').createPattern(patternCanvas, 'repeat');
    };

    const chartBar = style.getPropertyValue('--chart-bar').trim() || accentPrimary;
    const chartBarBaseline1 = style.getPropertyValue('--chart-bar-baseline-1').trim() || '#9a9590';
    const chartBarBaseline2 = style.getPropertyValue('--chart-bar-baseline-2').trim() || '#6b655a';
    const chartBarExternal = style.getPropertyValue('--chart-bar-external').trim() || '#846f6b';

    const chartColors = plottedData.map(d => {
        if (d.agent === 'Base Models') return chartBarBaseline1;
        if (d.agent === 'Official Instruct Models') return chartBarBaseline2;
        if (d.isExternal) return chartBarExternal;
        if (d.reasoningEffort && d.reasoningEffort.includes('Reprompted')) return createStripePattern(chartBar);
        return chartBar;
    });

    // Get error bar data (std deviations)
    const errorBars = plottedData.map(d => d.stdDev ? parseFloat(d.stdDev) : null);

    // Preserve the same baseline comparison at every size, but round to the
    // next five points so the official reference does not force excess space.
    // Only regular 10/20-point ticks are labelled below.
    const maxScore = Math.max(...(isMobile ? plottedData : data).map(d => parseFloat(d.averageScore)));
    const yAxisMax = Math.ceil(maxScore / 5) * 5;
    const mobileTickStep = yAxisMax <= 60 ? 10 : 20;

    // Calculate adaptive font sizes
    const fontSizes = calculateFontSizes(ctx);

    // Custom plugin for error bars.
    // The caps ride each bar's animated top (rather than floating at the final
    // position while the bar is still growing) and fade in proportionally as the
    // bar reaches full height, so they build in together with the bars.
    const errorBarPlugin = {
        id: 'errorBars',
        afterDatasetsDraw(chart) {
            const { ctx, scales: { x, y } } = chart;
            const meta = chart.getDatasetMeta(0);
            const data = chart.data.datasets[0].data;

            ctx.save();
            ctx.strokeStyle = '#704028'; // Dark terracotta for error bars
            ctx.lineWidth = isMobile ? 1 : 1.5;

            meta.data.forEach((bar, index) => {
                const error = errorBars[index];
                if (error === null || !(error > 0)) return;

                if (isMobile) {
                    const errPx = Math.abs(x.getPixelForValue(error) - x.getPixelForValue(0));
                    const finalEnd = x.getPixelForValue(data[index]);
                    const span = finalEnd - bar.base;
                    const grow = span > 0 ? Math.min(1, Math.max(0, (bar.x - bar.base) / span)) : 1;
                    const errorLeft = bar.x - errPx;
                    const errorRight = bar.x + errPx;
                    const capHeight = 3;

                    ctx.globalAlpha = grow;
                    ctx.beginPath();
                    ctx.moveTo(errorLeft, bar.y);
                    ctx.lineTo(errorRight, bar.y);
                    ctx.moveTo(errorLeft, bar.y - capHeight);
                    ctx.lineTo(errorLeft, bar.y + capHeight);
                    ctx.moveTo(errorRight, bar.y - capHeight);
                    ctx.lineTo(errorRight, bar.y + capHeight);
                    ctx.stroke();
                } else {
                    const errPx = Math.abs(y.getPixelForValue(error) - y.getPixelForValue(0));
                    const finalTop = y.getPixelForValue(data[index]);
                    const span = bar.base - finalTop;
                    const grow = span > 0 ? Math.min(1, Math.max(0, (bar.base - bar.y) / span)) : 1;
                    const errorTop = bar.y - errPx;
                    const errorBottom = bar.y + errPx;
                    const capWidth = 6;

                    ctx.globalAlpha = grow;
                    ctx.beginPath();
                    ctx.moveTo(bar.x, errorTop);
                    ctx.lineTo(bar.x, errorBottom);
                    ctx.moveTo(bar.x - capWidth, errorTop);
                    ctx.lineTo(bar.x + capWidth, errorTop);
                    ctx.moveTo(bar.x - capWidth, errorBottom);
                    ctx.lineTo(bar.x + capWidth, errorBottom);
                    ctx.stroke();
                }
            });
            ctx.restore();
        }
    };

    // Chart.js styles a multi-line tick as one text run. On mobile, redraw the
    // category labels so effort can be genuinely smaller and quieter while
    // preserving the width Chart.js calculated from the combined labels.
    const mobileEffortLabelsPlugin = {
        id: 'mobileEffortLabels',
        afterDraw(chart) {
            if (!isMobile) return;

            const { ctx: chartContext, chartArea, scales: { y } } = chart;
            const nameFontSize = 10;
            const effortFontSize = 8;
            const rightEdge = chartArea.left - 7;

            chartContext.save();
            chartContext.textAlign = 'right';
            chartContext.textBaseline = 'middle';

            plottedData.forEach((_, index) => {
                const modelLabel = mobileModelLabels[index];
                const secondaryLabel = secondaryLabels[index];
                const yPos = y.getPixelForTick(index);

                if (secondaryLabel) {
                    chartContext.font = `500 ${effortFontSize}px 'JetBrains Mono', monospace`;
                    const secondaryWidth = chartContext.measureText(secondaryLabel).width;
                    chartContext.fillStyle = secondaryLabelColors[index];
                    chartContext.fillText(secondaryLabel, rightEdge, yPos + 0.5);

                    chartContext.font = `500 ${nameFontSize}px 'JetBrains Mono', monospace`;
                    chartContext.fillStyle = textSecondary;
                    chartContext.fillText(modelLabel, rightEdge - secondaryWidth - 5, yPos);
                } else {
                    chartContext.font = `500 ${nameFontSize}px 'JetBrains Mono', monospace`;
                    chartContext.fillStyle = textSecondary;
                    chartContext.fillText(modelLabel, rightEdge, yPos);
                }
            });

            chartContext.restore();
        }
    };

    const desktopEffortLabelsPlugin = {
        id: 'desktopEffortLabels',
        afterDraw(chart) {
            if (isMobile || isCompactDesktop) return;

            const { ctx: chartContext, chartArea, scales: { x } } = chart;
            const nameFontSize = Math.max(8, fontSizes.axisTicks - 2);
            const effortFontSize = Math.max(8, nameFontSize - 2);
            const lineHeight = Math.round(nameFontSize * 1.2);
            const labelTop = chartArea.bottom + 9;

            chartContext.save();
            chartContext.textAlign = 'center';
            chartContext.textBaseline = 'top';

            chartLabels.forEach((rawLabel, index) => {
                const lines = Array.isArray(rawLabel) ? rawLabel : [rawLabel];
                const xPos = x.getPixelForTick(index);

                chartContext.fillStyle = textSecondary;
                chartContext.font = `500 ${nameFontSize}px 'JetBrains Mono', monospace`;
                lines.forEach((line, lineIndex) => {
                    chartContext.fillText(line, xPos, labelTop + lineIndex * lineHeight);
                });

                if (secondaryLabels[index]) {
                    chartContext.fillStyle = secondaryLabelColors[index];
                    chartContext.font = `500 ${effortFontSize}px 'JetBrains Mono', monospace`;
                    chartContext.fillText(
                        secondaryLabels[index],
                        xPos,
                        labelTop + lines.length * lineHeight + 1
                    );
                }
            });

            chartContext.restore();
        }
    };

    const reduceMotion = reducedMotionQuery.matches || isThemeTransitioning;
    const playsEntrance = !reduceMotion && (motion === 'initial' || motion === 'deferred');
    // 'deferred': draw bars at zero now, build when revealed (see holdChartEntrance).
    const entrancePending = motion === 'deferred' && !reduceMotion;
    // Value labels stay out of the build and fade in once the bars have landed,
    // so no number ever sits on a bar that hasn't grown yet.
    const LABEL_FADE_MS = 150;
    let labelAlpha = playsEntrance ? 0 : 1;
    const revealLabels = () => {
        if (labelAlpha > 0) return;
        const chart = performanceChart;
        const start = performance.now();
        const step = () => {
            if (performanceChart !== chart) return;
            labelAlpha = Math.max(0.01, Math.min(1, (performance.now() - start) / LABEL_FADE_MS));
            chart.update('none');
            if (labelAlpha < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    };
    const BAR_BUILD_MS = 300;
    const BAR_STAGGER_MS = 20;
    const entranceAnimation = {
        duration: BAR_BUILD_MS,
        easing: 'easeOutQuint', // matches the site's --ease-out curve
        delay: (c) => (c.type === 'data' && c.mode === 'default') ? c.dataIndex * BAR_STAGGER_MS : 0,
    };
    // The quint tail spends its last ~80ms moving under a pixel, so start the
    // label fade as the last bar visually lands rather than when Chart.js
    // reports the animation finished.
    const scheduleLabelReveal = () => setTimeout(revealLabels,
        (plottedData.length - 1) * BAR_STAGGER_MS + BAR_BUILD_MS * 0.73);
    const chartScales = isMobile ? {
        x: {
            beginAtZero: true,
            max: yAxisMax,
            grid: { color: borderColor },
            ticks: {
                color: textSecondary,
                font: { family: "'JetBrains Mono', monospace", size: 10 },
                stepSize: mobileTickStep,
                callback: value => Number(value) % mobileTickStep === 0 ? value + '%' : null
            }
        },
        y: {
            grid: { display: false },
            ticks: {
                color: 'transparent',
                font: { family: "'JetBrains Mono', monospace", size: 10, weight: 500 },
                autoSkip: false
            }
        }
    } : {
        y: {
            beginAtZero: true,
            max: yAxisMax,
            title: {
                display: true,
                text: 'Average benchmark performance¹',
                color: textPrimary,
                font: {
                    family: "'JetBrains Mono', monospace",
                    size: fontSizes.axisTitle,
                    weight: 500
                }
            },
            grid: { color: borderColor },
            ticks: {
                color: textSecondary,
                font: { family: "'JetBrains Mono', monospace", size: fontSizes.axisTicks },
                stepSize: 10,
                callback: function(value) {
                    return Number(value) % 10 === 0 ? value + '%' : null;
                }
            }
        },
        x: {
            title: {
                display: true,
                text: 'LLM powering the CLI agent',
                color: textPrimary,
                font: {
                    family: "'JetBrains Mono', monospace",
                    size: fontSizes.axisTitle,
                    weight: 500
                }
            },
            grid: { display: false },
            ticks: {
                color: isCompactDesktop ? textSecondary : 'transparent',
                font: { family: "'JetBrains Mono', monospace", size: Math.max(8, fontSizes.axisTicks - 2) },
                maxRotation: xLabelRotation,
                minRotation: xLabelRotation,
                autoSkip: false
            }
        }
    };

    performanceChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: chartLabels,
            datasets: [{
                label: 'Average Score (%)',
                data: plottedData.map(d => parseFloat(d.averageScore)),
                backgroundColor: chartColors,
                borderColor: chartColors,
                borderWidth: isMobile ? 1 : 2,
                borderRadius: isMobile ? 2 : 4,
                barPercentage: isMobile ? 0.62 : (isCompactDesktop ? 0.86 : 0.8),
                categoryPercentage: isMobile ? 0.82 : (isCompactDesktop ? 0.92 : 0.9)
            }]
        },
        plugins: [errorBarPlugin, mobileEffortLabelsPlugin, desktopEffortLabelsPlugin],
        options: {
            indexAxis: isMobile ? 'y' : 'x',
            responsive: true,
            maintainAspectRatio: !isMobile,
            animation: (reduceMotion || motion === 'none' || motion === 'deferred')
                ? { duration: 0 }
                : motion === 'initial'
                    ? entranceAnimation
                    : { duration: 190, easing: 'easeOutCubic' },
            transitions: CHART_HOVER_TRANSITIONS,
            // Tooltip only while actually over a bar — intersect: false would
            // keep a tooltip active anywhere in the plot area, which reads as
            // "stuck" when sweeping across empty space.
            interaction: {
                mode: 'index',
                axis: isMobile ? 'y' : 'x',
                intersect: true
            },
            layout: {
                padding: { right: isMobile ? 2 : 0 }
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: chartTooltipOptions(style, isMobile, {
                    callbacks: {
                        title: function(items) {
                            if (!items.length) return '';
                            return formatChartTooltipTitle(plottedData[items[0].dataIndex]);
                        },
                        label: function(context) {
                            const value = isMobile ? context.parsed.x : context.parsed.y;
                            return formatScoreTooltipLine(value, errorBars[context.dataIndex]);
                        },
                        footer: function(items) {
                            return items.length ? formatChartTooltipNote(plottedData[items[0].dataIndex]) : [];
                        }
                    }
                }),
                datalabels: {
                    display: () => labelAlpha > 0,
                    opacity: () => labelAlpha,
                    color: function(context) {
                        const value = Number(context.dataset.data[context.dataIndex]);
                        return isMobile && value < 12 ? textPrimary : '#ffffff';
                    },
                    anchor: isMobile ? 'end' : 'start',
                    align: function(context) {
                        const value = Number(context.dataset.data[context.dataIndex]);
                        if (isMobile && value < 12) return 'end';
                        return isMobile ? 'start' : 'end';
                    },
                    // Phone bars are horizontal with the value inside the bar's
                    // end, where the error bar's lower whisker also sits; move
                    // the value clear of the whisker.
                    offset: function(context) {
                        const std = errorBars[context.dataIndex];
                        const value = Number(context.dataset.data[context.dataIndex]);
                        if (!isMobile || !std || value < 12) return 4;
                        const scale = context.chart.scales.x;
                        return Math.abs(scale.getPixelForValue(std) - scale.getPixelForValue(0)) + 5;
                    },
                    // Size each label from the rendered bar width. Compact
                    // desktop bars reserve a stronger inset so values never
                    // appear pressed against their edges.
                    font: function(context) {
                        const value = Number(context.dataset.data[context.dataIndex]);
                        if (isMobile && value < 12) {
                            return { family: "'JetBrains Mono', monospace", size: fontSizes.axisTicks, weight: 500 };
                        }
                        const meta = context.chart.getDatasetMeta(context.datasetIndex);
                        const bar = meta && meta.data && meta.data[context.dataIndex];
                        const barWidth = (bar && bar.width) ? bar.width : 40;
                        const labelLength = `${value.toFixed(1)}%`.length;
                        const widthAllowance = isCompactDesktop ? 0.76 : 0.9;
                        const maxSize = fontSizes.axisTicks;
                        // JetBrains Mono characters are approximately 0.6em wide.
                        const fit = Math.floor((barWidth * widthAllowance) / (labelLength * 0.6));
                        const size = Math.max(8, Math.min(maxSize, fit));
                        return { family: "'JetBrains Mono', monospace", size: size, weight: 600 };
                    },
                    formatter: function(value) {
                        return value.toFixed(1) + '%';
                    }
                }
            },
            scales: chartScales
        }
    });

    if (entrancePending) {
        const chart = performanceChart;
        chart.reset();
        chart.draw();
        holdChartEntrance(chart, () => {
            chart.options.animation = entranceAnimation;
            chart.update();
            scheduleLabelReveal();
        });
    } else if (playsEntrance) {
        scheduleLabelReveal();
    }
}

// Create Performance vs. Time scatter with Pareto frontier.
// One point per main-chart agent (baselines excluded); x = average time spent
// (hours), y = average benchmark performance (%). The dashed line steps along
// the Pareto frontier: down to the x-axis at the fastest frontier agent, and
// out to the right edge at the best-performing one.
function createParetoChart({ motion = 'initial' } = {}) {
    const ctx = document.getElementById('paretoChart');
    if (!ctx) return;

    // Get theme colors
    const style = getComputedStyle(document.documentElement);
    const textPrimary = style.getPropertyValue('--text-primary').trim();
    const textSecondary = style.getPropertyValue('--text-secondary').trim();
    const accentPrimary = style.getPropertyValue('--accent-primary').trim();
    const borderColor = style.getPropertyValue('--border-color').trim();
    const bgPrimary = style.getPropertyValue('--bg-primary').trim();
    const chartBar = style.getPropertyValue('--chart-bar').trim() || accentPrimary;
    const chartBarExternal = style.getPropertyValue('--chart-bar-external').trim() || '#846f6b';
    const familyColors = getChartFamilyColors(style);

    const isMobile = window.innerWidth <= 768;

    const wrapper = ctx.closest('.leaderboard-chart-wrapper');
    if (isMobile) {
        wrapper.style.minWidth = '';
        wrapper.style.height = '320px';
    } else {
        wrapper.style.minWidth = '';
    }

    const fontSizes = calculateFontSizes(ctx);

    // Join average score with time spent. Sorted by time so the entrance
    // animation cascades fastest-agent-first, left to right.
    const points = leaderboardData
        .filter(d => !d.isBaseline && d.showInChart && timeData[d.agentKey])
        .map(d => {
            const t = timeData[d.agentKey];
            const labelMeta = getChartAgentMeta(d);
            const modelFamily = getChartModelFamily(d.agentKey);
            return {
                entry: d,
                x: t.hours,
                y: parseFloat(d.averageScore),
                label: labelMeta.name,
                reasoningEffort: labelMeta.effort,
                agentKey: d.agentKey,
                scaffold: d.scaffold,
                time: t.time,
                stdTime: t.stdHours ? t.stdTime : null,
                stdDev: d.stdDev ? parseFloat(d.stdDev) : null,
                statusNote: getAgentStatusNote(d.agentKey),
                verificationNote: d.verificationNote,
                isExternal: d.isExternal,
                modelFamily,
                familyColor: d.isExternal
                    ? chartBarExternal
                    : familyColors[modelFamily] || chartBar
            };
        })
        .sort((a, b) => a.x - b.x);

    if (points.length === 0) return;

    // Labels show names only, so agents sharing a name keep just what tells
    // them apart: the effort level (Opus 4.8 High / Max) or the reprompt.
    const isReprompted = p => /Reprompted/.test(p.entry.reasoningEffort || '');
    points.forEach(p => {
        const group = points.filter(q => q.label === p.label);
        const parts = [p.label];
        if (new Set(group.map(q => q.reasoningEffort)).size > 1 && p.reasoningEffort) parts.push(p.reasoningEffort);
        if (new Set(group.map(isReprompted)).size > 1 && isReprompted(p)) parts.push('Reprompted');
        p.chartLabel = parts.join(' ');
    });

    if (!isMobile) {
        wrapper.style.height = `${Math.max(480, points.length * 40)}px`;
    }

    // Pareto frontier: points no other point beats on both time and score.
    const frontier = points
        .filter(p => !points.some(q =>
            q !== p && q.x <= p.x && q.y >= p.y && (q.x < p.x || q.y > p.y)))
        .sort((a, b) => a.x - b.x);
    const frontierKeys = new Set(frontier.map(p => p.agentKey));

    // Axis bounds: x runs to just past the 10h budget; y brackets the data.
    const xMax = 10.5;
    const perfs = points.map(p => p.y);
    const yMin = Math.max(0, Math.floor((Math.min(...perfs) - 3) / 5) * 5);
    const yMax = Math.ceil((Math.max(...perfs) + 3) / 5) * 5;

    // Frontier polyline with edge extensions (paper fig. 2 style).
    const frontierLine = [
        { x: frontier[0].x, y: yMin },
        ...frontier.map(p => ({ x: p.x, y: p.y })),
        { x: xMax, y: frontier[frontier.length - 1].y }
    ];

    const pointRadius = isMobile ? 4 : 5.5;

    // Entrance: each dot grows in place (fastest agent first, left to right)
    // and its label fades in with it; the frontier fades in alongside. Nothing
    // travels, so labels never float over empty space waiting for their dot.
    const DOT_REVEAL_MS = 240;
    const DOT_STAGGER_MS = 28;
    const LINE_REVEAL_DELAY_MS = 120;
    const LINE_REVEAL_MS = 320;
    const reduceMotion = reducedMotionQuery.matches || isThemeTransitioning || motion === 'none';
    // 'deferred' holds the dots hidden until $playEntrance (revealStart stays null).
    let entranceActive = !reduceMotion && (motion === 'initial' || motion === 'deferred');
    let revealStart = null;
    const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
    const revealProgress = (delay, duration) => {
        if (!entranceActive) return 1;
        if (revealStart === null) return 0;
        const t = (performance.now() - revealStart - delay) / duration;
        return easeOutCubic(Math.min(1, Math.max(0, t)));
    };
    const dotReveal = index => revealProgress(index * DOT_STAGGER_MS, DOT_REVEAL_MS);
    const withAlpha = (color, alpha) => {
        const match = /^#([0-9a-f]{6})$/i.exec(color);
        if (!match) return color;
        const n = parseInt(match[1], 16);
        return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
    };

    // Direct labels with greedy collision avoidance: frontier points get
    // priority (and primary ink); a label that can't find a clear spot is
    // dropped — the tooltip still identifies its point.
    const labelPlugin = {
        id: 'paretoLabels',
        afterDatasetsDraw(chart) {
            const { ctx: c, chartArea, scales } = chart;
            const fontSize = isMobile ? 10 : Math.max(9, fontSizes.axisTicks - 1);
            // Names only: the effort level is in each point's tooltip.
            const nameFont = `500 ${fontSize}px 'JetBrains Mono', monospace`;
            c.save();

            const pts = points.map((p, index) => ({
                px: scales.x.getPixelForValue(p.x),
                py: scales.y.getPixelForValue(p.y),
                p: p,
                index
            }));

            // Points themselves are obstacles for label placement.
            const placed = pts.map(({ px, py }) => ({
                left: px - pointRadius - 2, right: px + pointRadius + 2,
                top: py - pointRadius - 2, bottom: py + pointRadius + 2
            }));

            // Frontier points label first, then higher scores, so in a crowded
            // cluster the top agents keep their names and lower ones drop.
            const ordered = [...pts].sort((a, b) =>
                (frontierKeys.has(b.p.agentKey) ? 1 : 0) - (frontierKeys.has(a.p.agentKey) ? 1 : 0)
                || b.p.y - a.p.y);

            const leaders = [];
            const hitsPlaced = rect => placed.some(o =>
                !(rect.right < o.left - 3 || rect.left > o.right + 3 ||
                  rect.bottom < o.top - 3 || rect.top > o.bottom + 3));
            const inChart = rect => rect.left >= chartArea.left && rect.right <= chartArea.right &&
                rect.top >= chartArea.top && rect.bottom <= chartArea.bottom;
            const distToRect = (rect, x, y) => Math.hypot(
                Math.max(rect.left - x, 0, x - rect.right),
                Math.max(rect.top - y, 0, y - rect.bottom));
            // Liang-Barsky: does segment (x1,y1)-(x2,y2) pass through rect?
            const segmentHitsRect = (x1, y1, x2, y2, r) => {
                let t0 = 0, t1 = 1;
                const dx = x2 - x1, dy = y2 - y1;
                for (const [q, d] of [[x1 - r.left, -dx], [r.right - x1, dx], [y1 - r.top, -dy], [r.bottom - y1, dy]]) {
                    if (d === 0) { if (q < 0) return false; continue; }
                    const t = q / d;
                    if (d < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
                    else { if (t < t0) return false; if (t < t1) t1 = t; }
                }
                return true;
            };
            const segmentsCross = (a, b) => {
                const side = (p1, p2, p3) => Math.sign((p2.x - p1.x) * (p3.y - p1.y) - (p2.y - p1.y) * (p3.x - p1.x));
                return side(a.from, a.to, b.from) !== side(a.from, a.to, b.to) &&
                    side(b.from, b.to, a.from) !== side(b.from, b.to, a.to);
            };
            const measure = p => {
                c.font = nameFont;
                return { w: c.measureText(p.chartLabel).width, h: fontSize };
            };
            const drawLabel = ({ p, index }, rect, align, leader) => {
                const alpha = dotReveal(index);
                if (leader) {
                    c.strokeStyle = p.familyColor;
                    c.globalAlpha = 0.55 * alpha;
                    c.lineWidth = 1;
                    c.beginPath();
                    c.moveTo(leader.from.x, leader.from.y);
                    c.lineTo(leader.to.x, leader.to.y);
                    c.stroke();
                }
                c.textAlign = align;
                c.textBaseline = 'top';
                const textX = align === 'left' ? rect.left
                    : align === 'center' ? (rect.left + rect.right) / 2 : rect.right;
                // Surface-colored halo keeps labels readable where they
                // cross gridlines or the dashed frontier/budget lines.
                c.strokeStyle = bgPrimary;
                c.lineWidth = 3;
                c.lineJoin = 'round';
                c.font = nameFont;
                c.globalAlpha = alpha;
                c.strokeText(p.chartLabel, textX, rect.top);
                c.fillStyle = p.familyColor;
                c.fillText(p.chartLabel, textX, rect.top);
                c.globalAlpha = 1;
                placed.push(rect);
            };

            // Fallback for a dot boxed in by neighbours: a label in nearby
            // open space, tied to the dot by a thin leader line that crosses
            // no other dot, label or leader.
            const placeWithLeader = pt => {
                const { px, py, index } = pt;
                const { w, h } = measure(pt.p);
                const spots = [];
                // Beside the dot (left/right) or above/below it, within a
                // short reach so the leader stays a tick, not a wire.
                for (let dx = -(w + 70); dx <= 70; dx += 4) {
                    for (let dy = -(h + 60); dy <= 60; dy += 4) {
                        const rect = { left: px + dx, right: px + dx + w, top: py + dy, bottom: py + dy + h };
                        const cost = distToRect(rect, px, py);
                        if (cost < pointRadius + 14 || cost > 64) continue;
                        spots.push({ rect, cost });
                    }
                }
                spots.sort((a, b) => a.cost - b.cost);
                const roomy = rect => ({ left: rect.left - 3, right: rect.right + 3, top: rect.top - 3, bottom: rect.bottom + 3 });
                for (const { rect } of spots) {
                    if (!inChart(rect) || hitsPlaced(roomy(rect))) continue;
                    // Keep clear of other dots so the label isn't read as theirs.
                    if (pts.some(o => o.index !== index && distToRect(rect, o.px, o.py) < pointRadius + 10)) continue;
                    // Aim at the nearest point on the label's box.
                    const toX = Math.min(Math.max(px, rect.left - 2), rect.right + 2);
                    const toY = Math.min(Math.max(py, rect.top - 1), rect.bottom + 1);
                    const len = Math.hypot(toX - px, toY - py);
                    const start = (pointRadius + 2) / len;
                    const leader = {
                        from: { x: px + (toX - px) * start, y: py + (toY - py) * start },
                        to: { x: toX, y: toY }
                    };
                    const blocked = placed.some((o, i) => i !== index &&
                        segmentHitsRect(leader.from.x, leader.from.y, leader.to.x, leader.to.y, o))
                        || leaders.some(l => segmentsCross(l, leader))
                        || leaders.some(l => segmentHitsRect(l.from.x, l.from.y, l.to.x, l.to.y, rect));
                    if (blocked) continue;
                    leaders.push(leader);
                    drawLabel(pt, rect, rect.right <= px ? 'right' : rect.left >= px ? 'left' : 'center', leader);
                    return;
                }
            };

            // Each label goes right beside its dot, and nearest to it, so it
            // can't read as a neighbour's name; failing that, a leader line.
            ordered.forEach(pt => {
                const { px, py, p, index } = pt;
                if (isMobile && !frontierKeys.has(p.agentKey)) return;
                const { w, h } = measure(p);
                // Must clear the point's own obstacle rect (radius + 2px pad +
                // 3px separation margin), or every candidate self-collides.
                const gap = pointRadius + 8;
                const diag = gap * 0.8;
                const candidates = [
                    { x: px + gap, y: py, align: 'left', baseline: 'middle' },
                    { x: px, y: py - gap, align: 'center', baseline: 'bottom' },
                    { x: px, y: py + gap, align: 'center', baseline: 'top' },
                    { x: px - gap, y: py, align: 'right', baseline: 'middle' },
                    { x: px + diag, y: py - diag, align: 'left', baseline: 'bottom' },
                    { x: px - diag, y: py - diag, align: 'right', baseline: 'bottom' },
                    { x: px + diag, y: py + diag, align: 'left', baseline: 'top' },
                    { x: px - diag, y: py + diag, align: 'right', baseline: 'top' }
                ];
                // Near the right edge (where the long runs crowd), try the
                // open side first so labels leave room for the cluster.
                if (px > chartArea.left + chartArea.width * 0.75) {
                    candidates.sort((a, b) => (a.align === 'right' ? 0 : 1) - (b.align === 'right' ? 0 : 1));
                }
                for (const cand of candidates) {
                    const left = cand.align === 'left' ? cand.x
                        : cand.align === 'center' ? cand.x - w / 2 : cand.x - w;
                    const top = cand.baseline === 'top' ? cand.y
                        : cand.baseline === 'middle' ? cand.y - h / 2 : cand.y - h;
                    const rect = { left: left, right: left + w, top: top, bottom: top + h };
                    if (!inChart(rect) || hitsPlaced(rect)) continue;
                    const ownDist = distToRect(rect, px, py);
                    if (pts.some(o => o.index !== index && distToRect(rect, o.px, o.py) < ownDist)) continue;
                    drawLabel(pt, rect, cand.align, null);
                    return;
                }
                if (!isMobile) placeWithLeader(pt);
            });
            c.restore();
        }
    };

    // Vertical dashed line at x=10 marking the budget, same motif as the
    // time chart. Drawn BEFORE the datasets so points and their labels sit
    // on top of it. Label sits in the top layout padding.
    const budgetLinePlugin = {
        id: 'paretoBudgetLine',
        beforeDatasetsDraw(chart) {
            const { ctx: c, scales, chartArea } = chart;
            const xPos = scales.x.getPixelForValue(10);
            c.save();
            c.strokeStyle = accentPrimary;
            c.lineWidth = 1.5;
            c.setLineDash([4, 4]);
            c.beginPath();
            c.moveTo(xPos, chartArea.top);
            c.lineTo(xPos, chartArea.bottom);
            c.stroke();
            c.setLineDash([]);
            c.fillStyle = accentPrimary;
            c.font = "600 10px 'JetBrains Mono', monospace";
            c.textAlign = 'center';
            c.textBaseline = 'bottom';
            // Keep the label inside the canvas: on phones the budget line sits
            // close to the right edge and a centred label would be clipped.
            const labelHalf = c.measureText('10h budget').width / 2;
            c.fillText('10h budget', Math.min(xPos, chart.width - labelHalf - 2), chartArea.top - 4);
            c.restore();
        }
    };

    paretoChart = new Chart(ctx, {
        type: 'scatter',
        data: {
            datasets: [
                {
                    label: 'Agents',
                    data: points,
                    backgroundColor: points.map(p => p.familyColor),
                    borderColor: bgPrimary,
                    borderWidth: 2,
                    pointRadius: (context) => pointRadius * dotReveal(context.dataIndex),
                    pointHoverRadius: pointRadius + 2,
                    pointHoverBorderWidth: 2,
                    // Small forgiveness margin around the 11px dot. Where dots
                    // sit close together, paretoTarget picks the nearest one.
                    pointHitRadius: 4
                },
                {
                    label: 'Pareto frontier',
                    type: 'line',
                    data: frontierLine,
                    borderColor: () => withAlpha(textSecondary, revealProgress(LINE_REVEAL_DELAY_MS, LINE_REVEAL_MS)),
                    borderWidth: 1.5,
                    borderDash: [6, 4],
                    pointRadius: 0,
                    pointHitRadius: 0,
                    fill: false,
                    tension: 0
                }
            ]
        },
        plugins: [labelPlugin, budgetLinePlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            // Positions never tween; the entrance is driven below.
            animation: { duration: 0 },
            transitions: CHART_HOVER_TRANSITIONS,
            interaction: { mode: 'paretoTarget', intersect: true },
            layout: {
                padding: { top: isMobile ? 14 : 18 }
            },
            plugins: {
                legend: { display: false },
                tooltip: chartTooltipOptions(style, isMobile, {
                    filter: (item) => item.datasetIndex === 0,
                    callbacks: {
                        title: (items) => items.length ? formatChartTooltipTitle(items[0].raw.entry) : '',
                        label: (item) => [
                            formatScoreTooltipLine(item.raw.y, item.raw.stdDev),
                            formatRuntimeTooltipLine(item.raw.time, item.raw.stdTime)
                        ],
                        footer: (items) => items.length ? formatChartTooltipNote(items[0].raw.entry) : []
                    }
                }),
                datalabels: { display: false }
            },
            scales: {
                x: {
                    min: 0,
                    max: xMax,
                    title: {
                        display: !isMobile,
                        text: 'Average time spent (hours)',
                        color: textPrimary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: fontSizes.axisTitle,
                            weight: 500
                        }
                    },
                    grid: { color: borderColor },
                    ticks: {
                        color: textSecondary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: isMobile ? 11 : fontSizes.axisTicks
                        },
                        stepSize: 2,
                        // Hide the bounds tick at 10.5 — the axis pads past the
                        // budget line, but "10.5h" is not a meaningful gridline.
                        callback: value => value === xMax ? null : value + 'h'
                    }
                },
                y: {
                    min: yMin,
                    max: yMax,
                    title: {
                        display: !isMobile,
                        text: 'Average benchmark performance (%)',
                        color: textPrimary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: fontSizes.axisTitle,
                            weight: 500
                        }
                    },
                    grid: { color: borderColor },
                    ticks: {
                        color: textSecondary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: isMobile ? 11 : fontSizes.axisTicks
                        },
                        stepSize: 5,
                        callback: value => value + '%'
                    }
                }
            }
        }
    });

    if (entranceActive) {
        const chart = paretoChart;
        const revealEnd = Math.max(
            (points.length - 1) * DOT_STAGGER_MS + DOT_REVEAL_MS,
            LINE_REVEAL_DELAY_MS + LINE_REVEAL_MS
        );
        const playEntrance = () => {
            revealStart = performance.now();
            const step = () => {
                if (paretoChart !== chart) return; // rebuilt or destroyed mid-entrance
                if (performance.now() - revealStart >= revealEnd) entranceActive = false;
                chart.update('none');
                if (entranceActive) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        };
        if (motion === 'deferred') holdChartEntrance(chart, playEntrance);
        else playEntrance();
    }
}

// Create Time Spent Chart
let showAllTimeAgents = false;
let budgetMainRowPitch = null;
let budgetChartChromeHeight = null;
let budgetScopeContentAnimation = null;

function formatRuntimeDuration(time) {
    const [hoursPart, minutesPart] = String(time ?? '').split(':');
    const hours = Number.parseInt(hoursPart, 10);
    const minutes = Number.parseInt(minutesPart, 10);

    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return String(time ?? '');
    if (hours === 0) return `${minutes}m`;
    if (minutes === 0) return `${hours}h`;
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function getTimeScopeAgentKeys() {
    const main = new Set(leaderboardData
        .filter(d => !d.isBaseline && d.showInChart !== false)
        .map(d => d.agentKey));
    const all = new Set(timeSpentData
        .filter(d => !d.isBaseline && timeChartAgentKeys.includes(d.agentKey))
        .map(d => d.agentKey));
    const supportsExpandedScope = [...all].some(agentKey => !main.has(agentKey));
    return { main, all, supportsExpandedScope };
}

function updateTimeScopeControl() {
    const scopeState = getTimeScopeAgentKeys();
    const { supportsExpandedScope } = scopeState;
    if (!supportsExpandedScope) showAllTimeAgents = false;

    document.querySelectorAll('.time-scope-toggle').forEach((toggle) => {
        toggle.hidden = !supportsExpandedScope;
        toggle.classList.toggle('is-all', showAllTimeAgents);
    });
    document.querySelectorAll('[data-time-scope]').forEach((button) => {
        const isActive = button.dataset.timeScope === (showAllTimeAgents ? 'all' : 'main');
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
    });
    const scopeNote = document.getElementById('time-scope-note');
    if (scopeNote) {
        scopeNote.textContent = !supportsExpandedScope
            ? 'Agents with recorded runtimes only.'
            : showAllTimeAgents
            ? 'All agents with recorded runtimes shown.'
            : 'Main-chart agents with recorded runtimes only.';
    }
    return scopeState;
}

function animateBudgetScopeContent(showAll) {
    const wrapper = document.querySelector('.budget-chart .leaderboard-chart-wrapper');
    if (!wrapper || reducedMotionQuery.matches) return;

    const currentStyle = budgetScopeContentAnimation ? getComputedStyle(wrapper) : null;
    const fromOpacity = currentStyle?.opacity || '0.72';
    const fromTransform = currentStyle?.transform && currentStyle.transform !== 'none'
        ? currentStyle.transform
        : `translateY(${showAll ? 3 : -3}px)`;

    budgetScopeContentAnimation?.cancel();
    const animation = wrapper.animate([
        { opacity: fromOpacity, transform: fromTransform },
        { opacity: 1, transform: 'translateY(0)' }
    ], {
        duration: 180,
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
        fill: 'both'
    });
    budgetScopeContentAnimation = animation;
    animation.finished.then(() => {
        if (budgetScopeContentAnimation !== animation) return;
        animation.cancel();
        budgetScopeContentAnimation = null;
    }).catch(() => {});
}

function createTimeSpentChart({ motion = 'initial' } = {}) {
    const ctx = document.getElementById('timeSpentChart');

    // Get theme colors
    const style = getComputedStyle(document.documentElement);
    const textPrimary = style.getPropertyValue('--text-primary').trim();
    const textSecondary = style.getPropertyValue('--text-secondary').trim();
    const accentPrimary = style.getPropertyValue('--accent-primary').trim();
    const borderColor = style.getPropertyValue('--border-color').trim();
    const bgTertiary = style.getPropertyValue('--bg-tertiary').trim();

    // Check if mobile
    const isMobile = window.innerWidth <= 768;
    const mobileRuntimeGutter = 50;
    const {
        main: mainRuntimeAgentKeys,
        all: allRuntimeAgentKeys,
        supportsExpandedScope,
    } = updateTimeScopeControl();

    // Sort by hours (descending), filter out baselines
    // Show the scope control only when this results version actually contains
    // timed agents beyond its Main set. It will appear automatically as future
    // version data grows, without exposing archived agents in current results.
    const useExpandedScope = showAllTimeAgents && supportsExpandedScope;
    const agentFilter = useExpandedScope
        ? allRuntimeAgentKeys
        : mainRuntimeAgentKeys;
    const sortedData = [...timeSpentData]
        .filter(d => !d.isBaseline && agentFilter.has(d.agentKey))
        .sort((a, b) => b.hours - a.hours);

    // Set wrapper dimensions based on screen size and agent count
    const wrapper = ctx.closest('.leaderboard-chart-wrapper');
    const chartShell = ctx.closest('.budget-chart');
    const mainAgentCount = timeSpentData.filter(d =>
        !d.isBaseline && mainRuntimeAgentKeys.has(d.agentKey)).length;
    const mainDesktopHeight = Math.max(480, mainAgentCount * 40);
    chartShell?.style.setProperty('--budget-main-wrapper-height', `${mainDesktopHeight}px`);
    chartShell?.classList.toggle('is-all-agents', useExpandedScope);
    if (isMobile) {
        const dynamicHeight = Math.max(300, sortedData.length * 36 + 28);
        wrapper.style.minWidth = '';
        wrapper.style.height = `${dynamicHeight}px`;
    } else {
        const hasMainRowMetrics = useExpandedScope &&
            Number.isFinite(budgetMainRowPitch) && Number.isFinite(budgetChartChromeHeight);
        const dynamicHeight = hasMainRowMetrics
            ? budgetChartChromeHeight + budgetMainRowPitch * sortedData.length
            : Math.max(480, sortedData.length * 40);
        wrapper.style.minWidth = '';
        wrapper.style.height = `${dynamicHeight}px`;
    }

    // Calculate adaptive font sizes
    const fontSizes = calculateFontSizes(ctx);
    const labelFontSize = isMobile ? 10 : fontSizes.axisTicks;
    const labelGutterWidth = (() => {
        if (isMobile) return 0;
        const measureContext = ctx.getContext('2d');
        measureContext.save();
        measureContext.font = `600 ${labelFontSize}px 'JetBrains Mono', monospace`;
        const maxLabelWidth = timeSpentData
            .filter(d => allRuntimeAgentKeys.has(d.agentKey))
            .reduce((maxWidth, d) =>
                Math.max(maxWidth, measureContext.measureText(getChartAgentMeta(d).name).width), 0);
        measureContext.restore();
        return Math.ceil(maxLabelWidth + 18);
    })();

    const reduceMotion = reducedMotionQuery.matches || isThemeTransitioning || motion === 'none';
    // Same build as the main leaderboard chart: cascade the horizontal bars in
    // from the top, on first reveal only.
    const entranceAnimation = {
        duration: 300,
        easing: 'easeOutQuint', // matches the site's --ease-out curve
        delay: (c) => (c.type === 'data' && c.mode === 'default') ? c.dataIndex * 20 : 0,
    };
    const holdEntrance = motion === 'deferred' && !reduceMotion;
    const buildAnimation = (reduceMotion || holdEntrance)
        ? { duration: 0 }
        : motion === 'initial'
            ? entranceAnimation
            : { duration: 190, easing: 'easeOutCubic' };

    const timeErrorBarPlugin = {
        id: 'timeErrorBars',
        afterDatasetsDraw(chart) {
            const { ctx, scales, chartArea } = chart;
            const dataset = chart.data.datasets[0];
            const meta = chart.getDatasetMeta(0);

            ctx.save();

            dataset.data.forEach((value, index) => {
                const dataItem = sortedData[index];
                const bar = meta.data[index];
                const yPos = bar.y;
                const barHeight = bar.height;

                // The bar grows horizontally (bar.x animates from its base to the
                // final value). Keep the error caps attached to that animated end,
                // while the aligned runtime column fades in at the same pace.
                const finalX = scales.x.getPixelForValue(value);
                const grow = finalX !== bar.base
                    ? Math.min(1, Math.max(0, (bar.x - bar.base) / (finalX - bar.base)))
                    : 1;
                ctx.globalAlpha = grow;

                if (dataItem.stdHours) {
                    ctx.strokeStyle = textSecondary;
                    ctx.lineWidth = isMobile ? 1 : 1.5;
                    ctx.globalAlpha = grow * 0.62;

                    const capSize = Math.min(barHeight * 0.3, isMobile ? 4 : 6);
                    const stdRightPx = scales.x.getPixelForValue(value + dataItem.stdHours) - finalX;
                    const stdLeftPx = finalX - scales.x.getPixelForValue(value - dataItem.stdHours);
                    const xMax = bar.x + stdRightPx;
                    const xMin = bar.x - stdLeftPx;

                    ctx.beginPath();
                    ctx.moveTo(xMin, yPos);
                    ctx.lineTo(xMax, yPos);
                    ctx.moveTo(xMin, yPos - capSize);
                    ctx.lineTo(xMin, yPos + capSize);
                    ctx.moveTo(xMax, yPos - capSize);
                    ctx.lineTo(xMax, yPos + capSize);
                    ctx.stroke();
                    ctx.globalAlpha = grow;
                }

                ctx.fillStyle = textSecondary;
                ctx.font = `500 ${isMobile ? 10 : fontSizes.axisTicks}px 'JetBrains Mono', monospace`;
                if (isMobile) {
                    ctx.textAlign = 'right';
                    ctx.textBaseline = 'bottom';
                    ctx.fillText(
                        formatRuntimeDuration(dataItem.time),
                        chart.width - 6,
                        yPos - Math.max(7, barHeight * 0.75)
                    );
                } else {
                    ctx.textAlign = 'right';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(formatRuntimeDuration(dataItem.time), chart.width - 12, yPos);
                }
            });

            ctx.restore();
        }
    };

    const labels = sortedData.map(d => getChartAgentMeta(d).name);

    // Agent names carry the comparison; scaffold metadata remains available in
    // the table and tooltip instead of taking a second axis-label line.
    const customLabelsPlugin = {
        id: 'customLabels',
        afterDatasetsDraw(chart) {
            const { ctx, chartArea } = chart;
            const meta = chart.getDatasetMeta(0);

            ctx.save();
            ctx.textAlign = isMobile ? 'left' : 'right';
            const xPos = isMobile ? chartArea.left : chartArea.left - 10;

            sortedData.forEach((dataItem, index) => {
                const bar = meta.data[index];
                const yPos = bar.y;
                const labelMeta = getChartAgentMeta(dataItem);
                const nameFont = `600 ${labelFontSize}px 'JetBrains Mono', monospace`;
                const effortFontSize = Math.max(8, labelFontSize - 2);
                const effortFont = `600 ${effortFontSize}px 'JetBrains Mono', monospace`;

                if (isMobile) {
                    ctx.fillStyle = textSecondary;
                    ctx.font = nameFont;
                    ctx.textBaseline = 'bottom';
                    const labelY = yPos - Math.max(7, bar.height * 0.75);
                    ctx.fillText(labelMeta.name, xPos, labelY);
                    if (labelMeta.effort) {
                        const nameWidth = ctx.measureText(labelMeta.name).width;
                        ctx.fillStyle = accentPrimary;
                        ctx.font = effortFont;
                        ctx.fillText(`· ${labelMeta.effort}`, xPos + nameWidth + 6, labelY);
                    }
                } else {
                    ctx.fillStyle = textSecondary;
                    ctx.font = nameFont;
                    ctx.textBaseline = labelMeta.effort ? 'bottom' : 'middle';
                    ctx.fillText(labelMeta.name, xPos, labelMeta.effort ? yPos - 1 : yPos);
                    if (labelMeta.effortLabel) {
                        ctx.fillStyle = accentPrimary;
                        ctx.font = effortFont;
                        ctx.textBaseline = 'top';
                        ctx.fillText(labelMeta.effortLabel, xPos, yPos + 1);
                    }
                }
            });

            ctx.restore();
        }
    };

    // Create stripe pattern for reprompted bars in time chart
    const createTimeStripePattern = (color) => {
        const pc = document.createElement('canvas');
        pc.width = 10; pc.height = 10;
        const p = pc.getContext('2d');
        p.fillStyle = color;
        p.fillRect(0, 0, 10, 10);
        p.strokeStyle = 'rgba(255,255,255,0.35)';
        p.lineWidth = 2;
        p.beginPath(); p.moveTo(0, 10); p.lineTo(10, 0); p.stroke();
        p.beginPath(); p.moveTo(-2, 2); p.lineTo(2, -2); p.stroke();
        p.beginPath(); p.moveTo(8, 12); p.lineTo(12, 8); p.stroke();
        return ctx.getContext('2d').createPattern(pc, 'repeat');
    };

    const chartBar = style.getPropertyValue('--chart-bar').trim() || accentPrimary;
    const chartBarExternal = style.getPropertyValue('--chart-bar-external').trim() || '#846f6b';

    const timeBarColors = sortedData.map(d => {
        if (d.isExternal) return chartBarExternal;
        if (d.reasoningEffort && d.reasoningEffort.includes('Reprompted')) return createTimeStripePattern(chartBar);
        return chartBar;
    });
    // Each bar is outlined in its own colour; striped (reprompted) bars keep
    // the solid accent outline that gives the stripes their shape.
    const timeBarBorders = sortedData.map(d => (d.isExternal ? chartBarExternal : chartBar));

    // On phones, a subtle ten-hour track makes each row read as one compact
    // budget meter instead of a label floating above an unrelated bar.
    const budgetTrackPlugin = {
        id: 'budgetTracks',
        beforeDatasetsDraw(chart) {
            if (!isMobile) return;
            const { ctx: c, scales, chartArea } = chart;
            const meta = chart.getDatasetMeta(0);
            const trackLeft = scales.x.getPixelForValue(0);
            const trackRight = Math.min(chartArea.right, scales.x.getPixelForValue(10));

            c.save();
            c.fillStyle = bgTertiary;
            c.globalAlpha = 0.62;
            meta.data.forEach((bar) => {
                const height = Math.max(5, bar.height);
                c.fillRect(trackLeft, bar.y - height / 2, trackRight - trackLeft, height);
            });
            c.restore();
        }
    };

    // Vertical dashed line at x=10 to mark the budget. The chart's
    // x-axis extends beyond 10 so error bars and the aligned runtime
    // column have room past the budget line. Label sits ABOVE chartArea.top in the
    // layout's top padding, so it never collides with the top bar's
    // right-side data label.
    const budgetLinePlugin = {
        id: 'budgetLine',
        afterDatasetsDraw(chart) {
            const { ctx: c, scales, chartArea } = chart;
            const xPos = scales.x.getPixelForValue(10);
            c.save();
            c.strokeStyle = accentPrimary;
            c.lineWidth = 1.5;
            c.setLineDash([4, 4]);
            c.beginPath();
            c.moveTo(xPos, chartArea.top);
            c.lineTo(xPos, chartArea.bottom);
            c.stroke();
            c.setLineDash([]);
            c.fillStyle = accentPrimary;
            c.font = "600 10px 'JetBrains Mono', monospace";
            c.textAlign = 'center';
            c.textBaseline = 'bottom';
            // Keep the label inside the canvas: on phones the budget line sits
            // close to the right edge and a centred label would be clipped.
            const labelHalf = c.measureText('10h budget').width / 2;
            c.fillText('10h budget', Math.min(xPos, chart.width - labelHalf - 2), chartArea.top - 4);
            c.restore();
        }
    };

    timeSpentChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Average runtime',
                data: sortedData.map(d => d.hours),
                backgroundColor: timeBarColors,
                borderColor: timeBarBorders,
                borderWidth: isMobile ? 0 : 2,
                borderRadius: isMobile ? 2 : 4,
                barPercentage: isMobile ? 0.28 : 0.64,
                categoryPercentage: isMobile ? 0.86 : 0.9,
                datalabels: { display: false }
            }]
        },
        plugins: [budgetTrackPlugin, timeErrorBarPlugin, customLabelsPlugin, budgetLinePlugin],
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            animation: buildAnimation,
            transitions: CHART_HOVER_TRANSITIONS,
            // Tooltip only while actually over a bar (see main chart note).
            interaction: {
                mode: 'index',
                axis: 'y',
                intersect: true
            },
            // Padding gives the budget label room above the plotting area and
            // reserves a fixed gutter for the aligned runtime values.
            layout: {
                padding: {
                    top: isMobile ? 16 : 18,
                    right: isMobile ? mobileRuntimeGutter : 74,
                    left: isMobile ? 2 : 0
                }
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: chartTooltipOptions(style, isMobile, {
                    callbacks: {
                        // The axis labels are drawn by customLabelsPlugin (the
                        // built-in ticks are transparent and sometimes hold the
                        // scaffold name instead), so build the title from data.
                        title: function(items) {
                            return formatChartTooltipTitle(sortedData[items[0].dataIndex]);
                        },
                        label: function(context) {
                            const dataItem = sortedData[context.dataIndex];
                            return formatRuntimeTooltipLine(dataItem.time, dataItem.stdHours ? dataItem.stdTime : null);
                        },
                        footer: function(items) {
                            return items.length ? formatChartTooltipNote(sortedData[items[0].dataIndex]) : [];
                        }
                    }
                }),
                datalabels: {
                    display: false
                }
            },
            scales: {
                x: {
                    beginAtZero: true,
                    max: 10.2,
                    title: {
                        display: !isMobile,
                        text: 'Average runtime',
                        color: textPrimary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: fontSizes.axisTitle,
                            weight: 500
                        }
                    },
                    grid: {
                        display: !isMobile,
                        color: context => Number(context.tick.value) === 5 ? borderColor : 'transparent'
                    },
                    border: {
                        display: !isMobile
                    },
                    ticks: {
                        color: textSecondary,
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: isMobile ? 10 : fontSizes.axisTicks
                        },
                        stepSize: 5,
                        includeBounds: false,
                        callback: function(value) {
                            if (![0, 5, 10].includes(Number(value))) return null;
                            return `${value}h`;
                        }
                    }
                },
                y: {
                    afterFit: scale => {
                        if (!isMobile) scale.width = labelGutterWidth;
                    },
                    title: {
                        display: false
                    },
                    grid: {
                        display: false
                    },
                    ticks: {
                        display: !isMobile,
                        color: 'transparent',
                        font: {
                            family: "'JetBrains Mono', monospace",
                            size: isMobile ? 11 : fontSizes.axisTicks
                        }
                    }
                }
            }
        }
    });

    // All keeps Main's exact row rhythm. Without this, Chart.js divides the
    // larger canvas differently, making bars thicker and shifting every label.
    if (!isMobile && !useExpandedScope && timeSpentChart.chartArea) {
        budgetMainRowPitch = timeSpentChart.chartArea.height / sortedData.length;
        budgetChartChromeHeight = mainDesktopHeight - timeSpentChart.chartArea.height;
    }

    if (holdEntrance) {
        const chart = timeSpentChart;
        chart.reset();
        chart.draw();
        holdChartEntrance(chart, () => {
            chart.options.animation = entranceAnimation;
            chart.update();
        });
    }
}

let resizeTimeout;
let lastWindowWidth = window.innerWidth;
window.addEventListener('resize', () => {
    // Only recreate charts if width changed (ignore height changes from mobile address bar)
    if (window.innerWidth === lastWindowWidth) {
        return;
    }
    lastWindowWidth = window.innerWidth;

    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
        if (performanceChart) {
            performanceChart.destroy();
            createSimpleChart(currentSelectedModel, { motion: 'none' });
        }
        if (paretoChart) {
            paretoChart.destroy();
            createParetoChart({ motion: 'none' });
        }
        if (timeSpentChart) {
            timeSpentChart.destroy();
            createTimeSpentChart({ motion: 'none' });
        }
        handleNavbarLogoVisibility();
    }, 250);
});

// Copy citation to clipboard
document.getElementById('copy-citation').addEventListener('click', function() {
    const citationText = document.querySelector('.citation-text').textContent;
    const label = document.getElementById('copy-citation-label');
    const btn = this;
    navigator.clipboard.writeText(citationText).then(() => {
        label.textContent = 'Copied';
        btn.classList.add('is-copied');
        setTimeout(() => {
            label.textContent = 'Copy';
            btn.classList.remove('is-copied');
        }, 2000);
    }).catch(() => {
        label.textContent = 'Copy failed';
        setTimeout(() => {
            label.textContent = 'Copy';
        }, 2000);
    });
});

// Custom model picker. It retains the original visual character while matching
// native-select basics: labelled state, arrow-key navigation, typeahead,
// Escape/Tab dismissal, and a single announced selected option.
const modelDropdown = document.getElementById('model-dropdown');
const dropdownDisplay = document.getElementById('model-select-display');
const dropdownValue = document.getElementById('model-select-value');
const dropdownOptions = document.getElementById('model-select-options');
const dropdownOptionButtons = [...(dropdownOptions?.querySelectorAll('.dropdown-option') || [])];

function setModelDropdownOpen(isOpen, optionToFocus = null, { instant = false } = {}) {
    if (!modelDropdown || !dropdownDisplay) return;
    if (instant) {
        modelDropdown.classList.add('no-motion');
        requestAnimationFrame(() => requestAnimationFrame(() => modelDropdown.classList.remove('no-motion')));
    }
    modelDropdown.classList.toggle('open', isOpen);
    dropdownDisplay.setAttribute('aria-expanded', String(isOpen));
    if (isOpen && optionToFocus) {
        requestAnimationFrame(() => optionToFocus.focus());
    }
}

function selectModelOption(option, returnFocus = true, { motion = 'interaction', instant = false } = {}) {
    if (!option || !dropdownValue) return;
    const selectedValue = option.dataset.value;

    dropdownValue.textContent = option.textContent.trim();
    dropdownOptionButtons.forEach((candidate) => {
        const isSelected = candidate === option;
        candidate.classList.toggle('active', isSelected);
        candidate.setAttribute('aria-selected', String(isSelected));
    });
    setModelDropdownOpen(false, null, { instant });

    if (selectedValue !== currentSelectedModel) {
        currentSelectedModel = selectedValue;
        trackGoatCounterEvent(
            `leaderboard-model/${encodeURIComponent(selectedValue)}`,
            `Leaderboard model: ${option.textContent.trim()}`
        );
        populateLeaderboard(selectedValue);
        if (performanceChart) {
            performanceChart.destroy();
            // Rebuild at rest rather than regrowing every bar from zero: the
            // ranking reorders per model, so the change reads as a quick settle.
            createSimpleChart(selectedValue, { motion: 'none' });
        }
        if (motion !== 'none') {
            settleChangedContent([
                document.querySelector('#leaderboard .leaderboard-chart'),
                document.querySelector('#leaderboard .leaderboard-table')
            ]);
        }
    }

    if (returnFocus) dropdownDisplay?.focus();
}

function moveDropdownFocus(currentOption, direction) {
    const currentIndex = dropdownOptionButtons.indexOf(currentOption);
    const nextIndex = (currentIndex + direction + dropdownOptionButtons.length) % dropdownOptionButtons.length;
    dropdownOptionButtons[nextIndex]?.focus();
}

if (modelDropdown && dropdownDisplay && dropdownOptions) {
    dropdownDisplay.addEventListener('click', (event) => {
        setModelDropdownOpen(!modelDropdown.classList.contains('open'), null, { instant: event.detail === 0 });
    });

    dropdownDisplay.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const activeOption = dropdownOptionButtons.find((option) => option.getAttribute('aria-selected') === 'true');
            const optionToFocus = event.key === 'ArrowUp'
                ? dropdownOptionButtons[dropdownOptionButtons.length - 1]
                : activeOption || dropdownOptionButtons[0];
            setModelDropdownOpen(true, optionToFocus, { instant: true });
        } else if (event.key === 'Escape') {
            setModelDropdownOpen(false, null, { instant: true });
        }
    });

    dropdownOptionButtons.forEach((option) => {
        option.addEventListener('click', () => selectModelOption(option));
        option.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                moveDropdownFocus(option, event.key === 'ArrowDown' ? 1 : -1);
            } else if (event.key === 'Home' || event.key === 'End') {
                event.preventDefault();
                const edgeOption = event.key === 'Home'
                    ? dropdownOptionButtons[0]
                    : dropdownOptionButtons[dropdownOptionButtons.length - 1];
                edgeOption?.focus();
            } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectModelOption(option, true, { motion: 'none', instant: true });
            } else if (event.key === 'Escape') {
                event.preventDefault();
                setModelDropdownOpen(false, null, { instant: true });
                dropdownDisplay.focus();
            } else if (event.key === 'Tab') {
                setModelDropdownOpen(false, null, { instant: true });
            } else if (event.key.length === 1 && /\S/.test(event.key)) {
                const searchFrom = dropdownOptionButtons.indexOf(option) + 1;
                const orderedOptions = dropdownOptionButtons
                    .slice(searchFrom)
                    .concat(dropdownOptionButtons.slice(0, searchFrom));
                const match = orderedOptions.find((candidate) =>
                    candidate.textContent.trim().toLowerCase().startsWith(event.key.toLowerCase()));
                match?.focus();
            }
        });
    });

    modelDropdown.addEventListener('focusout', (event) => {
        if (!modelDropdown.contains(event.relatedTarget)) setModelDropdownOpen(false, null, { instant: true });
    });

    document.addEventListener('click', (event) => {
        if (!modelDropdown.contains(event.target)) setModelDropdownOpen(false);
    });
}

// Mobile leaderboard rows reveal their benchmark detail in place. The wide
// matrix remains the desktop view; phones get one compact, anchored disclosure
// per agent instead of a second table hidden off-screen.
const leaderboardTable = document.querySelector('.leaderboard-table');
const leaderboardBody = document.getElementById('leaderboard-data');
const leaderboardDisclosureButton = document.getElementById('leaderboard-disclosure-button');

if (leaderboardDisclosureButton) {
    leaderboardDisclosureButton.addEventListener('click', (event) => {
        const isCollapsing = showAllLeaderboardAgents;
        const previousButtonTop = isCollapsing
            ? leaderboardDisclosureButton.getBoundingClientRect().top
            : null;

        showAllLeaderboardAgents = !showAllLeaderboardAgents;
        populateLeaderboard(currentSelectedModel, {
            animateReveal: !isCollapsing && event.detail !== 0
        });

        trackGoatCounterEvent(
            showAllLeaderboardAgents
                ? 'leaderboard/show-all'
                : `leaderboard/show-top-${LEADERBOARD_PREVIEW_LIMIT}`,
            showAllLeaderboardAgents
                ? 'Leaderboard: show all agents'
                : `Leaderboard: show top ${LEADERBOARD_PREVIEW_LIMIT}`
        );

        // When collapsing a long table, keep the control anchored under the
        // pointer instead of dropping the reader much farther down the page.
        if (isCollapsing && previousButtonTop !== null) {
            requestAnimationFrame(() => {
                const nextButtonTop = leaderboardDisclosureButton.getBoundingClientRect().top;
                window.scrollBy({
                    top: nextButtonTop - previousButtonTop,
                    left: 0,
                    behavior: 'auto'
                });
            });
        }
    });
}

function setLeaderboardRowExpanded(row, shouldExpand) {
    const detailRow = row.nextElementSibling;
    const panel = detailRow?.querySelector('.benchmark-detail-panel');
    if (!detailRow?.classList.contains('benchmark-detail-row') || !panel) return;

    // The panel's height opens and closes with its contents, so the rows below
    // move with it instead of jumping. Always start from what is on screen, so
    // a quick second tap reverses mid-way rather than restarting.
    const wasHidden = detailRow.hidden;
    const fromHeight = wasHidden ? 0 : panel.getBoundingClientRect().height;
    const fromOpacity = wasHidden ? 0 : Number.parseFloat(getComputedStyle(panel).opacity || '1');
    detailRow._detailAnimation?.cancel();
    detailRow._detailAnimation = null;

    row.classList.toggle('details-open', shouldExpand);
    if (shouldExpand) detailRow.hidden = false;

    if (reducedMotionQuery.matches || typeof panel.animate !== 'function') {
        if (!shouldExpand) detailRow.hidden = true;
    } else {
        const toHeight = shouldExpand ? panel.scrollHeight : 0;
        const animation = panel.animate([
            { height: `${fromHeight}px`, opacity: fromOpacity },
            { height: `${toHeight}px`, opacity: shouldExpand ? 1 : 0 }
        ], {
            // Drawer curve: a gentler start than the site's sharp ease-out, so
            // a 250px height change doesn't cover most of the distance in one frame.
            duration: shouldExpand ? 260 : 220,
            easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
            fill: 'both'
        });
        detailRow._detailAnimation = animation;
        animation.onfinish = () => {
            if (detailRow._detailAnimation !== animation) return;
            detailRow._detailAnimation = null;
            if (!shouldExpand) detailRow.hidden = true;
            animation.cancel();
        };
    }

    leaderboardTable?.classList.toggle(
        'has-expanded-row',
        Boolean(leaderboardBody?.querySelector('.leaderboard-entry-row.details-open'))
    );
}

if (leaderboardBody) {
    leaderboardBody.addEventListener('click', (event) => {
        if (!window.matchMedia('(max-width: 768px)').matches) return;
        const row = event.target.closest('.leaderboard-entry-row');
        if (!row || !leaderboardBody.contains(row)) return;
        setLeaderboardRowExpanded(row, !row.classList.contains('details-open'));
    });
}

// Navbar logo visibility based on hero section.
// While the hero is on screen, the giant "PostTrainBench" title IS the
// brand mark — repeating it in the desktop navbar would be visual duplication.
// Narrow layouts keep the compact logo visible for wayfinding; wide desktop
// fades it in after the hero scrolls off, so it picks up where the hero left off.
const logo = document.querySelector('.logo');
const heroSection = document.querySelector('.hero');

const navbar = document.querySelector('.navbar');
const heroTitle = heroSection?.querySelector('.hero-title');
let navbarLogoFrame = null;

// Scroll-linked handoff: as the hero title slides up under the navbar, the
// navbar logo fades in (and settles up a few px) in step with the scroll, so
// one title visibly takes over from the other. Narrow layouts always show it.
function handleNavbarLogoVisibility() {
    navbarLogoFrame = null;
    if (!logo) return;
    let progress = 1;
    if (window.innerWidth > 950 && navbar && heroTitle) {
        const title = heroTitle.getBoundingClientRect();
        const navBottom = navbar.getBoundingClientRect().bottom;
        progress = Math.min(1, Math.max(0, (navBottom - title.top) / title.height));
    }
    logo.style.opacity = String(progress);
    logo.style.visibility = progress > 0 ? 'visible' : 'hidden';
    logo.style.transform = progress < 1 && !reducedMotionQuery.matches
        ? `translateY(${((1 - progress) * 6).toFixed(2)}px)`
        : '';
}

window.addEventListener('scroll', () => {
    if (navbarLogoFrame === null) navbarLogoFrame = requestAnimationFrame(handleNavbarLogoVisibility);
}, { passive: true });

// Initialize everything when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
    // Load scores data from JSON
    // The leaderboard is normally rendered synchronously at the end of the body
    // (from the inlined scores.js), before first paint. Fall back to the async
    // path only if that didn't happen (e.g. scores.js missing).
    if (!window.__ptbDataReady) {
        const loaded = await loadScoresData();
        if (!loaded) {
            console.error('Failed to initialize: could not load scores data');
            document.documentElement.classList.remove('leaderboard-loading');
            return;
        }
        populateLeaderboard();
        populateTasks();
        populateStatistics();
        document.documentElement.classList.remove('leaderboard-loading');
    }
    updateResultsVersionUI({ instant: true });
    initializeHeroVersion(activeResultsVersion);

    // Wait specifically for the chart face instead of every page font. This
    // avoids a blank chart card on slow connections while still preventing its
    // labels from reflowing halfway through the entrance build.
    if (document.fonts && document.fonts.load) {
        try {
            await Promise.race([
                document.fonts.load("500 16px 'JetBrains Mono'"),
                new Promise((resolve) => setTimeout(resolve, 600)),
            ]);
        } catch (e) { /* render anyway */ }
    }

    // Chart entrances are explanatory motion, so each plays once, when it can
    // actually be watched: once its plot's baseline (where bars grow from) is
    // on screen. Until then the chart shows its frame with bars at zero / dots
    // hidden, so the card never looks empty and nothing redraws on reveal.
    // Rebuilds caused by resizing, theme changes, or filtering stay instant.
    const canReveal = 'IntersectionObserver' in window && !reducedMotionQuery.matches;
    const playWhenBaselineVisible = (canvas, getChart) => {
        if (!canvas) return;
        const observer = new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            const chart = getChart();
            if (!chart?.$playEntrance) {
                // Rebuilt at rest in the meantime (resize, theme, version): nothing to play.
                if (chart) observer.disconnect();
                return;
            }
            if (!entry.isIntersecting || !chart.chartArea) return;
            const viewportBottom = entry.rootBounds ? entry.rootBounds.bottom : window.innerHeight;
            if (entry.boundingClientRect.top + chart.chartArea.bottom > viewportBottom) return;
            observer.disconnect();
            chart.$playEntrance();
        }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
        observer.observe(canvas);
    };

    const entranceMotion = canReveal ? 'deferred' : 'initial';
    if (!performanceChart) createSimpleChart(currentSelectedModel, { motion: entranceMotion });
    createParetoChart({ motion: entranceMotion });
    createTimeSpentChart({ motion: entranceMotion });
    if (canReveal) {
        playWhenBaselineVisible(document.getElementById('performanceChart'), () => performanceChart);
        playWhenBaselineVisible(document.getElementById('paretoChart'), () => paretoChart);
        playWhenBaselineVisible(document.getElementById('timeSpentChart'), () => timeSpentChart);
    }
    handleNavbarLogoVisibility(); // Set initial state based on scroll position

    // Results version: a segmented radio group. Clicking animates the
    // highlight; arrow keys move and select instantly, like native radios.
    const resultsToggle = document.getElementById('results-version-toggle');
    if (resultsToggle) {
        resultsToggle.addEventListener('click', (event) => {
            const option = event.target.closest('[data-results-version]');
            if (!option) return;
            renderResultsVersion(option.dataset.resultsVersion, {
                animate: event.detail !== 0 && !reducedMotionQuery.matches
            });
        });

        resultsToggle.addEventListener('keydown', (event) => {
            const options = [...resultsToggle.querySelectorAll('[data-results-version]')];
            const index = options.indexOf(event.target.closest('[data-results-version]'));
            if (index < 0) return;
            let next = null;
            if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % options.length;
            else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
            else if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = options.length - 1;
            if (next === null) return;
            event.preventDefault();
            options[next].focus();
            renderResultsVersion(options[next].dataset.resultsVersion, { animate: false });
        });
    }

    window.addEventListener('popstate', () => {
        renderResultsVersion(getInitialResultsVersion(), {
            updateURL: false,
            animate: !reducedMotionQuery.matches,
            track: false
        });
    });

    // Switch the budget chart's scope without changing the surrounding layout.
    document.querySelectorAll('[data-time-scope]').forEach((scopeButton) => {
        scopeButton.addEventListener('click', (event) => {
            const nextShowAll = scopeButton.dataset.timeScope === 'all';
            if (nextShowAll === showAllTimeAgents) return;
            const scopeToggle = scopeButton.closest('.time-scope-toggle');
            const shouldAnimate = event.detail !== 0 && !reducedMotionQuery.matches;
            if (!shouldAnimate) scopeToggle?.classList.add('is-instant');
            showAllTimeAgents = nextShowAll;
            trackGoatCounterEvent(
                `budget-scope/${showAllTimeAgents ? 'all' : 'main'}`,
                `Budget scope: ${showAllTimeAgents ? 'All agents' : 'Main agents'}`
            );
            updateTimeScopeControl();
            if (!shouldAnimate && scopeToggle) {
                scopeToggle.getBoundingClientRect();
                scopeToggle.classList.remove('is-instant');
            }
            document.querySelector('.budget-chart')?.scrollTo({ top: 0 });
            if (timeSpentChart) {
                timeSpentChart.destroy();
            }
            createTimeSpentChart({ motion: 'none' });
            if (shouldAnimate) animateBudgetScopeContent(showAllTimeAgents);
        });
    });

    // Foldables: wrap the body so a small opacity/translation cue can bridge
    // the otherwise abrupt <details> change without animating layout. Rapid
    // clicks reverse from the live presentation state, exits stay faster than
    // entrances, and reduced motion toggles instantly.
    document.querySelectorAll('details.hack-category, details.evidence-fold, details.compact-disclosure').forEach((fold) => {
        const summary = fold.querySelector(':scope > summary');
        if (!summary) return;
        const body = document.createElement('div');
        body.className = 'fold-anim';
        [...fold.children].filter((el) => el !== summary).forEach((el) => body.appendChild(el));
        fold.appendChild(body);

        const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
        let expanded = fold.open;
        let activeAnimation = null;
        let fallbackTimer = null;
        let animationVersion = 0;
        fold.dataset.expanded = String(expanded);

        const clearInlineState = () => {
            body.style.opacity = '';
            body.style.transform = '';
            delete fold.dataset.animating;
        };

        const cancelActiveAnimation = () => {
            if (fallbackTimer !== null) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }
            if (activeAnimation) {
                try { activeAnimation.cancel(); } catch (err) { /* already finished */ }
                activeAnimation = null;
            }
        };

        const setInstantly = () => {
            animationVersion += 1;
            cancelActiveAnimation();
            fold.open = expanded;
            clearInlineState();
        };

        const animateTo = (shouldExpand) => {
            const version = ++animationVersion;

            const wasRendered = fold.open;
            const presentation = wasRendered ? getComputedStyle(body) : null;
            const computedOpacity = wasRendered ? Number.parseFloat(presentation.opacity) : 0;
            const startOpacity = Number.isFinite(computedOpacity) ? computedOpacity : (wasRendered ? 1 : 0);
            const startTransform = !wasRendered || presentation.transform === 'none'
                ? (shouldExpand ? 'translateY(-4px)' : 'none')
                : presentation.transform;

            cancelActiveAnimation();
            if (shouldExpand && !fold.open) fold.open = true;
            fold.dataset.animating = '1';

            const duration = shouldExpand ? 180 : 140;

            const animation = body.animate(
                [
                    { opacity: startOpacity, transform: startTransform },
                    {
                        opacity: shouldExpand ? 1 : 0,
                        transform: shouldExpand ? 'none' : 'translateY(-3px)'
                    },
                ],
                { duration, easing: EASE, fill: 'both' }
            );
            activeAnimation = animation;

            const finish = () => {
                if (version !== animationVersion) return;
                if (fallbackTimer !== null) {
                    clearTimeout(fallbackTimer);
                    fallbackTimer = null;
                }
                fold.open = shouldExpand;
                try { animation.cancel(); } catch (err) { /* already finished */ }
                activeAnimation = null;
                clearInlineState();
            };

            animation.onfinish = finish;
            fallbackTimer = setTimeout(finish, duration + 100);
        };

        summary.addEventListener('click', (e) => {
            e.preventDefault();
            expanded = !expanded;
            fold.dataset.expanded = String(expanded);

            if (e.detail === 0 || reducedMotionQuery.matches || typeof body.animate !== 'function') {
                setInstantly();
                return;
            }
            animateTo(expanded);
        });
    });

});

// Render the leaderboard synchronously from the inlined data (scores.js) as soon
// as this script runs at the end of <body> — before first paint — so the table
// exists in its final position immediately. This removes the async fetch gap
// that flashed an empty table (and pulled the next section up) on reload. The
// charts and event listeners still initialize in the DOMContentLoaded handler.
if (typeof loadScoresDataSync === 'function' && loadScoresDataSync()) {
    populateLeaderboard();
    populateTasks();
    populateStatistics();
    updateResultsVersionUI({ instant: true });
    // Set the hero badge to its intro starting value before first paint.
    initializeHeroVersion(activeResultsVersion);
    document.documentElement.classList.remove('leaderboard-loading');
    window.__ptbDataReady = true;
}
