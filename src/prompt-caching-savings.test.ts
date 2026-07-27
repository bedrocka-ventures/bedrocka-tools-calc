import { describe, expect, it } from "vitest";

import {
  DEFAULT_CACHE_HIT_RATE,
  DEFAULT_CACHE_READ_MULTIPLIER,
  DEFAULT_CACHE_WRITE_MULTIPLIER,
  computeCachingSavings,
  type CachingResult,
} from "./prompt-caching-savings";

/**
 * Hand-verified reference values. All money rounded to 2dp, % to 2dp, the
 * effective prefix price to 4dp — matching the engine's rounding.
 *
 * Scenario A — large stable prefix, high hit rate (the canonical win):
 *   prefix 50,000 · unique 500 · output 500 · 10,000 req/mo
 *   base $3/M · output $15/M · write 1.25× · read 0.1× · hit 0.9
 *
 *   WITHOUT:
 *     input per req  = (50,000 + 500)/1e6 × 3   = 50,500/1e6 × 3 = 0.1515
 *     output per req = 500/1e6 × 15             = 0.0075
 *     per req        = 0.159  →  × 10,000       = 1,590.00
 *
 *   WITH:
 *     blendedPrefixFactor = 0.9×0.1 + 0.1×1.25  = 0.09 + 0.125 = 0.215
 *     prefix per req = 50,000/1e6 × 3 × 0.215   = 0.15 × 0.215 = 0.03225
 *     unique per req = 500/1e6 × 3              = 0.0015
 *     output per req = 0.0075
 *     per req        = 0.04125  →  × 10,000     = 412.50
 *
 *   savings    = 1,590.00 − 412.50              = 1,177.50
 *   savingsPct = 1,177.50 / 1,590.00 × 100      = 74.0566… → 74.06
 *   effectivePrefixPricePerM = 3 × 0.215        = 0.645
 */
const SCENARIO_A = {
  cacheablePrefixTokens: 50_000,
  uniqueInputTokens: 500,
  outputTokens: 500,
  requestsPerMonth: 10_000,
  basePricePerM: 3,
  outputPricePerM: 15,
  cacheWriteMultiplier: 1.25,
  cacheReadMultiplier: 0.1,
  cacheHitRate: 0.9,
};

describe("computeCachingSavings — large prefix, high hit rate (hand-verified)", () => {
  const r: CachingResult = computeCachingSavings(SCENARIO_A);

  it("computes the uncached monthly baseline", () => {
    expect(r.costWithoutCaching).toBe(1_590.0);
  });

  it("computes the cached monthly cost", () => {
    expect(r.costWithCaching).toBe(412.5);
  });

  it("computes a large monthly savings", () => {
    expect(r.monthlySavings).toBe(1_177.5);
  });

  it("computes savings percent to 2dp", () => {
    expect(r.savingsPct).toBe(74.06);
  });

  it("computes the effective prefix price per 1M", () => {
    // 3 × (0.9×0.1 + 0.1×1.25) = 3 × 0.215 = 0.645
    expect(r.effectivePrefixPricePerM).toBe(0.645);
  });

  it("breaks the cached scenario into prefix + unique + output that sum to the cached cost", () => {
    expect(r.breakdown.map((b) => b.label)).toEqual([
      "Cached prefix (blended)",
      "Unique input (base rate)",
      "Output",
    ]);
    // prefix 322.50 + unique 15.00 + output 75.00 = 412.50
    expect(r.breakdown[0]?.cost).toBe(322.5);
    expect(r.breakdown[1]?.cost).toBe(15.0);
    expect(r.breakdown[2]?.cost).toBe(75.0);
    const sum = r.breakdown.reduce((acc, b) => acc + b.cost, 0);
    expect(round2(sum)).toBe(r.costWithCaching);
  });
});

describe("computeCachingSavings — hit-rate edges", () => {
  /**
   * hitRate = 0: every call misses, every prefix is a cache WRITE at 1.25× base.
   * Caching is then strictly MORE expensive than not caching → negative savings.
   *
   *   blendedPrefixFactor = 0×0.1 + 1×1.25 = 1.25
   *   prefix per req = 0.15 × 1.25 = 0.1875  (vs 0.15 uncached)
   *   WITH per req   = 0.1875 + 0.0015 + 0.0075 = 0.1965  → × 10,000 = 1,965.00
   *   savings = 1,590.00 − 1,965.00 = −375.00   (negative, by design)
   */
  it("hitRate = 0 → caching costs MORE (negative savings, write premium only)", () => {
    const r = computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 0 });
    expect(r.costWithCaching).toBe(1_965.0);
    expect(r.monthlySavings).toBe(-375.0);
    expect(r.monthlySavings).toBeLessThan(0);
    expect(r.savingsPct).toBeLessThan(0);
    // effective prefix price = 3 × 1.25 = 3.75 (higher than the 3.0 base)
    expect(r.effectivePrefixPricePerM).toBe(3.75);
  });

  /**
   * hitRate = 1: every call hits, every prefix is a cache READ at 0.1× base —
   * the maximum possible savings.
   *
   *   blendedPrefixFactor = 1×0.1 + 0×1.25 = 0.1
   *   prefix per req = 0.15 × 0.1 = 0.015
   *   WITH per req   = 0.015 + 0.0015 + 0.0075 = 0.024  → × 10,000 = 240.00
   *   savings = 1,590.00 − 240.00 = 1,350.00
   *   savingsPct = 1,350 / 1,590 × 100 = 84.9056… → 84.91
   */
  it("hitRate = 1 → maximum savings (read rate only)", () => {
    const r = computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 1 });
    expect(r.costWithCaching).toBe(240.0);
    expect(r.monthlySavings).toBe(1_350.0);
    expect(r.savingsPct).toBe(84.91);
    expect(r.effectivePrefixPricePerM).toBe(0.3); // 3 × 0.1
  });

  it("savings strictly increase as the hit rate rises (0 < 0.9 < 1)", () => {
    const miss = computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 0 });
    const mid = computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 0.9 });
    const hit = computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 1 });
    expect(miss.monthlySavings).toBeLessThan(mid.monthlySavings);
    expect(mid.monthlySavings).toBeLessThan(hit.monthlySavings);
  });
});

