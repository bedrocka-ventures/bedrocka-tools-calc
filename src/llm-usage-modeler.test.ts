import { describe, expect, it } from "vitest";

import { modelLlmUsage, type UsageModelResult } from "./llm-usage-modeler";

/**
 * Hand-verified reference scenario:
 *   10,000 MAU × 20 requests/user/month                = 200,000 requests/mo
 *   500 input tokens/request  → 200,000 × 500          = 100,000,000 input tokens
 *   200 output tokens/request → 200,000 × 200          =  40,000,000 output tokens
 *   input  @ $3/M  → 100M / 1M × $3                     = $300
 *   output @ $15/M →  40M / 1M × $15                    = $600
 *   monthlyCost                                          = $900
 *   annualCost     = $900 × 12                           = $10,800
 *   costPerUser    = $900 / 10,000                       = $0.09
 *   costPerRequest = $900 / 200,000                      = $0.0045
 */
const BASE = {
  monthlyActiveUsers: 10_000,
  requestsPerUserPerMonth: 20,
  inputTokensPerRequest: 500,
  outputTokensPerRequest: 200,
  inputPricePerM: 3,
  outputPricePerM: 15,
};

describe("modelLlmUsage — hand-verified base scenario", () => {
  const r: UsageModelResult = modelLlmUsage(BASE);

  it("computes total volume and token totals", () => {
    expect(r.totalMonthlyRequests).toBe(200_000);
    expect(r.totalInputTokens).toBe(100_000_000);
    expect(r.totalOutputTokens).toBe(40_000_000);
  });

  it("computes monthly and annual cost", () => {
    expect(r.monthlyCost).toBe(900);
    expect(r.annualCost).toBe(10_800);
  });

  it("computes per-unit economics (cost per user, cost per request)", () => {
    expect(r.costPerUser).toBe(0.09);
    expect(r.costPerRequest).toBe(0.0045);
  });

  it("defaults stepsPerRequest to 1 (single-call request)", () => {
    const explicitOne = modelLlmUsage({ ...BASE, stepsPerRequest: 1 });
    expect(explicitOne.monthlyCost).toBe(r.monthlyCost);
    expect(explicitOne.totalInputTokens).toBe(r.totalInputTokens);
  });
});

describe("modelLlmUsage — multi-step agents multiply token usage", () => {
  it("stepsPerRequest = 3 triples token usage and cost vs. a single call", () => {
    const single = modelLlmUsage(BASE);
    const agent = modelLlmUsage({ ...BASE, stepsPerRequest: 3 });

    // Request count is unchanged — steps multiply tokens, not user actions.
    expect(agent.totalMonthlyRequests).toBe(single.totalMonthlyRequests);

    expect(agent.totalInputTokens).toBe(single.totalInputTokens * 3);
    expect(agent.totalOutputTokens).toBe(single.totalOutputTokens * 3);
    expect(agent.monthlyCost).toBe(single.monthlyCost * 3); // 900 × 3 = 2,700
    expect(agent.monthlyCost).toBe(2_700);
    expect(agent.annualCost).toBe(32_400);
    expect(agent.costPerUser).toBe(0.27);
  });

  it("a fractional step count (e.g. 1.5) scales tokens proportionally", () => {
    const r = modelLlmUsage({ ...BASE, stepsPerRequest: 1.5 });
    expect(r.totalInputTokens).toBe(150_000_000);
    expect(r.monthlyCost).toBe(1_350); // 900 × 1.5
  });
});

describe("modelLlmUsage — divide-by-zero guards", () => {
  it("returns 0 cost-per-user when there are no users (no NaN/Infinity)", () => {
    const r = modelLlmUsage({ ...BASE, monthlyActiveUsers: 0 });
    expect(r.totalMonthlyRequests).toBe(0);
    expect(r.monthlyCost).toBe(0);
    expect(r.costPerUser).toBe(0);
    expect(Number.isFinite(r.costPerUser)).toBe(true);
  });

  it("returns 0 cost-per-request when there are no requests", () => {
    const r = modelLlmUsage({ ...BASE, requestsPerUserPerMonth: 0 });
    expect(r.totalMonthlyRequests).toBe(0);
    expect(r.costPerRequest).toBe(0);
    expect(Number.isFinite(r.costPerRequest)).toBe(true);
  });
});

describe("modelLlmUsage — output is priced separately from input", () => {
  it("doubling only the output price changes only the output portion", () => {
    const r1 = modelLlmUsage(BASE); // $300 input + $600 output = $900
    const r2 = modelLlmUsage({ ...BASE, outputPricePerM: 30 }); // $300 + $1,200 = $1,500
    expect(r2.monthlyCost).toBe(1_500);
    expect(r2.monthlyCost - r1.monthlyCost).toBe(600);
  });

  it("a zero-output (classification) workload costs only the input side", () => {
    const r = modelLlmUsage({ ...BASE, outputTokensPerRequest: 0 });
    expect(r.totalOutputTokens).toBe(0);
    expect(r.monthlyCost).toBe(300); // input only
  });
});

describe("modelLlmUsage — validation", () => {
  it("throws RangeError on negative usage or price inputs", () => {
    expect(() => modelLlmUsage({ ...BASE, monthlyActiveUsers: -1 })).toThrow(RangeError);
    expect(() => modelLlmUsage({ ...BASE, inputTokensPerRequest: -100 })).toThrow(RangeError);
    expect(() => modelLlmUsage({ ...BASE, inputPricePerM: -3 })).toThrow(RangeError);
    expect(() => modelLlmUsage({ ...BASE, outputPricePerM: -15 })).toThrow(RangeError);
  });

  it("throws RangeError when stepsPerRequest is below 1", () => {
    expect(() => modelLlmUsage({ ...BASE, stepsPerRequest: 0 })).toThrow(RangeError);
    expect(() => modelLlmUsage({ ...BASE, stepsPerRequest: 0.5 })).toThrow(RangeError);
  });

  it("throws TypeError on non-finite inputs (NaN / Infinity)", () => {
    expect(() => modelLlmUsage({ ...BASE, monthlyActiveUsers: NaN })).toThrow(TypeError);
    expect(() => modelLlmUsage({ ...BASE, inputPricePerM: Infinity })).toThrow(TypeError);
  });
});
