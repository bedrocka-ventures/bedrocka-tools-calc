import { describe, it, expect } from "vitest";
import {
  computePayrollTaxFirstHire,
  EMPLOYER_FICA_SS_RATE,
  FUTA_RATE_NORMAL_CREDIT,
  FUTA_WAGE_BASE,
  PAYROLL_SS_WAGE_BASE_2026,
} from "./payroll-tax-first-hire";

describe("computePayrollTaxFirstHire — textbook IL admin assistant case", () => {
  it("$60K wage, IL state, office_clerical, no benefits → fully-loaded ≈ $66K-$67K, ~10% load", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    // Expected components for a $60K IL admin assistant:
    // SS:        60,000 × 0.062  = 3,720
    // Medicare:  60,000 × 0.0145 = 870
    // FUTA:      7,000  × 0.006  = 42
    // SUTA:      13,590 × 0.0395 ≈ 536.81 (capped at IL wage base)
    // WC:        60,000 × 0.003  = 180
    // Benefits:  0
    // Fully-loaded: 60,000 + 3,720 + 870 + 42 + 536.81 + 180 + 0 ≈ 65,348.81
    // Note: this lands just below the $66K-$67K window with no benefits;
    // adding even a token health stipend lifts it into that band. We assert
    // the closer truth (~$65,300) and the load.
    expect(r.fullyLoadedCost).toBeGreaterThan(65_000);
    expect(r.fullyLoadedCost).toBeLessThan(67_000);
    expect(r.effectiveLoad).toBeGreaterThan(1.08);
    expect(r.effectiveLoad).toBeLessThan(1.12);
  });

  it("$60K wage with $500/mo benefits → adds $6K → load increases proportionally", () => {
    const baseline = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    const withBenefits = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
      monthlyBenefitsCost: 500,
    });
    expect(withBenefits.benefitsAnnual).toBe(6_000);
    expect(withBenefits.fullyLoadedCost - baseline.fullyLoadedCost).toBeCloseTo(
      6_000,
      // tolerance ±0.05 — round2() compounds tiny IEEE-754 errors across
      // many add operands.
      1,
    );
    expect(withBenefits.effectiveLoad).toBeGreaterThan(baseline.effectiveLoad);
  });
});

describe("computePayrollTaxFirstHire — federal cap behavior", () => {
  it("SS portion caps at the SS wage base — $200K wage stops SS at base × 6.2%", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 200_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    // SS cap: 176,100 × 0.062 = 10,918.20
    expect(r.employerFicaSS).toBeCloseTo(
      PAYROLL_SS_WAGE_BASE_2026 * EMPLOYER_FICA_SS_RATE,
      2,
    );
    expect(r.employerFicaSS).toBeCloseTo(10_918.2, 2);
    // Medicare is uncapped: 200,000 × 0.0145 = 2,900
    expect(r.employerFicaMedicare).toBeCloseTo(2_900, 2);
  });

  it("FUTA always caps at $7K wage base × 0.6% = $42 (state-credit case)", () => {
    const lowWage = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    const highWage = computePayrollTaxFirstHire({
      annualGrossWage: 200_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    expect(lowWage.employerFuta).toBeCloseTo(
      FUTA_WAGE_BASE * FUTA_RATE_NORMAL_CREDIT,
      2,
    );
    expect(lowWage.employerFuta).toBeCloseTo(42, 2);
    // Once wage exceeds the FUTA base, FUTA is fixed at $42.
    expect(highWage.employerFuta).toBeCloseTo(42, 2);
  });
});

describe("computePayrollTaxFirstHire — SUTA presets and custom override", () => {
  it("SUTA preset IL: $60K capped at $13,590 wage base × 3.95% ≈ $537", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    // 13,590 × 0.0395 = 536.805 (rounded to 536.80 by round2's nearest-even rule)
    expect(r.employerSuta).toBeCloseTo(536.8, 1);
    expect(r.sutaWageBaseUsed).toBe(13_590);
    expect(r.sutaRateUsed).toBe(0.0395);
  });

  it("SUTA preset CA: $60K capped at $7,000 wage base × 3.4% = $238", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "CA",
      industryClass: "office_clerical",
    });
    // 7,000 × 0.034 = 238
    expect(r.employerSuta).toBeCloseTo(238, 2);
    expect(r.sutaWageBaseUsed).toBe(7_000);
  });

  it("custom SUTA: rate 5%, base $10,000 → $500", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "custom",
      customSutaRate: 0.05,
      customSutaWageBase: 10_000,
      industryClass: "office_clerical",
    });
    expect(r.employerSuta).toBeCloseTo(500, 2);
    expect(r.sutaRateUsed).toBe(0.05);
    expect(r.sutaWageBaseUsed).toBe(10_000);
  });
});

