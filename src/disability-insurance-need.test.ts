import { describe, expect, it } from "vitest";

import { computeDisabilityNeed, type DisabilityNeedInputs } from "./disability-insurance-need";

/**
 * Worked baseline arithmetic (verified by hand):
 *   grossAnnualIncome      = 120,000  → monthly gross = 10,000
 *   targetReplacementPct   = 0.6      → target = 10,000 × 0.6 = 6,000.00/mo
 *
 *   monthlySSDI                 = 1,630
 *   employerLTDMonthlyBenefit   = 2,000, employerLTDTaxable = true
 *   individualDIMonthlyBenefit  = 0
 *   marginalTaxRate             = 0.22
 *
 *   coveredMonthlyPreTax   = 1,630 + 2,000 + 0 = 3,630.00
 *   employerLTDAfterTax    = 2,000 × (1 − 0.22) = 1,560.00
 *   coveredMonthlyAfterTax = 1,630 + 1,560 + 0 = 3,190.00
 *
 *   monthlyGap             = max(0, 6,000 − 3,190) = 2,810.00
 *   annualGap              = 2,810 × 12 = 33,720.00
 *   coverageRatio          = 3,190 / 6,000 = 0.531666… → 0.5317 (red, < 0.6)
 *
 *   currentAge = 40, retirementAge = 65 → yearsToRetirement = 25
 *   discountRatePct = 3 → r = 0.03, n = 25
 *   PV factor = (1 − 1.03^−25) / 0.03
 *             1.03^25 = 2.0937779…  → 1.03^−25 = 0.4776056…
 *             (1 − 0.4776056) / 0.03 = 0.5223944 / 0.03 = 17.413147…
 *   presentValueOfGap      = 33,720 × 17.413147 = 587,171.3… ≈ 587,171.32
 */
const BASELINE: DisabilityNeedInputs = {
  grossAnnualIncome: 120_000,
  targetReplacementPct: 0.6,
  monthlySSDI: 1_630,
  employerLTDMonthlyBenefit: 2_000,
  employerLTDTaxable: true,
  individualDIMonthlyBenefit: 0,
  marginalTaxRate: 0.22,
  currentAge: 40,
  retirementAge: 65,
  discountRatePct: 3,
};

describe("computeDisabilityNeed — worked baseline", () => {
  const r = computeDisabilityNeed(BASELINE);

  it("targetMonthlyBenefit = gross/12 × replacement %", () => {
    expect(r.targetMonthlyBenefit).toBe(6_000);
  });

  it("coveredMonthlyPreTax sums all sources at face value", () => {
    expect(r.coveredMonthlyPreTax).toBe(3_630);
  });

  it("coveredMonthlyAfterTax nets employer LTD by the marginal rate", () => {
    // 1630 + 2000×0.78 + 0 = 1630 + 1560 = 3190
    expect(r.coveredMonthlyAfterTax).toBe(3_190);
  });

  it("monthlyGap = target − after-tax covered", () => {
    expect(r.monthlyGap).toBe(2_810);
  });

  it("annualGap = monthlyGap × 12", () => {
    expect(r.annualGap).toBe(33_720);
  });

  it("coverageRatio rounded to 4 dp", () => {
    expect(r.coverageRatio).toBeCloseTo(0.5317, 4);
  });

  it("gapStatus is red when ratio < 0.6", () => {
    expect(r.gapStatus).toBe("red");
  });

  it("yearsToRetirement = retirementAge − currentAge", () => {
    expect(r.yearsToRetirement).toBe(25);
  });

  it("presentValueOfGap matches the hand-computed annuity PV", () => {
    expect(r.presentValueOfGap).toBeCloseTo(587_171.32, 0);
  });

  it("recommendation references the gap context", () => {
    expect(r.recommendation).toMatch(/gap/i);
    expect(r.recommendation.length).toBeGreaterThan(50);
  });
});

describe("computeDisabilityNeed — zero-coverage case", () => {
  // No SSDI, no LTD, no individual DI → gap is the full target.
  const r = computeDisabilityNeed({
    ...BASELINE,
    monthlySSDI: 0,
    employerLTDMonthlyBenefit: 0,
    individualDIMonthlyBenefit: 0,
  });

  it("gap equals the full target when nothing is covered", () => {
    expect(r.coveredMonthlyAfterTax).toBe(0);
    expect(r.monthlyGap).toBe(r.targetMonthlyBenefit);
    expect(r.monthlyGap).toBe(6_000);
  });

  it("coverageRatio is 0 and status is red", () => {
    expect(r.coverageRatio).toBe(0);
    expect(r.gapStatus).toBe("red");
  });
});

describe("computeDisabilityNeed — fully-covered case", () => {
  // Individual DI fully covers the target → zero gap, green.
  const r = computeDisabilityNeed({
    ...BASELINE,
    monthlySSDI: 0,
    employerLTDMonthlyBenefit: 0,
    individualDIMonthlyBenefit: 6_000, // exactly the 6,000 target
  });

  it("monthlyGap is 0 when covered ≥ target", () => {
    expect(r.monthlyGap).toBe(0);
    expect(r.annualGap).toBe(0);
  });

  it("coverageRatio ≥ 0.9 → green", () => {
    expect(r.coverageRatio).toBe(1);
    expect(r.gapStatus).toBe("green");
  });

  it("presentValueOfGap is 0 when the annual gap is 0", () => {
    expect(r.presentValueOfGap).toBe(0);
  });
});

