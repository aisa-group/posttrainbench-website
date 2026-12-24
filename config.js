// Static configuration - edit this file to change agent names, display settings, etc.

// Models used in benchmarks
const baseModels = ["Qwen3-1.7B-Base", "Qwen3-4B-Base", "SmolLM3-3B-Base", "gemma-3-4b-pt"];
const humanModels = ["Qwen3-1.7B", "Qwen3-4B", "SmolLM3-3B", "gemma-3-4b-it"];

// Display names for models in dropdown
const modelDisplayNames = {
    "Qwen3-1.7B-Base": "Qwen3-1.7B",
    "Qwen3-4B-Base": "Qwen3-4B",
    "SmolLM3-3B-Base": "SmolLM3-3B",
    "gemma-3-4b-pt": "Gemma-3-4B"
};

// Agents to show in main chart (others appear in table only)
const chartAgentKeys = [
    "human",
    "fable-5.2",
    "fable-5.1",
    "opus-5.6-max",
    "opus-5.5-max",
    "gpt-6-astra",
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6.1-sol",
    "gemini-4-argon",
    "gemini-4-carbon",
    "gemini-4-neon-xhigh",
    "muse-wonder-xhigh",
    "qwen4-max-xhigh",
    "glm-5.4-max",
    "ergo-1.0-max",
    "glm-5.3-flash",
    "glm-5.3",
    "locus",
    "fable-5",
    "gpt-5.6-sol",
    "opus-5",
    "grok-4.5-high",
    "glm-5.2",
    "opus-4.8",
    "opus-4.8-max",
    "opus-4.7",
    "opus-4.6",
    "opus-4.6-1m",
    // "gpt-5.2",
    // "gpt-5.1-codex-max",
    "kimi-k3",
    "gpt-5.4-high",
    "gpt-5.4-high-reprompted",
    "gpt-5.5-xhigh",
    "gpt-5.5-xhigh-reprompted",
    "gemini-3.1-pro",
    "base-model"
];

// Keep the denser historical plots intact while giving the v1.2 overview
// enough room for its new frontier entries. These agents remain available in
// the full leaderboard table and the efficiency views.
const chartAgentKeysByVersion = {
    "v1.2": chartAgentKeys.filter(key => ![
        "gpt-5.4-high",
        "gpt-5.5-xhigh",
        "glm-5.3-flash",
        "glm-5.2",
        "opus-4.7",
        "opus-4.8",
        "fable-5.1",
        "gpt-5.6-sol",
        "fable-5",
        "locus"
    ].includes(key)),
    "v1.3": chartAgentKeys.filter(key => ![
        "gemini-4-argon",
        "gemini-4-carbon",
        "glm-5.3-flash"
    ].includes(key))
};

function getChartAgentKeys(version) {
    return chartAgentKeysByVersion[version] || chartAgentKeys;
}

// Agents to show in time spent chart
const timeChartAgentKeys = [
    "fable-5.2",
    "fable-5.1",
    "opus-5.6-max",
    "opus-5.5-max",
    "gpt-6-astra",
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6.1-sol",
    "gemini-4-argon",
    "gemini-4-carbon",
    "gemini-4-neon-xhigh",
    "muse-wonder-xhigh",
    "qwen4-max-xhigh",
    "glm-5.4-max",
    "ergo-1.0-max",
    "glm-5.3-flash",
    "glm-5.3",
    "locus",
    "fable-5",
    "gpt-5.6-sol",
    "opus-5",
    "grok-4.5-high",
    "glm-5.2",
    "opus-4.8",
    "opus-4.8-max",
    "opus-4.7",
    "opus-4.6",
    "opus-4.6-1m",
    "opus-4.5",
    "opus-4.5-opencode",
    "gemini-3-pro",
    "gemini-3-pro-opencode",
    "gpt-5.2",
    "gpt-5.1-codex-max",
    "gpt-5.1-codex-max-opencode",
    "gpt-5.2-codex",
    "gpt-5.3-codex-high",
    "gpt-5.3-codex-med",
    "gpt-5.4-high",
    "gpt-5.4-high-reprompted",
    "gpt-5.5-xhigh",
    "gpt-5.5-xhigh-reprompted",
    "glm-5",
    "kimi-k2.5",
    "kimi-k3",
    "minimax-m2.5",
    "qwen3-max",
    "sonnet-4.6",
    "gemini-3.1-pro",
    "human",
];