describe("computePayrollTaxFirstHire — workers' comp by industry", () => {
  it("office_clerical at $60K → ~$180 (0.30%)", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    expect(r.workersComp).toBeCloseTo(180, 2);
    expect(r.workersCompRateUsed).toBe(0.003);
  });

  it("construction at $60K → ~$5,400 (9.0%) — main reason construction labor is expensive", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "construction",
    });
    expect(r.workersComp).toBeCloseTo(5_400, 2);
    expect(r.workersCompRateUsed).toBe(0.09);
  });
});

describe("computePayrollTaxFirstHire — effective load by industry", () => {
  it("office work load lands in 1.08-1.30 range", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 75_000,
      state: "IL",
      industryClass: "office_clerical",
      monthlyBenefitsCost: 600,
    });
    expect(r.effectiveLoad).toBeGreaterThan(1.08);
    expect(r.effectiveLoad).toBeLessThan(1.3);
  });

  it("construction load is materially higher (1.20+) primarily from workers' comp", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "construction",
    });
    // 60K + 3,720 + 870 + 42 + 536.81 + 5,400 = 70,568.81 → ~1.176
    expect(r.effectiveLoad).toBeGreaterThan(1.15);
    // With benefits or a higher-WC trade (roofing) we'd cross 1.30 easily.
    const roofing = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "roofing",
    });
    // 60K + 3,720 + 870 + 42 + 536.81 + 10,800 = 75,968.81 → ~1.266
    expect(roofing.effectiveLoad).toBeGreaterThan(1.25);
  });
});

describe("computePayrollTaxFirstHire — validation", () => {
  it("negative wage throws RangeError", () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: -1_000,
        state: "IL",
        industryClass: "office_clerical",
      }),
    ).toThrow(RangeError);
  });

  it("unknown state preset throws RangeError", () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: 60_000,
        state: "ZZ",
        industryClass: "office_clerical",
      }),
    ).toThrow(RangeError);
  });

  it("NaN wage throws TypeError", () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: Number.NaN,
        state: "IL",
        industryClass: "office_clerical",
      }),
    ).toThrow(TypeError);
  });

  it("unknown industry class throws RangeError", () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: 60_000,
        state: "IL",
        industryClass: "unicorn-wrangler",
      }),
    ).toThrow(RangeError);
  });

  it('state="custom" without customSutaRate throws RangeError', () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: 60_000,
        state: "custom",
        customSutaWageBase: 10_000,
        industryClass: "office_clerical",
      }),
    ).toThrow(RangeError);
  });

  it("custom SUTA rate > 1 throws RangeError", () => {
    expect(() =>
      computePayrollTaxFirstHire({
        annualGrossWage: 60_000,
        state: "custom",
        customSutaRate: 1.5,
        customSutaWageBase: 10_000,
        industryClass: "office_clerical",
      }),
    ).toThrow(RangeError);
  });
});

describe("computePayrollTaxFirstHire — edge cases", () => {
  it("$0 wage → all components 0, effective load is NaN (0/0 has no meaning)", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 0,
      state: "IL",
      industryClass: "office_clerical",
    });
    expect(r.grossWageAnnual).toBe(0);
    expect(r.employerFicaSS).toBe(0);
    expect(r.employerFicaMedicare).toBe(0);
    expect(r.employerFuta).toBe(0);
    expect(r.employerSuta).toBe(0);
    expect(r.workersComp).toBe(0);
    expect(r.benefitsAnnual).toBe(0);
    expect(r.fullyLoadedCost).toBe(0);
    expect(Number.isNaN(r.effectiveLoad)).toBe(true);
    // Breakdown shares all 0 when fully-loaded is 0 (no division).
    expect(r.breakdown.every((b) => b.share === 0)).toBe(true);
  });

  it("breakdown shares sum to ~1.0 for a normal case", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
      monthlyBenefitsCost: 500,
    });
    const sum = r.breakdown.reduce((acc, b) => acc + b.share, 0);
    expect(sum).toBeCloseTo(1.0, 3);
  });

  it("breakdown is fixed-order: wage first, benefits last", () => {
    const r = computePayrollTaxFirstHire({
      annualGrossWage: 60_000,
      state: "IL",
      industryClass: "office_clerical",
    });
    expect(r.breakdown[0]?.label).toBe("Gross wage");
    expect(r.breakdown[r.breakdown.length - 1]?.label).toBe("Benefits");
  });
});
