import { describe, expect, it } from "vitest";

import { computeLlmCost, type LlmCostResult } from "./llm-cost";

/**
 * Hand-verified reference values (all prices are USER INPUTS — the engine
 * hardcodes none of them; these are illustrative numbers, not live prices):
 *
 *   1,000 input tokens @ $3 /M  = 1000/1e6 × 3  = $0.003
 *     500 output tokens @ $15/M =  500/1e6 × 15 = $0.0075
 *   ─────────────────────────────────────────────────────
 *   cost/request                               = $0.0105
 *   × 100,000 requests/month                   = $1,050.00
 *   effective $/M = 0.0105 / 1,500 tokens × 1e6 = $7.00
 *
 *   cached read: 10,000 tokens @ $0.30/M       = $0.003
 */

describe("computeLlmCost — canonical worked example (hand-verified)", () => {
  const r: LlmCostResult = computeLlmCost({
    inputTokens: 1_000,
    outputTokens: 500,
    inputPricePerM: 3,
    outputPricePerM: 15,
    requestsPerMonth: 100_000,
  });

  it("splits input and output cost correctly", () => {
    expect(r.inputCost).toBe(0.003);
    expect(r.outputCost).toBe(0.0075);
    expect(r.cachedCost).toBe(0);
  });

  it("sums to $0.0105 per request", () => {
    expect(r.costPerRequest).toBe(0.0105);
  });

  it("scales to $1,050/month at 100k requests", () => {
    expect(r.monthlyCost).toBe(1_050);
  });

  it("reports a blended effective price of $7.00 per 1M tokens", () => {
    expect(r.effectivePricePerM).toBe(7);
  });

  it("emits a 2-row breakdown (no cached row when no cached tokens)", () => {
    expect(r.breakdown).toHaveLength(2);
    expect(r.breakdown[0]).toEqual({
      label: "Input tokens",
      tokens: 1_000,
      pricePerM: 3,
      cost: 0.003,
    });
    expect(r.breakdown[1]?.label).toBe("Output tokens");
  });
});

describe("computeLlmCost — monthly cost is null when no volume is supplied", () => {
  it("returns null monthlyCost, keeps costPerRequest", () => {
    const r = computeLlmCost({
      inputTokens: 2_000,
      outputTokens: 800,
      inputPricePerM: 0.15,
      outputPricePerM: 0.6,
    });
    // 2000/1e6×0.15 = 0.0003 ; 800/1e6×0.6 = 0.00048 ; sum = 0.00078
    expect(r.inputCost).toBe(0.0003);
    expect(r.outputCost).toBe(0.00048);
    expect(r.costPerRequest).toBe(0.00078);
    expect(r.monthlyCost).toBeNull();
  });
});

describe("computeLlmCost — cached input tokens", () => {
  it("bills cached tokens at the explicit cache-read price (lower than input)", () => {
    const r = computeLlmCost({
      inputTokens: 1_000,
      outputTokens: 500,
      inputPricePerM: 3,
      outputPricePerM: 15,
      cachedInputTokens: 10_000,
      cacheReadPricePerM: 0.3,
      requestsPerMonth: 1_000,
    });
    // cached: 10000/1e6 × 0.30 = 0.003
    expect(r.cachedCost).toBe(0.003);
    // per request: 0.003 (in) + 0.0075 (out) + 0.003 (cached) = 0.0135
    expect(r.costPerRequest).toBe(0.0135);
    expect(r.monthlyCost).toBe(13.5);
    // breakdown now has a third row
    expect(r.breakdown).toHaveLength(3);
    expect(r.breakdown[2]).toEqual({
      label: "Cached input tokens",
      tokens: 10_000,
      pricePerM: 0.3,
      cost: 0.003,
    });
  });

  it("falls back to the standard input price when no cache-read price is given", () => {
    const r = computeLlmCost({
      inputTokens: 0,
      outputTokens: 0,
      inputPricePerM: 3,
      outputPricePerM: 15,
      cachedInputTokens: 1_000,
    });
    // no discount assumed: 1000/1e6 × 3 = 0.003
    expect(r.cachedCost).toBe(0.003);
    expect(r.breakdown[2]?.pricePerM).toBe(3);
  });
});

describe("computeLlmCost — effective price + edge cases", () => {
  it("returns 0 effective price for a zero-token request (no /0 NaN)", () => {
    const r = computeLlmCost({
      inputTokens: 0,
      outputTokens: 0,
      inputPricePerM: 3,
      outputPricePerM: 15,
    });
    expect(r.costPerRequest).toBe(0);
    expect(r.effectivePricePerM).toBe(0);
    expect(Number.isNaN(r.effectivePricePerM)).toBe(false);
  });

  it("blends cached tokens into the effective price denominator", () => {
    const r = computeLlmCost({
      inputTokens: 1_000,
      outputTokens: 1_000,
      inputPricePerM: 3,
      outputPricePerM: 15,
      cachedInputTokens: 2_000,
      cacheReadPricePerM: 0.3,
    });
    // costs: 0.003 + 0.015 + 0.0006 = 0.0186 over 4000 tokens
    // effective = 0.0186 / 4000 × 1e6 = 4.65
    expect(r.costPerRequest).toBe(0.0186);
    expect(r.effectivePricePerM).toBe(4.65);
  });

  it("rounds to 6 decimal places (sub-cent precision preserved)", () => {
    const r = computeLlmCost({
      inputTokens: 1,
      outputTokens: 0,
      inputPricePerM: 3,
      outputPricePerM: 15,
    });
    // 1/1e6 × 3 = 0.000003 — survives 6dp rounding, would vanish at cents
    expect(r.inputCost).toBe(0.000003);
    expect(r.costPerRequest).toBe(0.000003);
  });

  it("a zero monthly volume yields a zero monthly cost (not null)", () => {
    const r = computeLlmCost({
      inputTokens: 1_000,
      outputTokens: 500,
      inputPricePerM: 3,
      outputPricePerM: 15,
      requestsPerMonth: 0,
    });
    expect(r.monthlyCost).toBe(0);
  });
});

describe("computeLlmCost — validation throws on bad inputs", () => {
  it("throws RangeError on negative token counts", () => {
    expect(() =>
      computeLlmCost({
        inputTokens: -1,
        outputTokens: 500,
        inputPricePerM: 3,
        outputPricePerM: 15,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: -500,
        inputPricePerM: 3,
        outputPricePerM: 15,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on negative prices", () => {
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: 500,
        inputPricePerM: -3,
        outputPricePerM: 15,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: 500,
        inputPricePerM: 3,
        outputPricePerM: -15,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative cache-read price or request volume", () => {
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: 500,
        inputPricePerM: 3,
        outputPricePerM: 15,
        cachedInputTokens: 100,
        cacheReadPricePerM: -0.3,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: 500,
        inputPricePerM: 3,
        outputPricePerM: 15,
        requestsPerMonth: -1,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on non-finite inputs (NaN / Infinity)", () => {
    expect(() =>
      computeLlmCost({
        inputTokens: Number.NaN,
        outputTokens: 500,
        inputPricePerM: 3,
        outputPricePerM: 15,
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeLlmCost({
        inputTokens: 1_000,
        outputTokens: 500,
        inputPricePerM: Number.POSITIVE_INFINITY,
        outputPricePerM: 15,
      }),
    ).toThrow(TypeError);
  });
});