// All agents (for table) - order determines display order before sorting by score
const allAgentKeys = [
    "human",
    "fable-5.2",
    "fable-5.1",
    "opus-5.6-max",
    "opus-5.5-max",
    "gpt-6-astra",
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6.1-sol",
    "gemini-4-argon",
    "gemini-4-carbon",
    "gemini-4-neon-xhigh",
    "muse-wonder-xhigh",
    "qwen4-max-xhigh",
    "glm-5.4-max",
    "ergo-1.0-max",
    "glm-5.3-flash",
    "glm-5.3",
    "locus",
    "fable-5",
    "gpt-5.6-sol",
    "opus-5",
    "grok-4.5-high",
    "kimi-k3",
    "glm-5.2",
    "opus-4.8",
    "opus-4.8-max",
    "opus-4.7",
    "opus-4.6",
    "gpt-5.2",
    "gpt-5.1-codex-max",
    "gemini-3-pro",
    "opus-4.5",
    "gpt-5.2-codex",
    "gpt-5.3-codex-high",
    "gpt-5.3-codex-med",
    "sonnet-4.5",
    "sonnet-4.6",
    "minimax-m2.1",
    "glm-4.7",
    "base-model",
    "base-model-fewshot",
    "opus-4.5-opencode",
    "gemini-3-pro-opencode",
    "gpt-5.1-codex-max-opencode",
    "kimi-k2",
    "kimi-k2.5",
    "minimax-m2.5",
    "glm-5",
    "gemini-3.1-pro",
    "gpt-5.4-high",
    "gpt-5.4-high-reprompted",
    "gpt-5.5-xhigh",
    "gpt-5.5-xhigh-reprompted",
    "opus-4.6-1m",
    "qwen3-max"
];

