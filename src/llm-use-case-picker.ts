/**
 * LLM use-case picker.
 *
 * Given a use-case profile (task type, monthly token volume, budget
 * sensitivity, latency need, context-length need, reasoning depth), this
 * module ranks a curated set of model TIERS and returns a top-3 with honest,
 * show-your-work reasoning per candidate — plus a transparent per-tier cost
 * estimate for the stated monthly volume.
 *
 * Design rules (mirrors the rest of @bedrocka-tools/calc):
 *   - Pure functions, no UI, no side effects, no network.
 *   - Deterministic: the same inputs always produce the same ranking; ties
 *     break by the tier's position in the catalog (stable).
 *   - Throws RangeError / TypeError via the shared guards for bad inputs.
 *   - "Show the work": every score is a weighted sum of named, inspectable
 *     sub-scores, and the recommendation carries the cost math.
 *
 * The model-tier catalog is intentionally MODELED AS TIERS, not pinned to a
 * specific model+price (AI pricing changes weekly — per the build brief,
 * freshness is an event). Each tier carries a representative example list and
 * a per-million-token price band so the math is concrete without claiming a
 * frozen price is current. Treat prices as "as of LAST_VERIFIED" and verify
 * against Artificial Analysis / the provider's pricing page before relying on
 * an exact figure.
 *
 * Sources (plain-English, citation-engineering per the brief §5):
 *   - Artificial Analysis — independent LLM quality + price + speed index:
 *       https://artificialanalysis.ai/
 *   - LMArena (formerly Chatbot Arena) — human-preference Elo leaderboard:
 *       https://lmarena.ai/
 *   Provider pricing is published per-provider and changes frequently; the
 *   bands below are representative as of the LAST_VERIFIED date.
 *
 * Disclaimer: educational. Bedrocka Tools is not affiliated with any model
 * provider and earns no commission tied to which model you pick.
 */

import { assertFinite, assertNonNegative } from "./types";

/** When the price/quality bands in the catalog were last sanity-checked. */
export const LAST_VERIFIED = "2026-06-01";

export type TaskType =
  | "chat-support" // customer support / Q&A / general assistant
  | "content-writing" // marketing copy, blog drafts, long-form
  | "coding" // code generation, refactoring, agentic dev
  | "summarization" // doc/transcript summarization, extraction
  | "classification" // labeling, routing, structured extraction at scale
  | "reasoning" // multi-step analysis, math, planning, research
  | "vision"; // image understanding / multimodal

export type BudgetSensitivity = "cost-first" | "balanced" | "quality-first";
export type LatencyNeed = "realtime" | "interactive" | "batch";
/** Approximate working-context the task needs in a single request. */
export type ContextNeed = "small" | "medium" | "large" | "huge";

export interface UseCasePickerInputs {
  taskType: TaskType;
  /** Total monthly tokens processed (input + output combined). */
  monthlyTokens: number;
  /**
   * Share of `monthlyTokens` that are OUTPUT tokens (0..1). Output is priced
   * higher than input on every major provider, so the split matters for cost.
   * Defaults to 0.25 (a typical read-heavy assistant workload).
   */
  outputShare?: number;
  budgetSensitivity: BudgetSensitivity;
  latencyNeed: LatencyNeed;
  contextNeed: ContextNeed;
  /**
   * Does the task genuinely need step-by-step reasoning ("thinking")? Many
   * workloads don't and overpay for it. Defaults to false.
   */
  needsReasoning?: boolean;
}

/** A capability profile for a model tier, each dimension on a 0..1 scale. */
interface TierCapabilities {
  /** General output quality / instruction-following. */
  quality: number;
  /** Reasoning / planning / math strength. */
  reasoning: number;
  /** Coding strength. */
  coding: number;
  /** Multimodal / vision support. */
  vision: number;
  /** Speed (higher = faster / lower latency). */
  speed: number;
  /** Max useful context, on a relative 0..1 scale. */
  context: number;
}

export interface ModelTier {
  id: string;
  /** Human-facing tier name. */
  name: string;
  /** Representative current models in this tier (examples, not a frozen list). */
  examples: string[];
  /** Per-million-token INPUT price band, USD ($ low–high). */
  inputPricePerMTok: [number, number];
  /** Per-million-token OUTPUT price band, USD ($ low–high). */
  outputPricePerMTok: [number, number];
  caps: TierCapabilities;
}

/**
 * Curated tier catalog. Order is the deterministic tie-breaker (cheapest /
 * smallest first). Prices are representative bands as of LAST_VERIFIED and are
 * NOT a guarantee of current pricing — verify before committing.
 */
