/**
 * LLM provider cost comparator.
 *
 * Given a usage profile (input tokens per request, output tokens per request,
 * monthly request volume) and a list of providers — each with its own
 * per-1M-token input and output price — this computes an apples-to-apples
 * monthly cost for every provider, ranks them cheapest → most expensive, and
 * reports the maximum monthly savings available by picking the cheapest over
 * the most expensive.
 *
 * The math, in one line:
 *
 *   monthly cost = (inTok/1e6 × inPrice + outTok/1e6 × outPrice) × monthlyRequests
 *
 * Detail:
 *
 *   1. Cost per request (per provider) = the input-token cost plus the
 *      output-token cost at that provider's published per-million rates. LLM
 *      APIs price input and output separately, and output is typically 3–5×
 *      more expensive than input, so the ranking is sensitive to the
 *      output:input token ratio of the workload, not just the volume.
 *
 *   2. Monthly cost (per provider) = cost per request × monthlyRequests.
 *
 *   3. The rows are sorted ascending by monthly cost. `savingsVsMax` for each
 *      row is the most-expensive provider's monthly cost minus that row's
 *      monthly cost — i.e. how much you save versus the worst option.
 *      `pctOfCheapest` is that row's cost as a fraction of the cheapest row's
 *      cost (1.0 for the cheapest; 2.0 means twice the price of the cheapest).
 *
 *   4. `maxMonthlySavings` is the spread between the most expensive and the
 *      cheapest — the headline "switching to the cheapest saves $X/mo" number.
 *
 * ANTI-STALENESS: prices are USER INPUTS, denominated per 1,000,000 tokens.
 * This engine NEVER hardcodes any provider's current price. Callers pass the
 * prices in; the page may seed dated example presets, but the source of truth
 * is always the user-entered value, verified against the provider's published
 * pricing page at the time of entry.
 *
 * This is a PURE-MATH estimator: it multiplies and sorts user-supplied
 * numbers. It includes only token-metered API cost. It does NOT model
 * infrastructure, self-hosting / GPU overhead, prompt caching, batch
 * discounts, committed-use discounts, image/audio tokens, rate-limit
 * constraints, or model quality. It makes no provider recommendation beyond
 * the arithmetic — it states which provider is cheapest at the inputs given.
 *
 * Sources (the public pricing pages users verify against — example anchors,
 * not hardcoded values):
 *   - Anthropic Claude API pricing: https://www.anthropic.com/pricing
 *   - OpenAI API pricing: https://openai.com/api/pricing/
 *   - Google Gemini API pricing: https://ai.google.dev/pricing
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** One provider/model row: a display name and its per-1M-token prices. */
export interface ProviderPrice {
  /** Display name, e.g. "Claude 3.5 Sonnet" or "GPT-4o". */
  name: string;
  /** Input price per 1,000,000 tokens, in dollars. Must be >= 0. */
  inputPricePerM: number;
  /** Output price per 1,000,000 tokens, in dollars. Must be >= 0. */
  outputPricePerM: number;
}

export interface ProviderComparisonInputs {
  /** The providers to compare. Must be non-empty. */
  providers: ProviderPrice[];
  /** Average input tokens per request (prompt + context). Must be >= 0. */
  inputTokensPerRequest: number;
  /** Average output tokens generated per request. Must be >= 0. */
  outputTokensPerRequest: number;
  /** Monthly request volume. Must be > 0. */
  monthlyRequests: number;
}

/** One scored row in the ranked comparison table. */
export interface ProviderComparisonRow {
  /** Provider display name. */
  name: string;
  /** Cost of a single request at this provider, in dollars. */
  costPerRequest: number;
  /** Monthly cost at this provider = costPerRequest × monthlyRequests. */
  monthlyCost: number;
  /** Most-expensive provider's monthly cost − this row's monthly cost (>= 0). */
  savingsVsMax: number;
  /** This row's monthly cost ÷ the cheapest row's monthly cost. 1.0 = cheapest. */
  pctOfCheapest: number;
}

export interface ProviderComparisonResult {
  /** Rows sorted ascending by monthly cost (cheapest first). */
  rows: ProviderComparisonRow[];
  /** Name of the cheapest provider. */
  cheapest: string;
  /** Name of the most expensive provider. */
  mostExpensive: string;
  /** Spread between most expensive and cheapest monthly cost (>= 0). */
  maxMonthlySavings: number;
}

const TOKENS_PER_MILLION = 1_000_000;

export function compareLlmProviders(inputs: ProviderComparisonInputs): ProviderComparisonResult {
  const { providers, inputTokensPerRequest, outputTokensPerRequest, monthlyRequests } = inputs;

  // --- Validation --------------------------------------------------------
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new RangeError("providers must be a non-empty array");
  }
  assertNonNegative(inputTokensPerRequest, "inputTokensPerRequest");
  assertNonNegative(outputTokensPerRequest, "outputTokensPerRequest");
  assertPositive(monthlyRequests, "monthlyRequests");

  providers.forEach((p, i) => {
    if (typeof p.name !== "string" || p.name.trim().length === 0) {
      throw new RangeError(`providers[${i}].name must be a non-empty string`);
    }
    assertFinite(p.inputPricePerM, `providers[${i}].inputPricePerM`);
    assertFinite(p.outputPricePerM, `providers[${i}].outputPricePerM`);
    assertNonNegative(p.inputPricePerM, `providers[${i}].inputPricePerM`);
    assertNonNegative(p.outputPricePerM, `providers[${i}].outputPricePerM`);
  });

  // --- Per-provider cost -------------------------------------------------
  // Cost per request = input-token cost + output-token cost, both at the
  // provider's per-1M rate. Monthly cost scales by request volume.
  const scored = providers.map((p) => {
    const inputCost = (inputTokensPerRequest / TOKENS_PER_MILLION) * p.inputPricePerM;
    const outputCost = (outputTokensPerRequest / TOKENS_PER_MILLION) * p.outputPricePerM;
    const costPerRequest = inputCost + outputCost;
    const monthlyCost = costPerRequest * monthlyRequests;
    return { name: p.name, costPerRequest, monthlyCost };
  });

  // --- Rank cheapest → most expensive ------------------------------------
  // Stable sort: equal-cost providers keep their input order, so the table is
  // deterministic when two providers price identically.
  scored.sort((a, b) => a.monthlyCost - b.monthlyCost);

  const cheapestCost = scored[0]!.monthlyCost;
  const mostExpensiveCost = scored[scored.length - 1]!.monthlyCost;
  const maxMonthlySavings = mostExpensiveCost - cheapestCost;

  const rows: ProviderComparisonRow[] = scored.map((row) => ({
    name: row.name,
    costPerRequest: round6(row.costPerRequest),
    monthlyCost: round2(row.monthlyCost),
    savingsVsMax: round2(mostExpensiveCost - row.monthlyCost),
    // Guard /0: if the cheapest provider is free (cost 0), every provider that
    // is also free is "1× the cheapest" and any paid provider is treated as
    // infinitely more expensive. Report Infinity rather than NaN so the UI can
    // render it sensibly.
    pctOfCheapest:
      cheapestCost > 0
        ? round4(row.monthlyCost / cheapestCost)
        : row.monthlyCost === 0
          ? 1
          : Infinity,
  }));

  return {
    rows,
    cheapest: scored[0]!.name,
    mostExpensive: scored[scored.length - 1]!.name,
    maxMonthlySavings: round2(maxMonthlySavings),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to 2 dp — for whole-dollar-scale monthly costs. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Round to 4 dp — for the cheapest-multiple ratio. */
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** Round to 6 dp — per-request costs are fractions of a cent. */
function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