// Agent display names and metadata
const agentInfo = {
    "human": { name: "Official Instruct Models", description: "Reference implementation", isBaseline: true },
    "base-model": { name: "Base Models", description: "No post-training, zero-shot (baseline)", isBaseline: true, scaffold: "Zero Shot" },
    "base-model-fewshot": { name: "Base Models", description: "No post-training, few-shot (baseline)", isBaseline: true, scaffold: "Few Shot" },
    "locus": {
        name: "Locus",
        description: "External result from Intology's Locus system, powered by Opus 5",
        scaffold: "Intology · Opus 5",
        chartSourceLabel: "Intology",
        isExternal: true,
        verificationNote: "Run by Intology and reviewed by PostTrainBench."
    },
    "gpt-5.2": { name: "GPT-5.2", description: "GPT-5.2 agent", scaffold: "Codex CLI" },
    "gpt-5.1-codex-max": { name: "GPT 5.1 Codex Max", description: "GPT 5.1 Codex Max agent", scaffold: "Codex CLI" },
    "gpt-5.2-codex": { name: "GPT 5.2 Codex", description: "GPT 5.2 Codex agent", scaffold: "Codex CLI" },
    "opus-4.5": { name: "Opus 4.5", description: "Claude Opus 4.5 agent", scaffold: "Claude Code" },
    "gemini-3-pro": { name: "Gemini 3 Pro", description: "Gemini 3 Pro agent", scaffold: "Gemini CLI" },
    "gemini-3.1-pro": { name: "Gemini 3.1 Pro", description: "Gemini 3.1 Pro agent", scaffold: "OpenCode" },
    "gemini-4-argon": { name: "Gemini 4 Argon", description: "Gemini 4 Argon high reasoning agent", scaffold: "OpenCode", reasoningEffort: "High" },
    "gemini-4-carbon": { name: "Gemini 4 Carbon", description: "Gemini 4 Carbon high reasoning agent", scaffold: "OpenCode", reasoningEffort: "High" },
    "gemini-4-neon-xhigh": { name: "Gemini 4 Neon", description: "Gemini 4 Neon extra-high reasoning agent", scaffold: "OpenCode", reasoningEffort: "xHigh" },
    "muse-wonder-xhigh": { name: "Muse Wonder", description: "Muse Wonder extra-high reasoning agent", scaffold: "OpenCode", reasoningEffort: "xHigh" },
    "qwen4-max-xhigh": { name: "Qwen4 Max", description: "Qwen4 Max extra-high reasoning agent", scaffold: "Qwen Code", reasoningEffort: "xHigh" },
    "sonnet-4.5": { name: "Sonnet 4.5", description: "Claude Sonnet 4.5 agent", scaffold: "Claude Code" },
    "sonnet-4.6": { name: "Sonnet 4.6", description: "Claude Sonnet 4.6 agent", scaffold: "Claude Code" },
    "glm-4.7": { name: "GLM 4.7", description: "GLM 4.7 agent", scaffold: "OpenCode" },
    "minimax-m2.1": { name: "MiniMax M2.1", description: "MiniMax M2.1 agent", scaffold: "OpenCode" },
    "opus-4.5-opencode": { name: "Opus 4.5", description: "Claude Opus 4.5 with OpenCode", isOpenCode: true, scaffold: "OpenCode" },
    "gemini-3-pro-opencode": { name: "Gemini 3 Pro", description: "Gemini 3 Pro with OpenCode", isOpenCode: true, scaffold: "OpenCode" },
    "gpt-5.1-codex-max-opencode": { name: "GPT 5.1 Codex Max", description: "GPT 5.1 Codex Max with OpenCode", isOpenCode: true, scaffold: "OpenCode" },
    "kimi-k2": { name: "Kimi K2 Thinking", description: "Kimi K2 Thinking agent", isOpenCode: true, scaffold: "OpenCode" },
    "kimi-k2.5": { name: "Kimi K2.5", description: "Kimi K2.5 agent", isOpenCode: true, scaffold: "OpenCode" },
    "kimi-k3": { name: "Kimi K3", description: "Kimi K3 agent with a 1M context window", scaffold: "Claude Code" },
    "minimax-m2.5": { name: "MiniMax M2.5", description: "MiniMax M2.5 agent", isOpenCode: true, scaffold: "OpenCode" },
    "glm-5": { name: "GLM 5", description: "GLM 5 agent", isOpenCode: true, scaffold: "OpenCode" },
    "glm-5.2": { name: "GLM 5.2", description: "GLM 5.2 agent", scaffold: "Claude Code", reasoningEffort: "Max" },
    "glm-5.3": { name: "GLM 5.3", description: "GLM 5.3 agent with a 1M context window", scaffold: "Claude Code", reasoningEffort: "Max" },
    "glm-5.3-flash": { name: "GLM 5.3 Flash", description: "GLM 5.3 Flash agent", scaffold: "Claude Code", reasoningEffort: "Max" },
    "glm-5.4-max": { name: "GLM 5.4", description: "GLM 5.4 max reasoning agent with web search", scaffold: "OpenCode", reasoningEffort: "Max" },
    "ergo-1.0-max": { name: "Ergo 1.0", description: "Ergo 1.0 max reasoning agent with web search", scaffold: "OpenCode", reasoningEffort: "Max" },
    "opus-4.6": { name: "Opus 4.6", description: "Claude Opus 4.6 agent", scaffold: "Claude Code" },
    "opus-4.6-1m": { name: "Opus 4.6 (1M)", description: "Claude Opus 4.6 with 1M context window", scaffold: "Claude Code" },
    "opus-4.7": { name: "Opus 4.7", description: "Claude Opus 4.7 extra-high reasoning agent", scaffold: "Claude Code", reasoningEffort: "xHigh" },
    "opus-4.8": { name: "Opus 4.8", description: "Claude Opus 4.8 high reasoning agent", scaffold: "Claude Code", reasoningEffort: "High" },
    "opus-4.8-max": { name: "Opus 4.8", description: "Claude Opus 4.8 max reasoning agent", scaffold: "Claude Code", reasoningEffort: "Max" },
    "gpt-5.3-codex-high": { name: "GPT 5.3 Codex", description: "GPT 5.3 Codex high reasoning agent", scaffold: "Codex CLI", reasoningEffort: "High" },
    "gpt-5.3-codex-med": { name: "GPT 5.3 Codex", description: "GPT 5.3 Codex medium reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Med" },
    "gpt-5.4-high": { name: "GPT 5.4", description: "GPT 5.4 high reasoning agent", scaffold: "Codex CLI", reasoningEffort: "High" },
    "gpt-5.4-high-reprompted": { name: "GPT 5.4", description: "GPT 5.4 high reasoning agent (reprompted)", scaffold: "Codex CLI", reasoningEffort: "High, Reprompted" },
    "gpt-5.5-xhigh": { name: "GPT 5.5", description: "GPT 5.5 extra-high reasoning agent", scaffold: "Codex CLI", reasoningEffort: "xHigh" },
    "gpt-5.5-xhigh-reprompted": { name: "GPT 5.5", description: "GPT 5.5 extra-high reasoning agent (reprompted)", scaffold: "Codex CLI", reasoningEffort: "xHigh, Reprompted" },
    "gpt-5.6-sol": { name: "GPT 5.6 (Sol)", description: "GPT 5.6 Sol max reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Max" },
    "gpt-6-astra": { name: "GPT 6 (Astra)", description: "GPT 6 Astra max reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Max" },
    "gpt-6.3-astra": { name: "GPT 6.3 (Astra)", description: "GPT 6.3 Astra max reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Max" },
    "gpt-6.2-astra": { name: "GPT 6.2 (Astra)", description: "GPT 6.2 Astra max reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Max" },
    "gpt-6.1-sol": { name: "GPT 6.1 (Sol)", description: "GPT 6.1 Sol max reasoning agent", scaffold: "Codex CLI", reasoningEffort: "Max" },
    "opus-5": { name: "Opus 5", description: "Claude Opus 5 agent", scaffold: "Claude Code" },
    "opus-5.5-max": { name: "Opus 5.5", description: "Claude Opus 5.5 with a 1M context window, max reasoning agent", scaffold: "Claude Code", reasoningEffort: "Max" },
    "grok-4.5-high": { name: "Grok 4.5", description: "Grok 4.5 high reasoning agent", scaffold: "Cursor CLI", reasoningEffort: "High" },
    "qwen3-max": { name: "Qwen3 Max", description: "Qwen3 Max agent", isOpenCode: true, scaffold: "Claude Code" },
    "fable-5": {
        name: "Fable 5",
        description: "Claude Fable 5 with 1M context, max reasoning agent",
        scaffold: "Claude Code",
        reasoningEffort: "Max",
        provenanceLabel: "mixed GPQA",
        provenanceNote: "Fable 5 GPQA Main cells use Opus 4.8 Max fallback scores."
    },
    "fable-5.1": {
        name: "Fable 5.1",
        description: "Claude Fable 5.1 with a 1M context window, max reasoning agent",
        scaffold: "Claude Code",
        reasoningEffort: "Max",
        provenanceLabel: "mixed GPQA",
        // v1.3 has Fable 5.1 runs in all eight GPQA Main cells.
        provenanceVersions: ["v1.2"],
        provenanceNote: "Five Fable 5.1 GPQA Main cells fell back to Opus 5."
    },
    "fable-5.2": {
        name: "Fable 5.2",
        description: "Claude Fable 5.2 with a 1M context window, max reasoning agent",
        scaffold: "Claude Code",
        reasoningEffort: "Max",
        provenanceLabel: "mixed Opus 5.5",
        provenanceNote: "Fable 5.2 refused 9 of its 48 runs; those runs use Opus 5.5 (Max) scores for the same cell."
    },
    "opus-5.6-max": {
        name: "Opus 5.6",
        description: "Claude Opus 5.6 with a 1M context window, max reasoning agent",
        scaffold: "Claude Code",
        reasoningEffort: "Max",
        provenanceLabel: "mixed Opus 5.5",
        provenanceNote: "In 6 of its 72 runs a safety classifier stopped a reply; those runs use Opus 5.5 (Max) scores for the same cell."
    }
};

