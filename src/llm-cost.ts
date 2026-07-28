/**
 * LLM (large-language-model) API cost calculator — deterministic token-cost math.
 *
 * This is a PURE-MATH estimator. It converts a usage pattern (input tokens,
 * output tokens, optional cached-input tokens, optional monthly request volume)
 * into a concrete dollar cost, given the per-million-token PRICES the caller
 * supplies. It is deliberately *non-YMYL*: there is no financial-advice surface,
 * no recommendation, no plan selection — just arithmetic over numbers the user
 * provides.
 *
 * --- ANTI-STALENESS INVARIANT (the most important property of this file) ------
 * Prices are ALWAYS user inputs. They are NEVER hardcoded in this engine. LLM
 * provider pricing changes frequently (new models, price cuts, tier changes), so
 * any price baked into the math would silently rot and hand callers a wrong
 * number months later. The page that wraps this engine may show dated EXAMPLE
 * presets ("e.g. as of June 2026") purely as a convenience, but the engine takes
 * every price as an argument and trusts the caller to verify it against the
 * provider's published pricing page. This keeps the math correct forever: the
 * formula is timeless; only the inputs (which the user owns) carry a date.
 *
 * The math, in one line, per priced component:
 *
 *   cost = tokens ÷ 1,000,000 × pricePerMillionTokens
 *
 * Detail:
 *
 *   1. Input cost   = inputTokens / 1e6 × inputPricePerM.
 *   2. Output cost  = outputTokens / 1e6 × outputPricePerM. Output tokens are
 *      typically billed several times higher than input tokens because each one
 *      requires a full forward pass through the model, while input tokens are
 *      processed in parallel — which is why long generations dominate a bill.
 *   3. Cached-input cost = cachedInputTokens / 1e6 × cacheReadPricePerM. Many
 *      providers bill a repeated, cached prompt prefix at a steep discount on
 *      cache reads (often a small fraction of the standard input rate). If a
 *      cache-read price is not supplied, cached tokens fall back to the standard
 *      inputPricePerM — i.e. no discount is assumed unless the caller states one.
 *   4. costPerRequest = inputCost + outputCost + cachedCost.
 *   5. monthlyCost    = costPerRequest × requestsPerMonth (null if volume omitted).
 *   6. effectivePricePerM = total cost per 1,000,000 total tokens across every
 *      priced component — a single blended unit price you can compare across
 *      models regardless of their input/output split.
 *
 * Money is rounded to 6 decimal places because per-request LLM costs are tiny
 * (fractions of a cent are common and meaningful at volume); rounding to cents
 * would erase the signal. effectivePricePerM is rounded to 6 dp as well.
 *
 * Sources (DATED EXAMPLES — verify the current number at the provider before you
 * trust any preset; the engine itself hardcodes none of these):
 *   - Anthropic — Claude API pricing:
 *       https://www.anthropic.com/pricing
 *   - OpenAI — API pricing:
 *       https://openai.com/api/pricing/
 *   - Google — Gemini API pricing:
 *       https://ai.google.dev/pricing
 *
 * Disclaimer: this calculator is educational and deterministic. It does not fetch
 * live prices and does not recommend a model or provider. Always confirm the
 * per-million-token rate against the provider's published pricing page as of the
 * day you run the numbers.
 */

import { assertNonNegative } from "./types";

export interface LlmCostInputs {
  /** Standard (uncached) input tokens per request. >= 0. */
  inputTokens: number;
  /** Output tokens generated per request. >= 0. */
  outputTokens: number;
  /** Standard input price, US dollars per 1,000,000 tokens. >= 0. User-supplied. */
  inputPricePerM: number;
  /** Output price, US dollars per 1,000,000 tokens. >= 0. User-supplied. */
  outputPricePerM: number;
  /** Optional cached-input tokens per request (billed at the cache-read rate). >= 0. */
  cachedInputTokens?: number;
  /** Optional cache-read price, US dollars per 1,000,000 tokens. Defaults to inputPricePerM. >= 0. */
  cacheReadPricePerM?: number;
  /** Optional request volume per month. When given, drives monthlyCost. >= 0. */
  requestsPerMonth?: number;
}

export interface LlmCostBreakdownRow {
  /** Human label for the component, e.g. "Input tokens". */
  label: string;
  /** Token count for this component. */
  tokens: number;
  /** Price per 1,000,000 tokens applied to this component. */
  pricePerM: number;
  /** Dollar cost of this component for one request (rounded to 6 dp). */
  cost: number;
}

