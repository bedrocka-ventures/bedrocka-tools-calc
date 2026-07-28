import { describe, expect, it } from "vitest";

import {
  SE_TAX_BASIS,
  SS_WAGE_BASE_2025,
  computeLlcVsScorp,
  type LlcVsScorpInputs,
} from "./llc-vs-scorp";
import { computeSelfEmploymentTax } from "./self-employment-tax";

/**
 * Hand-verified reference scenario A — the page default preset:
 *
 *   netBusinessIncome    = 150,000
 *   reasonableSalary     =  60,000
 *   annualComplianceCost =   2,000
 *   stateFranchiseTax    =       0
 *   SS wage base         = 176,100   SS rate 12.4%   Medicare 2.9%
 *
 *   LLC SE tax (92.35% basis):
 *     seBase   = 150,000 × 0.9235 = 138,525.00   (< wage base, fully SS-taxed)
 *     SS       = 138,525 × 0.124  =  17,177.10
 *     Medicare = 138,525 × 0.029  =   4,017.225 → 4,017.23 (in the sum)
 *     llcSeTax =                     21,194.325 → 21,194.32
 *
 *   S-corp FICA on the $60,000 salary (FULL salary, no 92.35% basis):
 *     SS       =  60,000 × 0.124  =   7,440.00
 *     Medicare =  60,000 × 0.029  =   1,740.00
 *     scorpFicaOnSalary           =   9,180.00
 *
 *   scorpTotalOverhead = 9,180 + 2,000 + 0 = 11,180.00
 *   netAnnualSavings   = 21,194.32 − 11,180.00 = 10,014.32  (positive → S-corp cheaper)
 *   distributionAmount = 150,000 − 60,000 = 90,000
 */
const PRESET_A: LlcVsScorpInputs = {
  netBusinessIncome: 150_000,
  reasonableSalary: 60_000,
  annualComplianceCost: 2_000,
  stateFranchiseTax: 0,
};

describe("computeLlcVsScorp — reference scenario A ($150k net / $60k salary)", () => {
  const r = computeLlcVsScorp(PRESET_A);

  it("computes LLC SE tax on the 92.35% basis (SS capped, Medicare uncapped)", () => {
    expect(r.llcSeTax).toBe(21_194.32);
  });

  it("computes S-corp FICA on the FULL salary (no 92.35% basis)", () => {
    expect(r.scorpFicaOnSalary).toBe(9_180);
  });

  it("rolls FICA + compliance + franchise into total overhead", () => {
    expect(r.scorpTotalOverhead).toBe(11_180);
  });

  it("nets the annual savings as LLC SE tax minus S-corp overhead", () => {
    expect(r.netAnnualSavings).toBe(10_014.32);
  });

  it("computes the SE-tax-free distribution amount", () => {
    expect(r.distributionAmount).toBe(90_000);
  });

  it("frames a positive saving descriptively, never prescriptively", () => {
    expect(r.netAnnualSavings).toBeGreaterThan(0);
    expect(r.recommendation).toMatch(/would cost about \$10,014\/yr less/);
    expect(r.recommendation).toMatch(/not tax advice/i);
    // Non-prescriptive: must NOT tell the reader what to do.
    expect(r.recommendation).not.toMatch(/you should/i);
    expect(r.recommendation).not.toMatch(/\bshould elect\b/i);
  });

  it("breakEvenSalaryNote explains the SE-tax-free distribution portion", () => {
    expect(r.breakEvenSalaryNote).toMatch(/Distribution =/);
    expect(r.breakEvenSalaryNote).toMatch(/\$90,000/);
    expect(r.breakEvenSalaryNote).toMatch(/§3121/);
  });
});

/**
 * Hand-verified reference scenario B — salary ABOVE the wage base.
 *
 *   netBusinessIncome = 200,000   reasonableSalary = 190,000   compliance 2,000
 *
 *   LLC SE tax:
 *     seBase   = 200,000 × 0.9235 = 184,700  (> wage base → SS capped at 176,100)
 *     SS       = 176,100 × 0.124  =  21,836.40
 *     Medicare = 184,700 × 0.029  =   5,356.30
 *     llcSeTax =                     27,192.70
 *
 *   S-corp FICA ($190,000 salary, > wage base → SS capped):
 *     SS       = 176,100 × 0.124  =  21,836.40
 *     Medicare = 190,000 × 0.029  =   5,510.00
 *     scorpFicaOnSalary           =  27,346.40
 *
 *   scorpTotalOverhead = 27,346.40 + 2,000 = 29,346.40
 *   netAnnualSavings   = 27,192.70 − 29,346.40 = −2,153.70  (negative → overhead exceeds savings)
 */
