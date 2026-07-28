/**
 * LLM usage & budget modeler — deterministic monthly/annual cost projection for
 * a production AI product from a single usage profile.
 *
 * This is a PURE-MATH estimator. It computes a cost from inputs the operator
 * supplies; it makes no recommendation and embeds no opinion. Crucially, the
 * per-million-token prices are USER INPUTS, never constants baked into the
 * engine — LLM API prices change often enough that any hard-coded number would
 * be wrong within weeks. Dated example presets belong on the page (with a
 * "verify current pricing" note); the engine only ever sees the price you pass.
 *
 * The math, in one line:
 *
 *   cost = (tokens used ÷ 1,000,000) × price-per-1,000,000-tokens
 *
 * Detail:
 *
 *   1. Total monthly requests = monthlyActiveUsers × requestsPerUserPerMonth.
 *      This is the number of distinct user-facing actions that hit an LLM in a
 *      month.
 *
 *   2. Per-request token usage is scaled by stepsPerRequest. A single chat turn
 *      is one step; a multi-step agent (parse intent → plan → retrieve →
 *      synthesize → review) re-invokes the model several times per user action,
 *      so its real token consumption is the per-call figure multiplied by the
 *      number of steps. stepsPerRequest is the single most under-modeled driver
 *      of an agent's bill — a 5-step loop costs 5× a naive single-call estimate.
 *
 *   3. Total input tokens  = totalRequests × inputTokensPerRequest  × steps.
 *      Total output tokens = totalRequests × outputTokensPerRequest × steps.
 *
 *   4. Cost = (inputTokens ÷ 1e6) × inputPricePerM
 *           + (outputTokens ÷ 1e6) × outputPricePerM.
 *      Input and output are priced separately because every major provider
 *      meters them at different rates (output is typically 3–5× the input rate).
 *
 *   5. annualCost   = monthlyCost × 12.
 *      costPerUser  = monthlyCost ÷ monthlyActiveUsers (guarded for /0).
 *      costPerRequest = monthlyCost ÷ totalMonthlyRequests (guarded for /0).
 *
 * Why per-MAU economics matter: the cost-per-user number is the one most teams
 * skip and most often regret. A product that is fine at 1,000 users can be
 * underwater at 100,000 if the per-MAU AI cost was never compared against the
 * gross-margin contribution per user. This engine surfaces that number directly
 * so unit economics are designed, not discovered on a bill.
 *
 * Token-pricing convention: every major provider quotes API prices per million
 * tokens (per-1M), input and output separately. That convention is what the
 * `inputPricePerM` / `outputPricePerM` inputs follow. See the provider pricing
 * pages cited on the calculator page for current numbers — those numbers are
 * inputs to this tool, never assumptions inside it.
 *
 * Disclaimer: this calculator is educational. It does not recommend a model,
 * provider, or pricing plan, and it does not store or transmit your figures.
 * Always confirm current per-token pricing on the provider's official pricing
 * page before you rely on a projection.
 */

import { assertNonNegative, assertPositive } from "./types";

const TOKENS_PER_MILLION = 1_000_000;

export interface UsageModelInputs {
  /** Monthly active users hitting the AI feature. Must be >= 0. */
  monthlyActiveUsers: number;
  /** Average LLM-backed requests per user per month. Must be >= 0. */
  requestsPerUserPerMonth: number;
  /** Average input (prompt) tokens per request, before the steps multiplier. >= 0. */
  inputTokensPerRequest: number;
  /** Average output (completion) tokens per request, before the steps multiplier. >= 0. */
  outputTokensPerRequest: number;
  /** Input price in dollars per 1,000,000 tokens. A USER INPUT — never a constant. >= 0. */
  inputPricePerM: number;
  /** Output price in dollars per 1,000,000 tokens. A USER INPUT — never a constant. >= 0. */
  outputPricePerM: number;
  /**
   * Steps (model invocations) per user request. 1 for a single chat turn; >1
   * for a multi-step agent, which multiplies token usage. Defaults to 1; must
   * be >= 1.
   */
  stepsPerRequest?: number;
}

export interface UsageModelResult {
  /** monthlyActiveUsers × requestsPerUserPerMonth. */
  totalMonthlyRequests: number;
  /** totalMonthlyRequests × inputTokensPerRequest × stepsPerRequest. */
  totalInputTokens: number;
  /** totalMonthlyRequests × outputTokensPerRequest × stepsPerRequest. */
  totalOutputTokens: number;
  /** Total monthly cost in dollars (input + output token cost). */
  monthlyCost: number;
  /** monthlyCost × 12. */
  annualCost: number;
  /** monthlyCost ÷ monthlyActiveUsers (0 when there are no users). */
  costPerUser: number;
  /** monthlyCost ÷ totalMonthlyRequests (0 when there are no requests). */
  costPerRequest: number;
}

export function modelLlmUsage(inputs: UsageModelInputs): UsageModelResult {
  const {
    monthlyActiveUsers,
    requestsPerUserPerMonth,
    inputTokensPerRequest,
    outputTokensPerRequest,
    inputPricePerM,
    outputPricePerM,
    stepsPerRequest = 1,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(monthlyActiveUsers, "monthlyActiveUsers");
  assertNonNegative(requestsPerUserPerMonth, "requestsPerUserPerMonth");
  assertNonNegative(inputTokensPerRequest, "inputTokensPerRequest");
  assertNonNegative(outputTokensPerRequest, "outputTokensPerRequest");
  assertNonNegative(inputPricePerM, "inputPricePerM");
  assertNonNegative(outputPricePerM, "outputPricePerM");
  // stepsPerRequest must be a finite number >= 1 (a request is at least one model call).
  assertPositive(stepsPerRequest, "stepsPerRequest");
  if (stepsPerRequest < 1) {
    throw new RangeError(`stepsPerRequest must be >= 1; got ${stepsPerRequest}`);
  }

  // --- Volume ------------------------------------------------------------
  const totalMonthlyRequests = monthlyActiveUsers * requestsPerUserPerMonth;

  // --- Token usage (per-request tokens scaled by the steps multiplier) ----
  const totalInputTokens = totalMonthlyRequests * inputTokensPerRequest * stepsPerRequest;
  const totalOutputTokens = totalMonthlyRequests * outputTokensPerRequest * stepsPerRequest;

  // --- Cost (input and output priced separately, per 1M tokens) -----------
  const inputCost = (totalInputTokens / TOKENS_PER_MILLION) * inputPricePerM;
  const outputCost = (totalOutputTokens / TOKENS_PER_MILLION) * outputPricePerM;
  const monthlyCost = inputCost + outputCost;
  const annualCost = monthlyCost * 12;

  // --- Per-unit economics (guard divide-by-zero) --------------------------
  const costPerUser = monthlyActiveUsers > 0 ? monthlyCost / monthlyActiveUsers : 0;
  const costPerRequest = totalMonthlyRequests > 0 ? monthlyCost / totalMonthlyRequests : 0;

  return {
    totalMonthlyRequests: round2(totalMonthlyRequests),
    totalInputTokens: Math.round(totalInputTokens),
    totalOutputTokens: Math.round(totalOutputTokens),
    monthlyCost: round2(monthlyCost),
    annualCost: round2(annualCost),
    costPerUser: round4(costPerUser),
    costPerRequest: round4(costPerRequest),
  };
}

// ---------- helpers -----------------------------------------------------

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
