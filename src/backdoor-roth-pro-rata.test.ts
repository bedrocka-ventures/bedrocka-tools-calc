import { describe, expect, it } from "vitest";

import { computeBackdoorRothProRata } from "./backdoor-roth-pro-rata";

/**
 * Hand-verified reference scenario — the worked example from the page FAQ:
 * a $90,000 pre-tax SEP-IRA, a $7,000 non-deductible contribution as basis,
 * converting $7,000.
 *
 *   totalIraPool          = 90,000 + 7,000          = 97,000.00
 *   nonTaxableFraction    = 7,000 / 97,000          = 0.0721649…  (7.22%)
 *   nonTaxablePortion     = 7,000 × 0.0721649…      = 505.15      (≈ $505)
 *   taxablePortion        = 7,000 − 505.15…         = 6,494.85    (≈ $6,495)
 *   taxablePct            = 6,494.85 / 7,000 × 100  = 92.78%
 *   carryForwardBasis     = max(0, 7,000 − 505.15)  = 6,494.85
 *   taxableIfPreTaxRolledOut = max(0, 7,000 − 7,000) = 0.00
 */

describe("computeBackdoorRothProRata — FAQ reference scenario ($90k / $7k / $7k)", () => {
  const r = computeBackdoorRothProRata({
    preTaxBalance: 90_000,
    afterTaxBasis: 7_000,
    conversionAmount: 7_000,
  });

  it("aggregates the pro-rata pool to $97,000", () => {
    expect(r.totalIraPool).toBe(97_000);
  });

  it("non-taxable fraction is 7.22%", () => {
    expect(r.nonTaxableFractionPct).toBe(7.22);
  });

  it("non-taxable portion is ≈ $505 (to within rounding)", () => {
    expect(r.nonTaxablePortion).toBeCloseTo(505, 0);
    expect(r.nonTaxablePortion).toBe(505.15);
  });

  it("taxable portion is ≈ $6,495 (to within rounding)", () => {
    expect(r.taxablePortion).toBeCloseTo(6_495, 0);
    expect(r.taxablePortion).toBe(6_494.85);
  });

  it("taxable + non-taxable reconstruct the full conversion", () => {
    expect(r.taxablePortion + r.nonTaxablePortion).toBeCloseTo(7_000, 2);
  });

  it("taxable percent ≈ 92.78%", () => {
    expect(r.taxablePct).toBe(92.78);
  });

  it("carry-forward basis equals basis minus the non-taxable portion used", () => {
    expect(r.carryForwardBasis).toBe(6_494.85);
  });

  it("taxableIfPreTaxRolledOut is ~0 for a clean conversion ≤ basis", () => {
    expect(r.taxableIfPreTaxRolledOut).toBe(0);
  });
});

describe("computeBackdoorRothProRata — clean backdoor (no pre-tax balance)", () => {
  it("zero pre-tax balance makes the conversion 100% non-taxable", () => {
    const r = computeBackdoorRothProRata({
      preTaxBalance: 0,
      afterTaxBasis: 7_000,
      conversionAmount: 7_000,
    });
    expect(r.totalIraPool).toBe(7_000);
    expect(r.nonTaxableFractionPct).toBe(100);
    expect(r.nonTaxablePortion).toBe(7_000);
    expect(r.taxablePortion).toBe(0);
    expect(r.taxablePct).toBe(0);
    expect(r.carryForwardBasis).toBe(0);
    expect(r.taxableIfPreTaxRolledOut).toBe(0);
  });
});

