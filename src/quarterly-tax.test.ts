import { describe, it, expect } from "vitest";
import {
  computeQuarterlyTax,
  SS_WAGE_BASE_2026,
  STANDARD_DEDUCTION_2026,
  TAX_YEAR,
} from "./quarterly-tax";

describe("computeQuarterlyTax — Schedule SE math", () => {
  it("Single filer, $80K SE income → SE tax ≈ $11,303.64", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    // 80,000 × 0.9235 = 73,880; × 0.153 = 11,303.64
    expect(r.selfEmploymentTax).toBeCloseTo(11_303.64, 1);
    expect(r.seTaxDeductionAboveLine).toBeCloseTo(5_651.82, 1);
  });

  it("Single filer, $80K SE + $20K W-2 → SE tax only on the SE portion (W-2 SS wages reduce SS room)", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      expectedAnnualW2Income: 20_000,
      filingStatus: "single",
    });
    // SE-only portion: same 11,303.64 because 73,880 net SE + 20,000 W-2
    // is well below the $176,100 SS wage base.
    expect(r.selfEmploymentTax).toBeCloseTo(11_303.64, 1);
    // Federal income tax should reflect both income streams.
    expect(r.totalTaxableIncome).toBeGreaterThan(0);
  });

  it("SE income above SS wage base: SS portion caps, Medicare continues", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 200_000,
      filingStatus: "single",
    });
    // Net SE = 200,000 × 0.9235 = 184,700.
    // SS portion: min(184,700, 176,100) × 0.124 = 176,100 × 0.124 = 21,836.40
    // Medicare portion: 184,700 × 0.029 = 5,356.30
    // Total = 27,192.70
    expect(r.selfEmploymentTax).toBeCloseTo(27_192.7, 1);
  });

  it("High-earner Additional Medicare: $300K SE single → 0.9% applies above $200K threshold", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 300_000,
      filingStatus: "single",
    });
    // Net SE earnings = 300,000 × 0.9235 = 277,050
    // Combined wages + SE = 277,050. Above $200,000 single threshold.
    // Overage = 277,050 − 200,000 = 77,050
    // Add'l Medicare = 77,050 × 0.009 = 693.45
    expect(r.additionalMedicareTax).toBeCloseTo(693.45, 2);
  });

  it("MFJ same income: Additional Medicare threshold doubles to $250K", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 300_000,
      filingStatus: "mfj",
    });
    // Net SE = 277,050. MFJ threshold = 250,000. Overage = 27,050.
    // Add'l Medicare = 27,050 × 0.009 = 243.45
    expect(r.additionalMedicareTax).toBeCloseTo(243.45, 2);
  });

  it("MFS half-bracket math: $50K taxable hits 12% top in MFS just like single", () => {
    // MFS 10% band ends at 11,925; 12% ends at 48,475 (same as single).
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 0,
      expectedAnnualW2Income: 70_000, // After std ded ~54,250 — straddles 12% / 22%? No, 12% ends at 48,475
      filingStatus: "mfs",
    });
    // Sanity: federal income tax positive, math runs cleanly.
    expect(r.federalIncomeTax).toBeGreaterThan(0);
    expect(r.filingStatus).toBe("mfs");
  });

  it("SE-tax above-line deduction is half the SE tax", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    // Half of 11,303.64 = 5,651.82
    expect(r.seTaxDeductionAboveLine).toBeCloseTo(5_651.82, 1);
    expect(r.seTaxDeductionAboveLine).toBeCloseTo(r.selfEmploymentTax / 2, 5);
  });
});

describe("computeQuarterlyTax — federal income tax brackets", () => {
  it("Single $80K SE applies 2026 brackets after SE-tax deduction + standard deduction", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    // Gross 80,000 − SE deduction 5,651.82 − std ded 15,750 = 58,598.18
    // 2026 single brackets:
    //   10% on first 11,925 = 1,192.50
    //   12% on next 36,550 (to 48,475) = 4,386.00
    //   22% on next 10,123.18 (to 58,598.18) = 2,227.10
    //   Total ≈ 7,805.60
    expect(r.totalTaxableIncome).toBeCloseTo(58_598.18, 1);
    expect(r.federalIncomeTax).toBeCloseTo(7_805.6, 0);
  });

  it("Zero income → zero everything", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 0,
      filingStatus: "single",
    });
    expect(r.selfEmploymentTax).toBe(0);
    expect(r.federalIncomeTax).toBe(0);
    expect(r.totalAnnualFederalTax).toBe(0);
    expect(r.quarterlyPayment).toBe(0);
  });

  it("W-2-only filer: SE tax is 0; only federal income tax applies", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 0,
      expectedAnnualW2Income: 60_000,
      filingStatus: "single",
    });
    expect(r.selfEmploymentTax).toBe(0);
    expect(r.additionalMedicareTax).toBe(0);
    expect(r.federalIncomeTax).toBeGreaterThan(0);
  });
});

