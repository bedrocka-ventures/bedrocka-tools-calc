import { describe, expect, it } from "vitest";

import {
  DEFAULT_GRANT_TAX_RATE_PCT,
  computeStateGrantRoi,
} from "./state-grant-roi";

/**
 * Hand-verified reference scenario — a $50,000 grant, 25% estimated win rate,
 * 40 hours to prepare, $100/hr opportunity cost, no direct costs, no ongoing
 * compliance, taxable at the default 21%:
 *
 *   afterTaxGrantValue      = 50,000 × (1 − 0.21) = 50,000 × 0.79 = 39,500.00
 *   totalApplicationCost    = 40 × 100 + 0 + 0    = 4,000.00
 *   expected after-tax award= 39,500 × 0.25        = 9,875.00
 *   expectedNetValue        = 9,875 − 4,000        = 5,875.00
 *   expectedValuePerHour    = 9,875 / 40           = 246.875 → 246.88
 *   roiPct                  = 5,875 / 4,000 × 100  = 146.875 → 146.88  (≈ 146.9%)
 *   breakEvenProbabilityPct = 4,000 / 39,500 × 100 = 10.1266 → 10.13
 *   worthPursuing           = 5,875 > 0            = true
 */

describe("computeStateGrantRoi — reference scenario ($50k, 25%, 40h, $100/hr, taxable 21%)", () => {
  const r = computeStateGrantRoi({
    grantAmount: 50_000,
    awardProbabilityPct: 25,
    applicationHours: 40,
    hourlyValue: 100,
    directApplicationCosts: 0,
    taxable: true,
    taxRatePct: 21,
  });

  it("computes the after-tax grant value (39,500)", () => {
    expect(r.afterTaxGrantValue).toBe(39_500);
  });

  it("computes the total application cost (4,000)", () => {
    expect(r.totalApplicationCost).toBe(4_000);
  });

  it("computes expected net value (5,875)", () => {
    expect(r.expectedNetValue).toBe(5_875);
  });

  it("computes expected value per hour (246.88)", () => {
    expect(r.expectedValuePerHour).toBe(246.88);
  });

  it("computes ROI percentage (146.88 ≈ 146.9%)", () => {
    expect(r.roiPct).toBe(146.88);
  });

  it("computes break-even probability (10.13%)", () => {
    expect(r.breakEvenProbabilityPct).toBe(10.13);
  });

  it("flags the grant as worth pursuing", () => {
    expect(r.worthPursuing).toBe(true);
  });
});

describe("computeStateGrantRoi — defaults", () => {
  it("defaults taxable=true at the 21% rate", () => {
    const withDefaults = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
    });
    const explicit = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      directApplicationCosts: 0,
      complianceHoursPerYear: 0,
      complianceYears: 1,
      taxable: true,
      taxRatePct: DEFAULT_GRANT_TAX_RATE_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_GRANT_TAX_RATE_PCT).toBe(21);
  });
});

describe("computeStateGrantRoi — tax treatment toggle", () => {
  it("turning tax off raises the after-tax value to the full grant", () => {
    const taxed = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: true,
      taxRatePct: 21,
    });
    const untaxed = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: false,
    });

    // Full grant value (no haircut) when not taxable.
    expect(untaxed.afterTaxGrantValue).toBe(50_000);
    expect(untaxed.afterTaxGrantValue).toBeGreaterThan(taxed.afterTaxGrantValue);

    // Higher after-tax value flows through to a higher expected net value:
    //   50,000 × 0.25 − 4,000 = 8,500
    expect(untaxed.expectedNetValue).toBe(8_500);
    expect(untaxed.expectedNetValue).toBeGreaterThan(taxed.expectedNetValue);
  });

  it("taxRatePct is ignored when taxable is false", () => {
    const a = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: false,
      taxRatePct: 21,
    });
    const b = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: false,
      taxRatePct: 50,
    });
    expect(a).toEqual(b);
  });
});

describe("computeStateGrantRoi — compliance burden", () => {
  it("ongoing compliance hours raise the total cost and lower net value", () => {
    const noCompliance = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: true,
      taxRatePct: 21,
    });
    // 10 hrs/yr × 3 yrs × $100/hr = $3,000 of additional cost.
    const withCompliance = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      complianceHoursPerYear: 10,
      complianceYears: 3,
      taxable: true,
      taxRatePct: 21,
    });

    expect(withCompliance.totalApplicationCost).toBe(7_000); // 4,000 + 3,000
    expect(withCompliance.totalApplicationCost).toBeGreaterThan(
      noCompliance.totalApplicationCost,
    );

    // Expected net value falls by exactly the added cost: 5,875 − 3,000 = 2,875.
    expect(withCompliance.expectedNetValue).toBe(2_875);
    expect(withCompliance.expectedNetValue).toBeLessThan(noCompliance.expectedNetValue);

    // EV/hr divides the same expected award over more total hours (70 vs 40):
    //   9,875 / 70 = 141.071… → 141.07
    expect(withCompliance.expectedValuePerHour).toBe(141.07);
  });

  it("direct application costs raise the total cost", () => {
    const r = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      directApplicationCosts: 2_500, // e.g. a grant writer's flat fee
      taxable: true,
      taxRatePct: 21,
    });
    expect(r.totalApplicationCost).toBe(6_500); // 4,000 + 2,500
    expect(r.expectedNetValue).toBe(3_375); // 9,875 − 6,500
  });
});

