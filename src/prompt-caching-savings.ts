/**
 * Prompt-caching savings calculator — deterministic LLM cost math.
 *
 * Models the canonical prompt-caching workload: a large, stable prompt PREFIX
 * (a system prompt, a retrieved-document block, a codebase, a few-shot exemplar
 * set) that repeats byte-for-byte across many API calls and can therefore be
 * served from the provider's KV cache instead of being re-processed every time.
 *
 * Each request is split into three token buckets:
 *
 *   1. cacheable PREFIX tokens — the repeated, stable portion. Without caching
 *      these are charged at the base input rate on every call. With caching they
 *      are charged at a cache-WRITE rate on the share of calls that miss the
 *      cache (a fresh cache entry must be computed and stored) and at a much
 *      cheaper cache-READ rate on the share of calls that hit a warm cache.
 *   2. UNIQUE input tokens — the per-request variable input (the user's actual
 *      question, the turn-specific message). These are never cacheable and are
 *      always charged at the base input rate.
 *   3. OUTPUT tokens — the generated completion. Always charged at the output
 *      rate. Caching never touches output tokens.
 *
 * ANTI-STALENESS DOCTRINE (binding): prices and cache multipliers are USER
 * INPUTS, not constants baked into the engine. Provider pricing changes often
 * and silently; an engine that hard-codes "$3/M" or "10% cache read" goes stale
 * and quietly returns wrong numbers. So `basePricePerM`, `outputPricePerM`,
 * `cacheWriteMultiplier`, and `cacheReadMultiplier` are all caller-supplied. The
 * defaults below (cache-write ≈ 1.25× base, cache-read ≈ 0.1× base, hit-rate
 * 0.9) reflect the typical published prompt-caching economics at the time of
 * writing and are documented as TYPICAL, not authoritative — every caller can
 * (and the UI does) override them. The page carries dated example presets with a
 * "verify current pricing" note for the same reason.
 *
 * The cost model, in one line per scenario:
 *
 *   without = requests × ( (prefix + unique)/1e6 × base  +  output/1e6 × outputRate )
 *
 *   with    = requests × ( prefix/1e6 × base × blendedPrefixFactor
 *                          + unique/1e6 × base
 *                          + output/1e6 × outputRate )
 *
 *     where blendedPrefixFactor = hitRate × cacheReadMultiplier
 *                               + (1 − hitRate) × cacheWriteMultiplier
 *
 * The blended prefix factor is the whole game: at a 90% hit rate with a 0.1×
 * read multiplier and 1.25× write multiplier, the prefix's effective multiplier
 * is 0.9×0.1 + 0.1×1.25 = 0.09 + 0.125 = 0.215, i.e. the cacheable prefix costs
 * ~21.5% of its uncached price. At a 0% hit rate the factor is the write
 * multiplier (1.25×) — caching the prefix is then strictly MORE expensive than
 * not caching it, because every call pays the write premium and never gets a
 * read discount. That edge is exactly why short, unique, low-volume prompts
 * should not be cached.
 *
 * This is non-YMYL, deterministic cost arithmetic: it computes a dollar figure
 * from numeric inputs the user supplies. It cites no regulated values and makes
 * no recommendation about which provider or model to use.
 *
 * Sources (verify current pricing before relying on the example presets):
 *   - Anthropic — Prompt caching:
 *       https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching
 *   - OpenAI — Prompt caching:
 *       https://platform.openai.com/docs/guides/prompt-caching
 *   - Anthropic API pricing:
 *       https://www.anthropic.com/pricing
 */

import { assertFinite, assertNonNegative } from "./types";

/** Typical cache-write rate as a multiple of the base input rate. Overridable. */
export const DEFAULT_CACHE_WRITE_MULTIPLIER = 1.25;
/** Typical cache-read rate as a multiple of the base input rate. Overridable. */
export const DEFAULT_CACHE_READ_MULTIPLIER = 0.1;
/** Typical achievable hit rate for a stable prefix at steady volume. Overridable. */
export const DEFAULT_CACHE_HIT_RATE = 0.9;

export interface CachingInputs {
  /** Repeated, cacheable prefix size, in tokens (system prompt, RAG block, etc.). >= 0. */
  cacheablePrefixTokens: number;
  /** Per-request variable input size, in tokens (never cacheable). >= 0. */
  uniqueInputTokens: number;
  /** Generated completion size, in tokens. >= 0. */
  outputTokens: number;
  /** Number of API requests per month. >= 0. */
  requestsPerMonth: number;
  /** Base input price, USD per 1,000,000 tokens. USER INPUT — verify current pricing. >= 0. */
  basePricePerM: number;
  /** Output price, USD per 1,000,000 tokens. USER INPUT — verify current pricing. >= 0. */
  outputPricePerM: number;
  /** Cache-write rate as a multiple of base. Default ≈ 1.25. >= 0. */
  cacheWriteMultiplier?: number;
  /** Cache-read rate as a multiple of base. Default ≈ 0.1. >= 0. */
  cacheReadMultiplier?: number;
  /** Share of requests that hit a warm cache, 0–1. Default 0.9. */
  cacheHitRate?: number;
}