describe("computeBackdoorRothProRata — fully pre-tax (no basis)", () => {
  it("zero basis makes the conversion 100% taxable", () => {
    const r = computeBackdoorRothProRata({
      preTaxBalance: 50_000,
      afterTaxBasis: 0,
      conversionAmount: 10_000,
    });
    expect(r.totalIraPool).toBe(50_000);
    expect(r.nonTaxableFractionPct).toBe(0);
    expect(r.nonTaxablePortion).toBe(0);
    expect(r.taxablePortion).toBe(10_000);
    expect(r.taxablePct).toBe(100);
    expect(r.carryForwardBasis).toBe(0);
    // No basis, so rolling pre-tax out leaves the entire conversion taxable.
    expect(r.taxableIfPreTaxRolledOut).toBe(10_000);
  });
});

describe("computeBackdoorRothProRata — carry-forward basis math", () => {
  it("only the consumed portion of basis is spent; the rest carries forward", () => {
    // pool = 30,000; fraction = 6,000/30,000 = 0.20; convert 5,000.
    // nonTaxablePortion = 5,000 × 0.20 = 1,000 → basis used = 1,000.
    // carryForwardBasis = 6,000 − 1,000 = 5,000.
    const r = computeBackdoorRothProRata({
      preTaxBalance: 24_000,
      afterTaxBasis: 6_000,
      conversionAmount: 5_000,
    });
    expect(r.totalIraPool).toBe(30_000);
    expect(r.nonTaxableFractionPct).toBe(20);
    expect(r.nonTaxablePortion).toBe(1_000);
    expect(r.taxablePortion).toBe(4_000);
    expect(r.carryForwardBasis).toBe(5_000);
  });
});

describe("computeBackdoorRothProRata — partial conversion", () => {
  it("converting part of the pool splits proportionally at the pool's fraction", () => {
    // pool = 100,000; fraction = 10,000/100,000 = 0.10; convert 40,000.
    // nonTaxablePortion = 40,000 × 0.10 = 4,000; taxable = 36,000.
    const r = computeBackdoorRothProRata({
      preTaxBalance: 90_000,
      afterTaxBasis: 10_000,
      conversionAmount: 40_000,
    });
    expect(r.totalIraPool).toBe(100_000);
    expect(r.nonTaxableFractionPct).toBe(10);
    expect(r.nonTaxablePortion).toBe(4_000);
    expect(r.taxablePortion).toBe(36_000);
    expect(r.taxablePct).toBe(90);
    expect(r.carryForwardBasis).toBe(6_000); // 10,000 − 4,000
  });
});

describe("computeBackdoorRothProRata — taint comparison (401(k) rollout)", () => {
  it("rolling pre-tax out leaves only the above-basis conversion taxable", () => {
    // Convert 12,000 against 8,000 basis: after rollout, 12,000 − 8,000 = 4,000 taxable.
    const r = computeBackdoorRothProRata({
      preTaxBalance: 100_000,
      afterTaxBasis: 8_000,
      conversionAmount: 12_000,
    });
    expect(r.taxableIfPreTaxRolledOut).toBe(4_000);
    // Without the rollout, the pro-rata taxable portion is far higher.
    expect(r.taxablePortion).toBeGreaterThan(r.taxableIfPreTaxRolledOut);
  });
});

describe("computeBackdoorRothProRata — validation", () => {
  it("throws RangeError when the conversion exceeds the total pool", () => {
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 5_000,
        afterTaxBasis: 2_000,
        conversionAmount: 8_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when the pool is zero", () => {
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 0,
        afterTaxBasis: 0,
        conversionAmount: 1_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a non-positive conversion amount", () => {
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 10_000,
        afterTaxBasis: 1_000,
        conversionAmount: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 10_000,
        afterTaxBasis: 1_000,
        conversionAmount: -500,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on negative balances or basis", () => {
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: -1_000,
        afterTaxBasis: 1_000,
        conversionAmount: 500,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 10_000,
        afterTaxBasis: -1_000,
        conversionAmount: 500,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: Number.NaN,
        afterTaxBasis: 1_000,
        conversionAmount: 500,
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeBackdoorRothProRata({
        preTaxBalance: 10_000,
        afterTaxBasis: 1_000,
        conversionAmount: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(TypeError);
  });
});