describe("computeCachingSavings — defaults are applied when omitted", () => {
  it("uses the documented typical defaults when multipliers/hit-rate are absent", () => {
    const explicit = computeCachingSavings(SCENARIO_A);
    const withDefaults = computeCachingSavings({
      cacheablePrefixTokens: SCENARIO_A.cacheablePrefixTokens,
      uniqueInputTokens: SCENARIO_A.uniqueInputTokens,
      outputTokens: SCENARIO_A.outputTokens,
      requestsPerMonth: SCENARIO_A.requestsPerMonth,
      basePricePerM: SCENARIO_A.basePricePerM,
      outputPricePerM: SCENARIO_A.outputPricePerM,
    });
    // SCENARIO_A's explicit multipliers/hit-rate equal the exported defaults,
    // so omitting them must reproduce the same result.
    expect(DEFAULT_CACHE_WRITE_MULTIPLIER).toBe(1.25);
    expect(DEFAULT_CACHE_READ_MULTIPLIER).toBe(0.1);
    expect(DEFAULT_CACHE_HIT_RATE).toBe(0.9);
    expect(withDefaults).toEqual(explicit);
  });
});

describe("computeCachingSavings — anti-staleness: prices are caller-supplied", () => {
  /**
   * Doubling the base + output prices doubles every dollar figure but leaves the
   * SAVINGS PERCENT unchanged — proving prices are pure inputs, not constants.
   */
  it("doubling prices doubles dollars but holds savings percent constant", () => {
    const base = computeCachingSavings(SCENARIO_A);
    const doubled = computeCachingSavings({
      ...SCENARIO_A,
      basePricePerM: SCENARIO_A.basePricePerM * 2,
      outputPricePerM: SCENARIO_A.outputPricePerM * 2,
    });
    expect(doubled.costWithoutCaching).toBe(round2(base.costWithoutCaching * 2));
    expect(doubled.costWithCaching).toBe(round2(base.costWithCaching * 2));
    expect(doubled.savingsPct).toBe(base.savingsPct);
  });

  /**
   * Custom OpenAI-style economics (1.0× write, 0.5× read, 0.8 hit) drive a
   * different blended factor and a different effective prefix price — all from
   * inputs, nothing hard-coded.
   *   blended = 0.8×0.5 + 0.2×1.0 = 0.4 + 0.2 = 0.6 ; effective = 2.50 × 0.6 = 1.50
   */
  it("honors custom multipliers and hit rate end to end", () => {
    const r = computeCachingSavings({
      ...SCENARIO_A,
      basePricePerM: 2.5,
      outputPricePerM: 10,
      cacheWriteMultiplier: 1.0,
      cacheReadMultiplier: 0.5,
      cacheHitRate: 0.8,
    });
    expect(r.effectivePrefixPricePerM).toBe(1.5);
  });
});

describe("computeCachingSavings — zero / degenerate inputs", () => {
  it("zero requests → zero everywhere and 0% (guarded /0)", () => {
    const r = computeCachingSavings({ ...SCENARIO_A, requestsPerMonth: 0 });
    expect(r.costWithoutCaching).toBe(0);
    expect(r.costWithCaching).toBe(0);
    expect(r.monthlySavings).toBe(0);
    expect(r.savingsPct).toBe(0);
  });

  it("zero cacheable prefix → caching changes nothing (no savings, no penalty)", () => {
    const r = computeCachingSavings({ ...SCENARIO_A, cacheablePrefixTokens: 0 });
    expect(r.costWithCaching).toBe(r.costWithoutCaching);
    expect(r.monthlySavings).toBe(0);
    expect(r.savingsPct).toBe(0);
  });
});

describe("computeCachingSavings — validation", () => {
  it("throws RangeError when cacheHitRate > 1", () => {
    expect(() => computeCachingSavings({ ...SCENARIO_A, cacheHitRate: 1.5 })).toThrow(RangeError);
  });

  it("throws RangeError when cacheHitRate < 0", () => {
    expect(() => computeCachingSavings({ ...SCENARIO_A, cacheHitRate: -0.1 })).toThrow(RangeError);
  });

  it("throws RangeError on negative token counts", () => {
    expect(() => computeCachingSavings({ ...SCENARIO_A, cacheablePrefixTokens: -1 })).toThrow(
      RangeError,
    );
    expect(() => computeCachingSavings({ ...SCENARIO_A, outputTokens: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on negative prices or multipliers", () => {
    expect(() => computeCachingSavings({ ...SCENARIO_A, basePricePerM: -3 })).toThrow(RangeError);
    expect(() => computeCachingSavings({ ...SCENARIO_A, cacheReadMultiplier: -0.1 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite hit rate", () => {
    expect(() => computeCachingSavings({ ...SCENARIO_A, cacheHitRate: NaN })).toThrow(TypeError);
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