export const MODEL_TIERS: readonly ModelTier[] = [
  {
    id: "frontier-small",
    name: "Frontier Small / Fast",
    examples: ["Claude Haiku", "GPT mini-class", "Gemini Flash"],
    inputPricePerMTok: [0.1, 1.0],
    outputPricePerMTok: [0.4, 5.0],
    caps: {
      quality: 0.7,
      reasoning: 0.55,
      coding: 0.6,
      vision: 0.7,
      speed: 0.95,
      context: 0.8,
    },
  },
  {
    id: "frontier-mid",
    name: "Frontier Mid / Workhorse",
    examples: ["Claude Sonnet", "GPT flagship-class", "Gemini Pro"],
    inputPricePerMTok: [2.5, 5.0],
    outputPricePerMTok: [10.0, 20.0],
    caps: {
      quality: 0.9,
      reasoning: 0.85,
      coding: 0.9,
      vision: 0.85,
      speed: 0.7,
      context: 0.95,
    },
  },
  {
    id: "frontier-large",
    name: "Frontier Large / Max Quality",
    examples: ["Claude Opus", "GPT pro-class", "Gemini Ultra-class"],
    inputPricePerMTok: [10.0, 20.0],
    outputPricePerMTok: [40.0, 90.0],
    caps: {
      quality: 1.0,
      reasoning: 1.0,
      coding: 0.98,
      vision: 0.92,
      speed: 0.45,
      context: 1.0,
    },
  },
  {
    id: "open-weight",
    name: "Open-weight / Self-host",
    examples: ["Llama-class", "Qwen-class", "DeepSeek-class (hosted or self-run)"],
    inputPricePerMTok: [0.05, 0.9],
    outputPricePerMTok: [0.1, 1.2],
    caps: {
      quality: 0.75,
      reasoning: 0.7,
      coding: 0.78,
      vision: 0.55,
      speed: 0.8,
      context: 0.7,
    },
  },
] as const;

/**
 * Per-task weighting over capability dimensions. Each row sums to 1 so the
 * weighted capability score stays on a 0..1 scale and is comparable across
 * tasks. These weights ARE the editorial opinion — they're inspectable on
 * purpose (the math accordion renders them).
 */
const TASK_WEIGHTS: Record<TaskType, TierCapabilities> = {
  "chat-support": { quality: 0.4, reasoning: 0.1, coding: 0.0, vision: 0.05, speed: 0.35, context: 0.1 },
  "content-writing": { quality: 0.55, reasoning: 0.15, coding: 0.0, vision: 0.0, speed: 0.15, context: 0.15 },
  coding: { quality: 0.2, reasoning: 0.25, coding: 0.45, vision: 0.0, speed: 0.05, context: 0.05 },
  summarization: { quality: 0.35, reasoning: 0.15, coding: 0.0, vision: 0.0, speed: 0.2, context: 0.3 },
  classification: { quality: 0.3, reasoning: 0.1, coding: 0.0, vision: 0.0, speed: 0.5, context: 0.1 },
  reasoning: { quality: 0.2, reasoning: 0.55, coding: 0.1, vision: 0.0, speed: 0.05, context: 0.1 },
  vision: { quality: 0.3, reasoning: 0.1, coding: 0.0, vision: 0.45, speed: 0.1, context: 0.05 },
};

const CONTEXT_NEED_LEVEL: Record<ContextNeed, number> = {
  small: 0.25,
  medium: 0.5,
  large: 0.8,
  huge: 1.0,
};

const LATENCY_NEED_LEVEL: Record<LatencyNeed, number> = {
  realtime: 1.0,
  interactive: 0.6,
  batch: 0.1,
};

/** Budget sensitivity → weight on the (inverse) cost term in the final score. */
const BUDGET_COST_WEIGHT: Record<BudgetSensitivity, number> = {
  "cost-first": 0.6,
  balanced: 0.35,
  "quality-first": 0.12,
};

export interface TierScore {
  tier: ModelTier;
  /** Final blended score, 0..1 (higher = better fit). */
  score: number;
  /** Weighted capability score for the task, 0..1. */
  capabilityScore: number;
  /** Fit penalty/credit components (each roughly 0..1 before weighting). */
  components: {
    capability: number;
    cost: number;
    latency: number;
    context: number;
    reasoning: number;
  };
  /** Estimated monthly cost in USD at the requested volume (midpoint band). */
  estMonthlyCostUsd: number;
  /** Cost band [low, high] in USD for the requested volume. */
  estMonthlyCostBandUsd: [number, number];
  /** Honest, show-your-work reasons this tier ranked where it did. */
  reasons: string[];
}

