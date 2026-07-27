/**
 * LLM agent-loop cost calculator (PickMyLLM Tool #2).
 *
 * An "agent" is not one model call — it's a LOOP: the model takes a step, calls
 * a tool, reads the result, takes another step, and so on until the task is
 * done. The cost surprise everyone hits is that the **context grows every
 * step** — each turn re-sends the entire accumulating history (prior thoughts +
 * tool results) to the model. Token spend per task therefore grows roughly
 * QUADRATICALLY in the number of steps, not linearly. This module makes that
 * tax explicit, and shows how much **prompt caching** claws back.
 *
 * Design rules (mirrors the rest of @bedrocka-tools/calc):
 *   - Pure functions, no UI, no side effects, no network.
 *   - Deterministic: same inputs → same output.
 *   - Throws RangeError / TypeError via the shared guards for bad inputs.
 *   - "Show the work": every figure is decomposed (per-step series, the
 *     context-growth tax vs. a naive flat estimate, caching savings).
 *
 * Pricing reuses the tier catalog from the use-case picker (MODEL_TIERS) so the
 * two tools stay consistent. Prices are representative bands as of
 * LAST_VERIFIED — verify against the provider before relying on an exact
 * figure. Bedrocka Tools earns no commission tied to which tier you pick.
 */

import { assertNonNegative } from "./types";
import { MODEL_TIERS, LAST_VERIFIED, type ModelTier } from "./llm-use-case-picker";
// LAST_VERIFIED is re-exported by the package index via the picker module; we
// only import it here for the `lastVerified` field (no re-export → no clash).

/**
 * Representative cache-read multiplier on INPUT tokens. Major providers price a
 * cache hit at roughly a tenth of the normal input rate (Anthropic ~0.1×,
 * OpenAI ~0.25–0.5× depending on product). We use 0.1 as the representative
 * "well-cached" figure and disclose it as such; the math accordion shows it.
 */
export const CACHE_READ_MULTIPLIER = 0.1;

export interface AgentLoopCostInputs {
  /** Which MODEL_TIERS entry to price (e.g. "frontier-mid"). */
  tierId: string;
  /** Agent runs (tasks) per month. */
  tasksPerMonth: number;
  /** Loop iterations (model calls) per task. */
  stepsPerTask: number;
  /**
   * Fixed prompt re-sent every step: system prompt + tool schemas + task
   * framing. Cacheable, so prompt caching helps most when this is large.
   */
  basePromptTokens: number;
  /** Model output (generation) tokens per step. */
  outputTokensPerStep: number;
  /**
   * Tokens appended to the running context per step from a tool result
   * (search hits, file reads, API payloads). The other half of context growth.
   */
  toolResultTokensPerStep: number;
  /**
   * Fraction of steps that fail and are retried (0..1). Retries re-run a step
   * at its current context size, so they scale total cost by (1 + retryRate).
   */
  retryRate?: number;
  /** Whether the re-sent prefix is billed at the cache-read rate. */
  promptCaching?: boolean;
}

export interface PriceBand {
  low: number;
  high: number;
  mid: number;
}