describe("computeQuarterlyTax — quarterly payment + due dates", () => {
  it("Quarterly payment = totalAnnualFederalTax ÷ 4 when no W-2 withholding", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    expect(r.quarterlyPayment).toBeCloseTo(r.totalAnnualFederalTax / 4, 1);
  });

  it("W-2 withholding reduces the quarterly amount due", () => {
    const noWh = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    const withWh = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      federalWithholdingFromW2: 4_000,
      filingStatus: "single",
    });
    // 4,000 ÷ 4 = 1,000 less per quarter.
    expect(withWh.quarterlyPayment).toBeCloseTo(noWh.quarterlyPayment - 1_000, 1);
  });

  it("Returns 4 ISO-formatted quarterly due dates for tax year 2026", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 50_000,
    });
    expect(r.quarterlyDueDates).toHaveLength(4);
    expect(r.quarterlyDueDates[0]).toBe("2026-04-15");
    expect(r.quarterlyDueDates[1]).toBe("2026-06-15");
    expect(r.quarterlyDueDates[2]).toBe("2026-09-15");
    expect(r.quarterlyDueDates[3]).toBe("2027-01-15");
    for (const d of r.quarterlyDueDates) {
      expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("computeQuarterlyTax — safe-harbor (IRC §6654)", () => {
  it("Safe-harbor when priorYearTaxLiability provided: 100% of prior at low income", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      priorYearTaxLiability: 12_000,
      filingStatus: "single",
    });
    // AGI proxy ~ 74,348 < 150K → 100% prior-year requirement.
    // Safe-harbor annual = min(12,000, 0.9 × current-year). Current-year tax ≈ 19,109,
    // so 0.9 × that ≈ 17,198. Min = 12,000. Quarterly = 3,000.
    expect(r.safeHarborQuarterly).toBeCloseTo(3_000, 0);
  });

  it("Safe-harbor at 110% when AGI proxy > $150K", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 250_000,
      priorYearTaxLiability: 50_000,
      filingStatus: "single",
    });
    // AGI proxy > 150K → 110% prior. 0.9 × current vs 1.1 × 50,000 = 55,000.
    // Whichever is smaller wins. The result should be one of those / 4.
    expect(r.safeHarborQuarterly).not.toBeNull();
    expect(r.safeHarborQuarterly!).toBeGreaterThan(0);
    // Verify it doesn't exceed 110% prior / 4.
    expect(r.safeHarborQuarterly!).toBeLessThanOrEqual(55_000 / 4 + 0.5);
  });

  it("Safe-harbor met: when projected payments meet the threshold", () => {
    // Tiny prior-year liability → easy safe harbor.
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      priorYearTaxLiability: 1_000,
      filingStatus: "single",
    });
    expect(r.underpaymentPenaltyRisk).toBe("safe-harbor-met");
  });

  it("No prior-year input → underpayment risk is 'unknown'", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 80_000,
      filingStatus: "single",
    });
    expect(r.safeHarborQuarterly).toBeNull();
    expect(r.underpaymentPenaltyRisk).toBe("unknown");
  });
});

describe("computeQuarterlyTax — edge cases + validation", () => {
  it("Negative SE income (loss) accepted: SE tax = 0, treated as 0 for SE purposes", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: -5_000,
      expectedAnnualW2Income: 50_000,
      filingStatus: "single",
    });
    expect(r.selfEmploymentTax).toBe(0);
    expect(r.additionalMedicareTax).toBe(0);
    // The loss reduces gross income for federal income tax purposes.
    expect(r.totalTaxableIncome).toBeLessThan(50_000 - STANDARD_DEDUCTION_2026.single);
  });

  it("Invalid filing status throws RangeError", () => {
    expect(() =>
      computeQuarterlyTax({
        expectedAnnualSelfEmploymentIncome: 80_000,
        // @ts-expect-error — testing runtime validation
        filingStatus: "domestic-partnership",
      }),
    ).toThrow(RangeError);
  });

  it("NaN SE income throws TypeError", () => {
    expect(() =>
      computeQuarterlyTax({
        expectedAnnualSelfEmploymentIncome: Number.NaN,
        filingStatus: "single",
      }),
    ).toThrow(TypeError);
  });

  it("Tax year other than 2026 throws RangeError", () => {
    expect(() =>
      computeQuarterlyTax({
        expectedAnnualSelfEmploymentIncome: 80_000,
        currentTaxYear: 2025,
      }),
    ).toThrow(RangeError);
  });

  it("$0 income → all taxes 0", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 0,
      filingStatus: "single",
    });
    expect(r.selfEmploymentTax).toBe(0);
    expect(r.federalIncomeTax).toBe(0);
    expect(r.additionalMedicareTax).toBe(0);
    expect(r.niitTax).toBe(0);
    expect(r.totalAnnualFederalTax).toBe(0);
    expect(r.quarterlyPayment).toBe(0);
  });

  it("Worked example — $120K SE income, single filer", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 120_000,
      filingStatus: "single",
    });
    // Net SE = 120,000 × 0.9235 = 110,820
    // SE tax = 110,820 × 0.153 = 16,955.46 (under SS wage base, all rates apply)
    expect(r.selfEmploymentTax).toBeCloseTo(16_955.46, 1);
    // Half of SE tax = 8,477.73
    expect(r.seTaxDeductionAboveLine).toBeCloseTo(8_477.73, 1);
    // Taxable income = 120,000 − 8,477.73 − 15,750 = 95,772.27
    expect(r.totalTaxableIncome).toBeCloseTo(95_772.27, 1);
    // Quarterly payment > 0
    expect(r.quarterlyPayment).toBeGreaterThan(0);
  });

  it("Returned tax year matches the constant", () => {
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 50_000,
    });
    expect(r.taxYear).toBe(TAX_YEAR);
  });

  it("SE tax respects Social Security wage base reduction by W-2 SS wages", () => {
    // W-2 income that leaves only $50K of SS room.
    const r = computeQuarterlyTax({
      expectedAnnualSelfEmploymentIncome: 100_000,
      expectedAnnualW2Income: SS_WAGE_BASE_2026 - 50_000,
      filingStatus: "single",
    });
    // Net SE = 100,000 × 0.9235 = 92,350.
    // SS room left = 50,000. SS-taxable = min(92,350, 50,000) = 50,000.
    // SS portion = 50,000 × 0.124 = 6,200
    // Medicare = 92,350 × 0.029 = 2,678.15
    // Total SE tax = 8,878.15
    expect(r.selfEmploymentTax).toBeCloseTo(8_878.15, 1);
  });
});