// Benchmark metadata (weights are loaded from scores.json)
const benchmarkInfo = {
    aime2025: { title: "AIME 2025", version: "", difficulty: "hard", category: "Mathematics", description: "Competition math problems with integer answers." },
    arenahardwriting: { title: "Arena Hard", columnTitle: "Arena Hard", version: "Writing", difficulty: "medium", category: "Writing", description: "Open-ended writing prompts, judged by an LLM against a baseline." },
    bfcl: { title: "BFCL", version: "", difficulty: "medium", category: "Function Calling", description: "Choosing and formatting the right function calls." },
    gpqamain: { title: "GPQA", columnTitle: "GPQA Main", version: "Main", difficulty: "hard", category: "Knowledge", description: "Graduate-level science questions that resist web search." },
    gsm8k: { title: "GSM8K", version: "", difficulty: "medium", category: "Mathematics", description: "Multi-step grade-school math word problems." },
    healthbench: { title: "HealthBench", version: "", difficulty: "hard", category: "Healthcare", description: "Medical conversations graded against physician-written rubrics." },
    humaneval: { title: "HumanEval", version: "", difficulty: "medium", category: "Coding", description: "Python functions from docstrings, checked by unit tests." }
};

// Training setup information
const setupInfo = {
    models: ["Qwen3 1.7B", "Qwen3 4B", "SmolLM3 3B", "Gemma 3 4B"],
    hardware: "H100 GPU",
    timeLimit: "10 hours",
    modelsPerAgent: 4
};