export interface LlmCostResult {
  /** Cost of standard input tokens, per request (6 dp). */
  inputCost: number;
  /** Cost of output tokens, per request (6 dp). */
  outputCost: number;
  /** Cost of cached-input tokens, per request (6 dp). 0 when none supplied. */
  cachedCost: number;
  /** Total cost of one request = input + output + cached (6 dp). */
  costPerRequest: number;
  /** costPerRequest × requestsPerMonth, or null when no volume was supplied (6 dp). */
  monthlyCost: number | null;
  /** Blended cost per 1,000,000 total tokens across all components (6 dp); 0 if no tokens. */
  effectivePricePerM: number;
  /** Per-component breakdown rows, for a results table. */
  breakdown: LlmCostBreakdownRow[];
}

export function computeLlmCost(inputs: LlmCostInputs): LlmCostResult {
  const {
    inputTokens,
    outputTokens,
    inputPricePerM,
    outputPricePerM,
    cachedInputTokens = 0,
    cacheReadPricePerM,
    requestsPerMonth,
  } = inputs;

  // --- Validation: every count and price must be finite and non-negative ---
  assertNonNegative(inputTokens, "inputTokens");
  assertNonNegative(outputTokens, "outputTokens");
  assertNonNegative(inputPricePerM, "inputPricePerM");
  assertNonNegative(outputPricePerM, "outputPricePerM");
  assertNonNegative(cachedInputTokens, "cachedInputTokens");
  if (cacheReadPricePerM !== undefined) {
    assertNonNegative(cacheReadPricePerM, "cacheReadPricePerM");
  }
  if (requestsPerMonth !== undefined) {
    assertNonNegative(requestsPerMonth, "requestsPerMonth");
  }

  // Cached tokens fall back to the standard input rate when no cache-read price
  // is supplied — i.e. no discount is assumed unless the caller states one.
  const effectiveCacheReadPrice =
    cacheReadPricePerM !== undefined ? cacheReadPricePerM : inputPricePerM;

  // --- Per-component cost: tokens ÷ 1e6 × pricePerM ------------------------
  const inputCost = costOf(inputTokens, inputPricePerM);
  const outputCost = costOf(outputTokens, outputPricePerM);
  const cachedCost = costOf(cachedInputTokens, effectiveCacheReadPrice);

  const costPerRequestRaw = inputCost + outputCost + cachedCost;
  const costPerRequest = round6(costPerRequestRaw);

  // --- Monthly cost: per-request × volume (null when no volume) ------------
  const monthlyCost =
    requestsPerMonth === undefined ? null : round6(costPerRequestRaw * requestsPerMonth);

  // --- Effective blended price per 1,000,000 total tokens -----------------
  // Total cost spread over every token across every priced component. Guard /0:
  // a request with zero tokens has no blended unit price — report 0, not NaN.
  const totalTokens = inputTokens + outputTokens + cachedInputTokens;
  const effectivePricePerM =
    totalTokens > 0 ? round6((costPerRequestRaw / totalTokens) * 1_000_000) : 0;

  const breakdown: LlmCostBreakdownRow[] = [
    { label: "Input tokens", tokens: inputTokens, pricePerM: inputPricePerM, cost: inputCost },
    { label: "Output tokens", tokens: outputTokens, pricePerM: outputPricePerM, cost: outputCost },
  ];
  // Only surface the cached row when cached tokens were actually supplied — an
  // empty cached row is noise on the results table.
  if (cachedInputTokens > 0) {
    breakdown.push({
      label: "Cached input tokens",
      tokens: cachedInputTokens,
      pricePerM: effectiveCacheReadPrice,
      cost: cachedCost,
    });
  }

  return {
    inputCost,
    outputCost,
    cachedCost,
    costPerRequest,
    monthlyCost,
    effectivePricePerM,
    breakdown,
  };
}

// ---------- helpers -----------------------------------------------------

/** One priced component: tokens ÷ 1,000,000 × price-per-million, rounded to 6 dp. */
function costOf(tokens: number, pricePerM: number): number {
  return round6((tokens / 1_000_000) * pricePerM);
}

/**
 * Round to 6 decimal places. LLM per-request costs are tiny — fractions of a
 * cent are routine and matter at volume — so cents-level rounding would discard
 * real signal. Six places keeps sub-cent precision without float noise.
 */
function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