describe("computeLlcVsScorp — scenario B (salary above the SS wage base)", () => {
  const r = computeLlcVsScorp({
    netBusinessIncome: 200_000,
    reasonableSalary: 190_000,
    annualComplianceCost: 2_000,
  });

  it("caps the SS portion at the wage base on both sides", () => {
    expect(r.llcSeTax).toBe(27_192.7);
    expect(r.scorpFicaOnSalary).toBe(27_346.4);
  });

  it("produces negative savings when a near-full salary erases the distribution benefit", () => {
    expect(r.scorpTotalOverhead).toBe(29_346.4);
    expect(r.netAnnualSavings).toBe(-2_153.7);
  });

  it("frames negative savings as overhead exceeding savings, never prescriptively", () => {
    expect(r.recommendation).toMatch(/overhead exceeds the SE-tax savings by about \$2,154\/yr/);
    expect(r.recommendation).not.toMatch(/you should/i);
  });
});

/**
 * Hand-verified reference scenario C — low income where overhead dominates.
 *
 *   netBusinessIncome = 45,000   reasonableSalary = 40,000   compliance 2,000
 *
 *   LLC SE tax:
 *     seBase   = 45,000 × 0.9235 = 41,557.50
 *     SS       = 41,557.50 × 0.124 = 5,153.13
 *     Medicare = 41,557.50 × 0.029 = 1,205.1675
 *     llcSeTax =                     6,358.2975 → 6,358.30
 *
 *   S-corp FICA ($40,000 salary):
 *     SS       = 40,000 × 0.124 = 4,960
 *     Medicare = 40,000 × 0.029 = 1,160
 *     scorpFicaOnSalary         = 6,120
 *
 *   scorpTotalOverhead = 6,120 + 2,000 = 8,120
 *   netAnnualSavings   = 6,358.30 − 8,120 = −1,761.70
 */
describe("computeLlcVsScorp — scenario C (low income, negative savings)", () => {
  const r = computeLlcVsScorp({
    netBusinessIncome: 45_000,
    reasonableSalary: 40_000,
    annualComplianceCost: 2_000,
  });

  it("shows the compliance overhead swallowing the SE-tax savings", () => {
    expect(r.llcSeTax).toBe(6_358.3);
    expect(r.scorpFicaOnSalary).toBe(6_120);
    expect(r.netAnnualSavings).toBe(-1_761.7);
  });

  it("recommendation sign matches the negative savings", () => {
    expect(r.netAnnualSavings).toBeLessThan(0);
    expect(r.recommendation).toMatch(/overhead exceeds the SE-tax savings/);
  });
});

describe("computeLlcVsScorp — overhead inputs flow through", () => {
  it("adds state franchise tax (e.g. CA $800) into total overhead", () => {
    const base = computeLlcVsScorp({ ...PRESET_A, stateFranchiseTax: 0 });
    const ca = computeLlcVsScorp({ ...PRESET_A, stateFranchiseTax: 800 });
    expect(ca.scorpTotalOverhead).toBeCloseTo(base.scorpTotalOverhead + 800, 2);
    expect(ca.netAnnualSavings).toBeCloseTo(base.netAnnualSavings - 800, 2);
  });

  it("defaults annualComplianceCost to $2,000 when omitted", () => {
    const explicit = computeLlcVsScorp({ netBusinessIncome: 150_000, reasonableSalary: 60_000, annualComplianceCost: 2_000 });
    const defaulted = computeLlcVsScorp({ netBusinessIncome: 150_000, reasonableSalary: 60_000 });
    expect(defaulted.scorpTotalOverhead).toBe(explicit.scorpTotalOverhead);
  });

  it("honors user-overridable FICA constants", () => {
    // Halving the SS rate should roughly halve the SS portion on both sides.
    const r = computeLlcVsScorp({
      netBusinessIncome: 150_000,
      reasonableSalary: 60_000,
      socialSecurityRatePct: 6.2,
      medicareRatePct: 2.9,
    });
    // S-corp SS at 6.2% on 60k = 3,720; Medicare 2.9% on 60k = 1,740 → 5,460
    expect(r.scorpFicaOnSalary).toBe(5_460);
  });

  it("respects a user-overridden wage base (lower cap → lower SS portion)", () => {
    const lower = computeLlcVsScorp({
      netBusinessIncome: 150_000,
      reasonableSalary: 60_000,
      socialSecurityWageBase: 50_000,
    });
    // S-corp salary 60k now caps SS at 50k: 50,000 × 0.124 = 6,200; Medicare 60k × 0.029 = 1,740 → 7,940
    expect(lower.scorpFicaOnSalary).toBe(7_940);
  });
});