export interface CachingResult {
  /** Total monthly cost with NO caching (everything at base / output rates). */
  costWithoutCaching: number;
  /** Total monthly cost WITH caching (prefix blended at the cache factor). */
  costWithCaching: number;
  /** costWithoutCaching − costWithCaching. May be negative (caching costs more). */
  monthlySavings: number;
  /** monthlySavings ÷ costWithoutCaching, as a percent. 0 when there is no baseline cost. */
  savingsPct: number;
  /** The cacheable prefix's effective USD-per-1M price under the blended cache factor. */
  effectivePrefixPricePerM: number;
  /** Cost components (with-caching scenario), for a "show the math" breakdown. */
  breakdown: { label: string; cost: number }[];
}

export function computeCachingSavings(inputs: CachingInputs): CachingResult {
  const {
    cacheablePrefixTokens,
    uniqueInputTokens,
    outputTokens,
    requestsPerMonth,
    basePricePerM,
    outputPricePerM,
    cacheWriteMultiplier = DEFAULT_CACHE_WRITE_MULTIPLIER,
    cacheReadMultiplier = DEFAULT_CACHE_READ_MULTIPLIER,
    cacheHitRate = DEFAULT_CACHE_HIT_RATE,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(cacheablePrefixTokens, "cacheablePrefixTokens");
  assertNonNegative(uniqueInputTokens, "uniqueInputTokens");
  assertNonNegative(outputTokens, "outputTokens");
  assertNonNegative(requestsPerMonth, "requestsPerMonth");
  assertNonNegative(basePricePerM, "basePricePerM");
  assertNonNegative(outputPricePerM, "outputPricePerM");
  assertNonNegative(cacheWriteMultiplier, "cacheWriteMultiplier");
  assertNonNegative(cacheReadMultiplier, "cacheReadMultiplier");
  assertFinite(cacheHitRate, "cacheHitRate");
  if (cacheHitRate < 0 || cacheHitRate > 1) {
    throw new RangeError(`cacheHitRate must be between 0 and 1; got ${cacheHitRate}`);
  }

  const PER_M = 1_000_000;

  // --- Without caching ---------------------------------------------------
  // Prefix + unique input both at the base rate; output at the output rate.
  const inputTokensPerReq = cacheablePrefixTokens + uniqueInputTokens;
  const perReqWithout =
    (inputTokensPerReq / PER_M) * basePricePerM + (outputTokens / PER_M) * outputPricePerM;
  const costWithoutCaching = perReqWithout * requestsPerMonth;

  // --- With caching ------------------------------------------------------
  // The cacheable prefix is charged at a blended multiple of the base rate:
  //   hit  share → cache-READ  rate (cheap)
  //   miss share → cache-WRITE rate (a premium over base)
  const blendedPrefixFactor =
    cacheHitRate * cacheReadMultiplier + (1 - cacheHitRate) * cacheWriteMultiplier;

  const prefixCostPerReq = (cacheablePrefixTokens / PER_M) * basePricePerM * blendedPrefixFactor;
  const uniqueInputCostPerReq = (uniqueInputTokens / PER_M) * basePricePerM;
  const outputCostPerReq = (outputTokens / PER_M) * outputPricePerM;

  const prefixCost = prefixCostPerReq * requestsPerMonth;
  const uniqueInputCost = uniqueInputCostPerReq * requestsPerMonth;
  const outputCost = outputCostPerReq * requestsPerMonth;

  const costWithCaching = prefixCost + uniqueInputCost + outputCost;

  // --- Derived figures ---------------------------------------------------
  const monthlySavings = costWithoutCaching - costWithCaching;
  const savingsPct = costWithoutCaching > 0 ? (monthlySavings / costWithoutCaching) * 100 : 0;
  // The prefix's effective per-1M price after the blend — the single number that
  // tells you how cheap (or expensive) caching made the stable part of your prompt.
  const effectivePrefixPricePerM = basePricePerM * blendedPrefixFactor;

  const breakdown: { label: string; cost: number }[] = [
    { label: "Cached prefix (blended)", cost: round2(prefixCost) },
    { label: "Unique input (base rate)", cost: round2(uniqueInputCost) },
    { label: "Output", cost: round2(outputCost) },
  ];

  return {
    costWithoutCaching: round2(costWithoutCaching),
    costWithCaching: round2(costWithCaching),
    monthlySavings: round2(monthlySavings),
    savingsPct: round2(savingsPct),
    effectivePrefixPricePerM: round4(effectivePrefixPricePerM),
    breakdown,
  };
}

// ---------- helpers -----------------------------------------------------

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