describe("computeStateGrantRoi — break-even probability", () => {
  it("at the break-even probability, expected net value is ~0", () => {
    // Break-even for the reference scenario is 10.13%. Run the engine at that
    // probability and confirm expectedNetValue lands within rounding of zero.
    const r = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 10.13,
      applicationHours: 40,
      hourlyValue: 100,
      taxable: true,
      taxRatePct: 21,
    });
    expect(Math.abs(r.expectedNetValue)).toBeLessThan(5);
  });

  it("below break-even the grant is not worth pursuing; above, it is", () => {
    const below = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 5, // < 10.13% break-even
      applicationHours: 40,
      hourlyValue: 100,
      taxable: true,
      taxRatePct: 21,
    });
    const above = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25, // > 10.13% break-even
      applicationHours: 40,
      hourlyValue: 100,
      taxable: true,
      taxRatePct: 21,
    });
    expect(below.worthPursuing).toBe(false);
    expect(below.expectedNetValue).toBeLessThan(0);
    expect(above.worthPursuing).toBe(true);
    expect(above.expectedNetValue).toBeGreaterThan(0);
  });
});

describe("computeStateGrantRoi — never worth it (break-even > 100)", () => {
  it("reports break-even > 100 and worthPursuing=false when cost exceeds the after-tax award", () => {
    // A tiny $2,000 grant against a $200/hr rate and 60 application hours:
    //   afterTax = 2,000 × 0.79 = 1,580
    //   cost     = 60 × 200 = 12,000  (>> the entire after-tax award)
    //   break-even = 12,000 / 1,580 × 100 = 759.49% — impossible
    const r = computeStateGrantRoi({
      grantAmount: 2_000,
      awardProbabilityPct: 100, // even a guaranteed win
      applicationHours: 60,
      hourlyValue: 200,
      taxable: true,
      taxRatePct: 21,
    });
    expect(r.breakEvenProbabilityPct).toBeGreaterThan(100);
    expect(r.breakEvenProbabilityPct).toBe(759.49);
    // Even at a 100% win probability the effort loses money.
    expect(r.worthPursuing).toBe(false);
    expect(r.expectedNetValue).toBeLessThan(0);
  });
});

describe("computeStateGrantRoi — edge cases", () => {
  it("zero hourly value with no direct/compliance cost yields 0% ROI (no division blow-up)", () => {
    const r = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 0,
      taxable: false,
    });
    expect(r.totalApplicationCost).toBe(0);
    expect(r.roiPct).toBe(0); // guarded against Infinity
    expect(r.expectedNetValue).toBe(12_500); // 50,000 × 0.25 − 0
    expect(r.worthPursuing).toBe(true);
  });

  it("complianceYears = 0 contributes no compliance cost", () => {
    const r = computeStateGrantRoi({
      grantAmount: 50_000,
      awardProbabilityPct: 25,
      applicationHours: 40,
      hourlyValue: 100,
      complianceHoursPerYear: 20,
      complianceYears: 0,
      taxable: true,
      taxRatePct: 21,
    });
    expect(r.totalApplicationCost).toBe(4_000); // compliance × 0 years = 0
  });
});

describe("computeStateGrantRoi — validation", () => {
  it("throws RangeError on a non-positive grant amount", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 0,
        awardProbabilityPct: 25,
        applicationHours: 40,
        hourlyValue: 100,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when award probability is outside 0–100", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 150,
        applicationHours: 40,
        hourlyValue: 100,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: -1,
        applicationHours: 40,
        hourlyValue: 100,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on non-positive application hours", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 25,
        applicationHours: 0,
        hourlyValue: 100,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when taxRatePct is outside 0–50", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 25,
        applicationHours: 40,
        hourlyValue: 100,
        taxRatePct: 75,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when complianceYears is negative or non-integer", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 25,
        applicationHours: 40,
        hourlyValue: 100,
        complianceYears: -1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 25,
        applicationHours: 40,
        hourlyValue: 100,
        complianceYears: 2.5,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeStateGrantRoi({
        grantAmount: Number.NaN,
        awardProbabilityPct: 25,
        applicationHours: 40,
        hourlyValue: 100,
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeStateGrantRoi({
        grantAmount: 50_000,
        awardProbabilityPct: 25,
        applicationHours: Number.POSITIVE_INFINITY,
        hourlyValue: 100,
      }),
    ).toThrow(TypeError);
  });
});