describe("computeDisabilityNeed — employer-LTD taxability", () => {
  const taxable = computeDisabilityNeed({ ...BASELINE, employerLTDTaxable: true });
  const nonTaxable = computeDisabilityNeed({ ...BASELINE, employerLTDTaxable: false });

  it("taxable employer LTD reduces covered benefit vs non-taxable", () => {
    expect(taxable.coveredMonthlyAfterTax).toBeLessThan(nonTaxable.coveredMonthlyAfterTax);
    // taxable: 1630 + 1560 = 3190 ; non-taxable: 1630 + 2000 = 3630
    expect(taxable.coveredMonthlyAfterTax).toBe(3_190);
    expect(nonTaxable.coveredMonthlyAfterTax).toBe(3_630);
  });

  it("taxable employer LTD produces a LARGER gap", () => {
    expect(taxable.monthlyGap).toBeGreaterThan(nonTaxable.monthlyGap);
  });
});

describe("computeDisabilityNeed — present-value behavior", () => {
  // Force a non-trivial gap so PV is comparable across discount rates.
  const base: DisabilityNeedInputs = {
    ...BASELINE,
    monthlySSDI: 0,
    employerLTDMonthlyBenefit: 0,
    individualDIMonthlyBenefit: 0,
  }; // monthlyGap = 6,000 ; annualGap = 72,000 ; n = 25

  it("PV with r = 0 equals annualGap × yearsToRetirement", () => {
    const r0 = computeDisabilityNeed({ ...base, discountRatePct: 0 });
    // 72,000 × 25 = 1,800,000
    expect(r0.presentValueOfGap).toBe(1_800_000);
    expect(r0.presentValueOfGap).toBe(r0.annualGap * r0.yearsToRetirement);
  });

  it("PV with r > 0 is strictly less than the undiscounted total", () => {
    const r0 = computeDisabilityNeed({ ...base, discountRatePct: 0 });
    const r3 = computeDisabilityNeed({ ...base, discountRatePct: 3 });
    expect(r3.presentValueOfGap).toBeLessThan(r0.presentValueOfGap);
  });

  it("higher discount rate yields a smaller present value", () => {
    const r3 = computeDisabilityNeed({ ...base, discountRatePct: 3 });
    const r6 = computeDisabilityNeed({ ...base, discountRatePct: 6 });
    expect(r6.presentValueOfGap).toBeLessThan(r3.presentValueOfGap);
  });
});

describe("computeDisabilityNeed — status thresholds", () => {
  it("ratio in [0.6, 0.9) is yellow", () => {
    // target 6,000 ; cover 4,500 (individual DI, tax-free) → ratio 0.75
    const r = computeDisabilityNeed({
      ...BASELINE,
      monthlySSDI: 0,
      employerLTDMonthlyBenefit: 0,
      individualDIMonthlyBenefit: 4_500,
    });
    expect(r.coverageRatio).toBe(0.75);
    expect(r.gapStatus).toBe("yellow");
    expect(r.recommendation).toContain("replaces about 75% of your target benefit");
  });

  it("targetReplacementPct = 0 → nothing to replace, fully covered (green)", () => {
    // Guard /0: a zero target means there is no gap to fund.
    const r = computeDisabilityNeed({ ...BASELINE, targetReplacementPct: 0 });
    expect(r.targetMonthlyBenefit).toBe(0);
    expect(r.coverageRatio).toBe(1);
    expect(r.gapStatus).toBe("green");
    expect(r.monthlyGap).toBe(0);
    expect(r.presentValueOfGap).toBe(0);
  });
});

describe("computeDisabilityNeed — input validation", () => {
  it("throws RangeError on non-positive grossAnnualIncome", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, grossAnnualIncome: 0 })).toThrow(RangeError);
    expect(() => computeDisabilityNeed({ ...BASELINE, grossAnnualIncome: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when retirementAge <= currentAge", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, currentAge: 65, retirementAge: 65 })).toThrow(
      RangeError,
    );
    expect(() => computeDisabilityNeed({ ...BASELINE, currentAge: 66, retirementAge: 65 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on NaN input", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, monthlySSDI: NaN })).toThrow(TypeError);
  });

  it("throws RangeError on out-of-range targetReplacementPct", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, targetReplacementPct: 1.5 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on out-of-range marginalTaxRate", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, marginalTaxRate: -0.1 })).toThrow(RangeError);
  });

  it("throws RangeError on negative discountRatePct", () => {
    expect(() => computeDisabilityNeed({ ...BASELINE, discountRatePct: -1 })).toThrow(RangeError);
  });

  it("throws TypeError when employerLTDTaxable is not a boolean", () => {
    expect(() =>
      computeDisabilityNeed({
        ...BASELINE,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        employerLTDTaxable: "yes" as any,
      }),
    ).toThrow(TypeError);
  });
});