describe("computeLlcVsScorp — break-even / distribution edges", () => {
  it("salary equal to income leaves a zero distribution (no SE-tax-free portion)", () => {
    const r = computeLlcVsScorp({ netBusinessIncome: 120_000, reasonableSalary: 120_000 });
    expect(r.distributionAmount).toBe(0);
    // With the whole income as salary, S-corp FICA ≈ LLC SE tax base, and the
    // overhead guarantees the S-corp scenario costs more (negative savings).
    expect(r.netAnnualSavings).toBeLessThan(0);
  });

  it("a zero salary maximizes the distribution (estimator does not block it; reasonableness is the user's job)", () => {
    const r = computeLlcVsScorp({ netBusinessIncome: 150_000, reasonableSalary: 0 });
    expect(r.scorpFicaOnSalary).toBe(0);
    expect(r.distributionAmount).toBe(150_000);
  });
});

describe("computeLlcVsScorp — validation", () => {
  it("throws RangeError when the salary exceeds net business income", () => {
    expect(() => computeLlcVsScorp({ netBusinessIncome: 100_000, reasonableSalary: 120_000 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on non-positive net business income", () => {
    expect(() => computeLlcVsScorp({ netBusinessIncome: 0, reasonableSalary: 0 })).toThrow(RangeError);
    expect(() => computeLlcVsScorp({ netBusinessIncome: -50_000, reasonableSalary: 0 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on negative salary or overhead", () => {
    expect(() => computeLlcVsScorp({ netBusinessIncome: 100_000, reasonableSalary: -1 })).toThrow(
      RangeError,
    );
    expect(() =>
      computeLlcVsScorp({ netBusinessIncome: 100_000, reasonableSalary: 50_000, annualComplianceCost: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeLlcVsScorp({ netBusinessIncome: 100_000, reasonableSalary: 50_000, stateFranchiseTax: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on non-finite inputs (TypeError) and non-positive wage base (RangeError)", () => {
    expect(() => computeLlcVsScorp({ netBusinessIncome: Number.NaN, reasonableSalary: 0 })).toThrow(
      TypeError,
    );
    expect(() =>
      computeLlcVsScorp({ netBusinessIncome: 100_000, reasonableSalary: 50_000, socialSecurityWageBase: 0 }),
    ).toThrow(RangeError);
  });
});

describe("exported constants", () => {
  it("year-stamps the 2025 SS wage base and the SE-tax basis", () => {
    expect(SS_WAGE_BASE_2025).toBe(176_100);
    expect(SE_TAX_BASIS).toBe(0.9235);
  });
});

/**
 * Cross-check: the LLC SE-tax figure this calculator produces must match the
 * dedicated self-employment-tax engine for the equivalent scenario — a single
 * filer with the same net SE income, no W-2 wages, and income below the 0.9%
 * Additional Medicare surtax threshold (so no surtax distinguishes the two).
 *
 * computeSelfEmploymentTax uses the 2026 constants internally, but the 2026 SS
 * wage base equals the 2025 figure ($176,100), so at the default rates the two
 * engines agree to the penny for $150,000 of net SE income (single, no W-2).
 */
describe("computeLlcVsScorp — LLC SE tax cross-checks the self-employment-tax engine", () => {
  it("matches computeSelfEmploymentTax for $150k single, no W-2, below surtax threshold", () => {
    const { llcSeTax } = computeLlcVsScorp(PRESET_A);
    const se = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 150_000,
      wagesSubjectToSS: 0,
      filingStatus: "single",
    });
    expect(se.additionalMedicareTax).toBe(0); // confirms we're below the surtax threshold
    expect(llcSeTax).toBe(se.seTaxTotal);
    expect(llcSeTax).toBe(21_194.32);
  });
});