export interface AgentLoopCostResult {
  tier: ModelTier;
  /** Per-task cost band (USD) WITH the selected caching setting. */
  perTask: PriceBand;
  /** Monthly cost band (USD) = perTask × tasksPerMonth × (1 + retryRate). */
  monthly: PriceBand;
  /** Total tokens processed per task (input billed-equivalent + output). */
  tokensPerTask: { input: number; output: number; total: number };
  /**
   * The context-growth tax: monthly mid cost MINUS a naive estimate that
   * assumes context stays flat at the first-step size. Always ≥ 0; this is the
   * number that surprises people.
   */
  contextGrowthTaxUsd: number;
  /** Naive flat-context monthly mid estimate (for the comparison). */
  naiveMonthlyMidUsd: number;
  /**
   * Caching savings: monthly mid cost WITHOUT caching minus WITH caching, at
   * the current inputs. Shown regardless of the toggle so the value is visible.
   */
  cachingSavingsUsd: number;
  /** Effective steps after retries (stepsPerTask × (1 + retryRate)). */
  effectiveSteps: number;
  retryRate: number;
  promptCaching: boolean;
  lastVerified: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function findTierById(tierId: string): ModelTier | undefined {
  return MODEL_TIERS.find((t) => t.id === tierId);
}

/**
 * Core per-task token + cost model.
 *
 * At step i (1-indexed) the FULL input context sent to the model is:
 *     fullInput_i = basePromptTokens + (i - 1) × growth
 *   where growth = outputTokensPerStep + toolResultTokensPerStep.
 *
 * Of that, only the newest turn is "fresh"; the rest is a re-sent prefix that
 * prompt caching can discount:
 *     fresh_i  = (i === 1) ? fullInput_i : growth
 *     cached_i = fullInput_i − fresh_i
 *
 * Billed input tokens (in "full-rate-equivalent" units) at step i:
 *     fresh_i + (caching ? cached_i × CACHE_READ_MULTIPLIER : cached_i)
 *
 * Output is billed at the output price every step. Returns billed-equivalent
 * input + output token totals for one task (pre-retry).
 */
function billedTokensPerTask(
  inputs: Required<Omit<AgentLoopCostInputs, "tierId">>,
): { billedInput: number; rawInput: number; output: number } {
  const {
    stepsPerTask,
    basePromptTokens,
    outputTokensPerStep,
    toolResultTokensPerStep,
    promptCaching,
  } = inputs;

  const growth = outputTokensPerStep + toolResultTokensPerStep;
  let billedInput = 0;
  let rawInput = 0;

  for (let i = 1; i <= stepsPerTask; i++) {
    const fullInput = basePromptTokens + (i - 1) * growth;
    rawInput += fullInput;

    const fresh = i === 1 ? fullInput : growth;
    const cached = fullInput - fresh;
    billedInput += fresh + (promptCaching ? cached * CACHE_READ_MULTIPLIER : cached);
  }

  const output = outputTokensPerStep * stepsPerTask;
  return { billedInput, rawInput, output };
}

/** Cost (USD) of given billed-input + output tokens at a tier's price band edge. */
function costAtEdge(
  tier: ModelTier,
  billedInput: number,
  output: number,
  edge: 0 | 1,
): number {
  const inM = billedInput / 1_000_000;
  const outM = output / 1_000_000;
  return inM * tier.inputPricePerMTok[edge] + outM * tier.outputPricePerMTok[edge];
}

function band(tier: ModelTier, billedInput: number, output: number): PriceBand {
  const low = costAtEdge(tier, billedInput, output, 0);
  const high = costAtEdge(tier, billedInput, output, 1);
  return { low: round2(low), high: round2(high), mid: round2((low + high) / 2) };
}

/**
 * Compute the full agent-loop cost for the supplied configuration.
 */
export function computeAgentLoopCost(
  inputs: AgentLoopCostInputs,
): AgentLoopCostResult {
  const tier = findTierById(inputs.tierId);
  if (!tier) {
    throw new RangeError(`Unknown tierId: ${String(inputs.tierId)}`);
  }

  const tasksPerMonth = inputs.tasksPerMonth;
  const stepsPerTask = inputs.stepsPerTask;
  const basePromptTokens = inputs.basePromptTokens;
  const outputTokensPerStep = inputs.outputTokensPerStep;
  const toolResultTokensPerStep = inputs.toolResultTokensPerStep;
  const retryRate = inputs.retryRate ?? 0;
  const promptCaching = inputs.promptCaching ?? false;

  assertNonNegative(tasksPerMonth, "tasksPerMonth");
  assertNonNegative(stepsPerTask, "stepsPerTask");
  assertNonNegative(basePromptTokens, "basePromptTokens");
  assertNonNegative(outputTokensPerStep, "outputTokensPerStep");
  assertNonNegative(toolResultTokensPerStep, "toolResultTokensPerStep");
  assertNonNegative(retryRate, "retryRate");
  if (retryRate > 1) {
    throw new RangeError(`retryRate must be between 0 and 1; got ${retryRate}`);
  }
  if (!Number.isInteger(stepsPerTask)) {
    throw new RangeError(`stepsPerTask must be a whole number; got ${stepsPerTask}`);
  }

  const common = {
    tasksPerMonth,
    stepsPerTask,
    basePromptTokens,
    outputTokensPerStep,
    toolResultTokensPerStep,
    retryRate,
  };

  // Selected configuration (caching per the toggle).
  const sel = billedTokensPerTask({ ...common, promptCaching });
  const retryMult = 1 + retryRate;

  const perTask = band(tier, sel.billedInput, sel.output);
  const monthly: PriceBand = {
    low: round2(perTask.low * tasksPerMonth * retryMult),
    high: round2(perTask.high * tasksPerMonth * retryMult),
    mid: round2(perTask.mid * tasksPerMonth * retryMult),
  };

  // Caching comparison: same inputs, caching forced off vs on.
  const noCache = billedTokensPerTask({ ...common, promptCaching: false });
  const withCache = billedTokensPerTask({ ...common, promptCaching: true });
  const noCacheMonthlyMid =
    band(tier, noCache.billedInput, noCache.output).mid * tasksPerMonth * retryMult;
  const withCacheMonthlyMid =
    band(tier, withCache.billedInput, withCache.output).mid * tasksPerMonth * retryMult;
  const cachingSavingsUsd = round2(noCacheMonthlyMid - withCacheMonthlyMid);

  // Context-growth tax: compare the SELECTED setting against a naive estimate
  // that wrongly assumes context stays flat at the first-step size every step.
  const growth = outputTokensPerStep + toolResultTokensPerStep;
  const flatFullInput = basePromptTokens; // step-1 context, held flat
  const naiveBilledInput = promptCaching
    ? // first step full, every later step only the fresh "growth" turn at full
      // rate + the flat base re-cached cheaply
      flatFullInput + (stepsPerTask - 1) * (growth + basePromptTokens * CACHE_READ_MULTIPLIER)
    : flatFullInput + (stepsPerTask - 1) * (flatFullInput + growth);
  const naiveOutput = outputTokensPerStep * stepsPerTask;
  const naiveMonthlyMid =
    band(tier, Math.max(0, naiveBilledInput), naiveOutput).mid * tasksPerMonth * retryMult;
  const contextGrowthTaxUsd = round2(Math.max(0, monthly.mid - naiveMonthlyMid));

  return {
    tier,
    perTask,
    monthly,
    tokensPerTask: {
      input: Math.round(sel.rawInput),
      output: Math.round(sel.output),
      total: Math.round(sel.rawInput + sel.output),
    },
    contextGrowthTaxUsd,
    naiveMonthlyMidUsd: round2(naiveMonthlyMid),
    cachingSavingsUsd,
    effectiveSteps: round2(stepsPerTask * retryMult),
    retryRate,
    promptCaching,
    lastVerified: LAST_VERIFIED,
  };
}