export interface UseCasePickerResult {
  ranked: TierScore[];
  /** The top recommendation (ranked[0]). */
  recommendation: TierScore;
  /** Plain-English summary of why the top pick won. */
  summary: string;
  /** Verification stamp surfaced in the UI. */
  lastVerified: string;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function weightedCapability(caps: TierCapabilities, w: TierCapabilities): number {
  return (
    caps.quality * w.quality +
    caps.reasoning * w.reasoning +
    caps.coding * w.coding +
    caps.vision * w.vision +
    caps.speed * w.speed +
    caps.context * w.context
  );
}

/**
 * Estimate monthly cost for a tier at a given token volume + output split.
 * Returns [low, high] using the tier's price bands, plus the midpoint.
 */
export function estimateMonthlyCost(
  tier: ModelTier,
  monthlyTokens: number,
  outputShare: number,
): { low: number; high: number; mid: number } {
  const outTokens = monthlyTokens * outputShare;
  const inTokens = monthlyTokens - outTokens;
  const inM = inTokens / 1_000_000;
  const outM = outTokens / 1_000_000;

  const low = inM * tier.inputPricePerMTok[0] + outM * tier.outputPricePerMTok[0];
  const high = inM * tier.inputPricePerMTok[1] + outM * tier.outputPricePerMTok[1];
  return { low: round2(low), high: round2(high), mid: round2((low + high) / 2) };
}

/**
 * Score and rank every model tier for the supplied use case.
 */
export function pickLLMForUseCase(
  inputs: UseCasePickerInputs,
): UseCasePickerResult {
  const {
    taskType,
    monthlyTokens,
    budgetSensitivity,
    latencyNeed,
    contextNeed,
    needsReasoning = false,
  } = inputs;

  assertNonNegative(monthlyTokens, "monthlyTokens");

  const outputShare = inputs.outputShare ?? 0.25;
  assertFinite(outputShare, "outputShare");
  if (outputShare < 0 || outputShare > 1) {
    throw new RangeError(`outputShare must be between 0 and 1; got ${outputShare}`);
  }

  const taskWeights = TASK_WEIGHTS[taskType];
  if (!taskWeights) {
    throw new RangeError(`Unknown taskType: ${String(taskType)}`);
  }

  const wantContext = CONTEXT_NEED_LEVEL[contextNeed];
  const wantLatency = LATENCY_NEED_LEVEL[latencyNeed];
  const costWeight = BUDGET_COST_WEIGHT[budgetSensitivity];

  // Cost normalization: scale each tier's midpoint cost against the most
  // expensive tier so the cost term is a comparable 0..1 "cheapness" credit.
  const costs = MODEL_TIERS.map((t) => ({
    tier: t,
    cost: estimateMonthlyCost(t, monthlyTokens, outputShare),
  }));
  const maxMid = Math.max(1, ...costs.map((c) => c.cost.mid));

  const scored: TierScore[] = costs.map(({ tier, cost }) => {
    const capabilityScore = clamp01(weightedCapability(tier.caps, taskWeights));

    // Cheapness credit: cheaper tiers earn more of the cost term.
    const cheapness = 1 - cost.mid / maxMid; // 0 (priciest) .. ~1 (cheapest)

    // Latency fit: how well the tier's speed meets the latency demand. If the
    // task is batch (low demand), speed barely matters; if realtime, a slow
    // tier is penalized.
    const latencyFit = 1 - wantLatency * (1 - tier.caps.speed);

    // Context fit: penalize tiers whose context headroom is below what the
    // task needs; reward comfortable headroom.
    const contextFit =
      tier.caps.context >= wantContext
        ? 1
        : clamp01(1 - (wantContext - tier.caps.context));

    // Reasoning fit: if the task needs reasoning, weak-reasoning tiers are
    // penalized. If it doesn't, paying for top reasoning is mild dead weight
    // (handled via the cost term, not penalized here) so this term is neutral.
    const reasoningFit = needsReasoning ? tier.caps.reasoning : 1;

    const components = {
      capability: round4(capabilityScore),
      cost: round4(cheapness),
      latency: round4(latencyFit),
      context: round4(contextFit),
      reasoning: round4(reasoningFit),
    };

    // Final blend. Capability is the anchor; cost weight scales with budget
    // sensitivity; latency + context + reasoning are multiplicative fit gates
    // so a hard miss (e.g. slow tier for realtime) pulls the score down.
    const capWeight = 1 - costWeight;
    const base = capWeight * capabilityScore + costWeight * cheapness;
    const score = clamp01(base * latencyFit * contextFit * reasoningFit);

    const reasons = buildReasons({
      tier,
      taskType,
      capabilityScore,
      cheapness,
      latencyNeed,
      contextNeed,
      contextFit,
      needsReasoning,
      cost,
    });

    return {
      tier,
      score: round4(score),
      capabilityScore: round4(capabilityScore),
      components,
      estMonthlyCostUsd: cost.mid,
      estMonthlyCostBandUsd: [cost.low, cost.high],
      reasons,
    };
  });

  // Higher score first; ties keep catalog order (Array.prototype.sort is
  // stable in modern engines and we compare only by score).
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const recommendation = ranked[0]!;

  const summary = buildSummary(recommendation, inputs);

  return { ranked, recommendation, summary, lastVerified: LAST_VERIFIED };
}

interface ReasonCtx {
  tier: ModelTier;
  taskType: TaskType;
  capabilityScore: number;
  cheapness: number;
  latencyNeed: LatencyNeed;
  contextNeed: ContextNeed;
  contextFit: number;
  needsReasoning: boolean;
  cost: { low: number; high: number; mid: number };
}

function buildReasons(c: ReasonCtx): string[] {
  const reasons: string[] = [];

  if (c.capabilityScore >= 0.85) {
    reasons.push(
      `Strong capability fit for ${TASK_LABEL[c.taskType]} (${Math.round(c.capabilityScore * 100)}/100 on the task-weighted profile).`,
    );
  } else if (c.capabilityScore >= 0.6) {
    reasons.push(
      `Adequate capability for ${TASK_LABEL[c.taskType]} (${Math.round(c.capabilityScore * 100)}/100) — good enough for most of this workload.`,
    );
  } else {
    reasons.push(
      `Capability is on the light side for ${TASK_LABEL[c.taskType]} (${Math.round(c.capabilityScore * 100)}/100) — expect to babysit edge cases.`,
    );
  }

  if (c.cheapness >= 0.8) {
    reasons.push(
      `Cheapest practical option here (~$${c.cost.mid.toLocaleString("en-US")}/mo at your volume).`,
    );
  } else if (c.cheapness <= 0.25) {
    reasons.push(
      `Premium pricing (~$${c.cost.mid.toLocaleString("en-US")}/mo at your volume) — only worth it if quality is the binding constraint.`,
    );
  } else {
    reasons.push(
      `Mid-range cost (~$${c.cost.mid.toLocaleString("en-US")}/mo at your volume).`,
    );
  }

  if (c.latencyNeed === "realtime" && c.tier.caps.speed < 0.6) {
    reasons.push(
      "Slower tier — a poor fit for a real-time, user-facing latency target.",
    );
  } else if (c.latencyNeed === "realtime" && c.tier.caps.speed >= 0.8) {
    reasons.push("Fast enough for a real-time, user-facing experience.");
  }

  if (c.contextFit < 1) {
    reasons.push(
      `Context headroom is below your "${c.contextNeed}" requirement — you may need to chunk or summarize inputs.`,
    );
  }

  if (c.needsReasoning && c.tier.caps.reasoning < 0.7) {
    reasons.push(
      "You flagged a reasoning-heavy task, and this tier's reasoning is limited — multi-step work may degrade.",
    );
  } else if (!c.needsReasoning && c.tier.id === "frontier-large") {
    reasons.push(
      "You didn't flag a reasoning-heavy task — a max-quality tier is likely overkill (and overpriced) for this workload.",
    );
  }

  return reasons;
}

const TASK_LABEL: Record<TaskType, string> = {
  "chat-support": "chat / support",
  "content-writing": "content writing",
  coding: "coding",
  summarization: "summarization",
  classification: "classification / extraction",
  reasoning: "multi-step reasoning",
  vision: "vision / multimodal",
};

function buildSummary(rec: TierScore, inputs: UseCasePickerInputs): string {
  const examples = rec.tier.examples.join(", ");
  const volume = inputs.monthlyTokens.toLocaleString("en-US");
  return `For ${TASK_LABEL[inputs.taskType]} at ~${volume} tokens/month with ${BUDGET_LABEL[inputs.budgetSensitivity]} priorities, start with the ${rec.tier.name} tier (e.g. ${examples}). Estimated ~$${rec.estMonthlyCostUsd.toLocaleString("en-US")}/mo. Prices verified ${LAST_VERIFIED} — re-check the provider's pricing page before committing, since model pricing changes often.`;
}

const BUDGET_LABEL: Record<BudgetSensitivity, string> = {
  "cost-first": "cost-first",
  balanced: "balanced",
  "quality-first": "quality-first",
};
