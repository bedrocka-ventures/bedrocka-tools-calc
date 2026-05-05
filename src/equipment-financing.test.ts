import { describe, it, expect } from "vitest";

import { computeBusinessLoan } from "./business-loan";
import {
  BONUS_DEPRECIATION_2026,
  MACRS_5YR_HALF_YEAR,
  SECTION_179_LIMIT_2026,
  computeEquipmentFinancing,
} from "./equipment-financing";

describe("computeEquipmentFinancing — payment math", () => {
  it("$50K @ 7% / 60mo / no down / no residual → ~$990/mo, ~$59,400 total payments", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
    });
    expect(r.monthlyPayment).toBeCloseTo(990.06, 1);
    expect(r.totalPayments).toBeCloseTo(59_403.99, 0);
    expect(r.financedAmount).toBe(50_000);
    expect(r.residualValue).toBe(0);
  });

  it("10% down ($5K) on the $50K / 7% / 60mo deal lowers monthly + total interest", () => {
    const baseline = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
    });
    const withDown = computeEquipmentFinancing({
      equipmentCost: 50_000,
      downPayment: 5_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
    });
    expect(withDown.monthlyPayment).toBeLessThan(baseline.monthlyPayment);
    expect(withDown.totalInterest).toBeLessThan(baseline.totalInterest);
    expect(withDown.financedAmount).toBe(45_000);
  });

  it("operating lease: $50K / 8% / 36mo / 20% residual → lower monthly than equivalent loan, $10K residual", () => {
    const lease = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 8,
      termMonths: 36,
      residualValuePct: 0.2,
      // shut off depreciation noise — we're checking payment math only
      section179DeductionEnabled: false,
      taxBracket: 0,
    });
    const loan = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 8,
      termMonths: 36,
      residualValuePct: 0,
      section179DeductionEnabled: false,
      taxBracket: 0,
    });
    expect(lease.residualValue).toBe(10_000);
    expect(lease.monthlyPayment).toBeLessThan(loan.monthlyPayment);
    // Closed-form check on the lease payment.
    expect(lease.monthlyPayment).toBeCloseTo(1_320.05, 0);
  });

  it("matches the business-loan calculator exactly when residual = 0", () => {
    const equip = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
    });
    const loan = computeBusinessLoan({
      loanAmount: 50_000,
      interestRatePct: 7,
      termYears: 5,
    });
    expect(equip.monthlyPayment).toBe(loan.monthlyPayment);
  });
});

describe("computeEquipmentFinancing — Section 179 + bonus + MACRS", () => {
  it("§179 enabled: $50K / 21% bracket → $10,500 year-1 savings", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      taxBracket: 0.21,
      section179DeductionEnabled: true,
    });
    expect(r.taxSavings.section179Year1).toBe(10_500);
    // Whole basis was absorbed by §179 — no bonus, no remaining MACRS.
    expect(r.taxSavings.bonusDepreciationRemainingYears).toEqual([]);
    // MACRS basis is zero since §179 ate the whole basis.
    expect(
      r.taxSavings.straightLineDepreciationByYear.every((d) => d === 0),
    ).toBe(true);
  });

  it("equipment cost > §179 cap: $1.5M in 2026 → §179 caps at $1.16M, balance via 20% bonus then MACRS", () => {
    const cost = 1_500_000;
    const taxBracket = 0.21;
    const r = computeEquipmentFinancing({
      equipmentCost: cost,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      taxBracket,
      section179DeductionEnabled: true,
    });

    // §179 = $1.16M expensed; tax savings = $1.16M × 0.21
    expect(r.taxSavings.section179Year1).toBeCloseTo(
      SECTION_179_LIMIT_2026 * taxBracket,
      2,
    );

    // Balance after §179 = $340K. Bonus dep at 20% = $68K → savings $14,280.
    const balanceAfter179 = cost - SECTION_179_LIMIT_2026; // 340_000
    const bonusBasis = balanceAfter179 * BONUS_DEPRECIATION_2026; // 68_000
    expect(r.taxSavings.bonusDepreciationRemainingYears).toHaveLength(1);
    expect(r.taxSavings.bonusDepreciationRemainingYears[0]).toBeCloseTo(
      bonusBasis * taxBracket,
      1,
    );

    // MACRS basis = $272K; year-1 MACRS = 20% × $272K × 0.21 = $11,424.
    const macrsBasis = balanceAfter179 - bonusBasis; // 272_000
    expect(r.taxSavings.straightLineDepreciationByYear[0]).toBeCloseTo(
      macrsBasis * MACRS_5YR_HALF_YEAR[0]! * taxBracket,
      1,
    );
    // Sum of MACRS savings = macrsBasis × 1.0 × taxBracket (table sums to 100%).
    const macrsSum = r.taxSavings.straightLineDepreciationByYear.reduce(
      (a, b) => a + b,
      0,
    );
    expect(macrsSum).toBeCloseTo(macrsBasis * taxBracket, 0);
  });

  it("after-tax effective APR is lower than nominal APR when tax shield exists", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      taxBracket: 0.21,
      section179DeductionEnabled: true,
    });
    expect(r.effectiveAprAfterTax).toBeLessThan(r.effectiveAprBeforeTax);
  });

  it("after-tax APR equals nominal APR when tax bracket is 0", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      taxBracket: 0,
      section179DeductionEnabled: false,
    });
    expect(r.effectiveAprAfterTax).toBeCloseTo(r.effectiveAprBeforeTax, 2);
  });

  it("MACRS 5-year half-year percentages: 20%, 32%, 19.2%, 11.52%, 11.52%, 5.76% (IRS Pub 946 Table A-1)", () => {
    // Validate the published rates by running with §179 disabled at a clean
    // basis ($100K, 21% bracket), then dividing each yearly savings by basis
    // × bracket.
    const cost = 100_000;
    const taxBracket = 0.21;
    const r = computeEquipmentFinancing({
      equipmentCost: cost,
      interestRate: 0,
      termMonths: 12,
      residualValuePct: 0,
      taxBracket,
      section179DeductionEnabled: false,
    });
    const expected = [0.2, 0.32, 0.192, 0.1152, 0.1152, 0.0576];
    for (let i = 0; i < expected.length; i++) {
      const savings = r.taxSavings.straightLineDepreciationByYear[i]!;
      const pct = savings / (cost * taxBracket);
      expect(pct).toBeCloseTo(expected[i]!, 4);
    }
    // Sum = 100% (the half-year convention spreads year-1's half-year to year 6).
    const sumPct = expected.reduce((a, b) => a + b, 0);
    expect(sumPct).toBeCloseTo(1.0, 6);
  });

  it("totalLifetimeTaxSavings = §179 savings + bonus savings + sum of MACRS savings", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 1_500_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      taxBracket: 0.21,
      section179DeductionEnabled: true,
    });
    const expected =
      r.taxSavings.section179Year1 +
      r.taxSavings.bonusDepreciationRemainingYears.reduce((a, b) => a + b, 0) +
      r.taxSavings.straightLineDepreciationByYear.reduce((a, b) => a + b, 0);
    expect(r.taxSavings.totalLifetimeTaxSavings).toBeCloseTo(expected, 1);
  });
});

describe("computeEquipmentFinancing — sales tax + total cost", () => {
  it("$50K + 7% sales tax → $3,500 added to total cost", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 7,
      termMonths: 60,
      residualValuePct: 0,
      salesTaxRate: 0.07,
      section179DeductionEnabled: false,
      taxBracket: 0,
    });
    expect(r.salesTaxAmount).toBe(3_500);
    // total cost = 0 down + total payments + 0 residual + sales tax
    expect(r.totalCost).toBeCloseTo(r.totalPayments + 3_500, 1);
  });
});

describe("computeEquipmentFinancing — edge cases", () => {
  it("zero interest rate → straight-line payment ((cost − residual) / months)", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 60_000,
      interestRate: 0,
      termMonths: 60,
      residualValuePct: 0,
    });
    expect(r.monthlyPayment).toBe(1_000);
    expect(r.totalInterest).toBeCloseTo(0, 4);
  });

  it("100% residual: payment is interest-only (P × r per period)", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 6,
      termMonths: 36,
      residualValuePct: 1.0, // unusual: full balloon
      section179DeductionEnabled: false,
      taxBracket: 0,
    });
    // Interest-only: 50000 × (6/12/100) = $250/mo
    expect(r.monthlyPayment).toBeCloseTo(250, 1);
    expect(r.residualValue).toBe(50_000);
  });

  it("100% residual + zero rate → zero payment (interest-free balloon)", () => {
    const r = computeEquipmentFinancing({
      equipmentCost: 50_000,
      interestRate: 0,
      termMonths: 36,
      residualValuePct: 1.0,
      section179DeductionEnabled: false,
      taxBracket: 0,
    });
    expect(r.monthlyPayment).toBe(0);
  });
});

describe("computeEquipmentFinancing — validation", () => {
  it("negative equipment cost throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: -1,
        interestRate: 7,
        termMonths: 60,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });

  it("zero term throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 0,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });

  it("term > 240 months throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 241,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });

  it("non-integer term throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 60.5,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });

  it("NaN tax bracket throws TypeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 60,
        residualValuePct: 0,
        taxBracket: Number.NaN,
      }),
    ).toThrow(TypeError);
  });

  it("interest rate > 30 throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 31,
        termMonths: 60,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });

  it("residual value pct > 1 throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 60,
        residualValuePct: 1.5,
      }),
    ).toThrow(RangeError);
  });

  it("tax bracket > 0.50 throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        interestRate: 7,
        termMonths: 60,
        residualValuePct: 0,
        taxBracket: 0.6,
      }),
    ).toThrow(RangeError);
  });

  it("downPayment >= equipmentCost throws RangeError", () => {
    expect(() =>
      computeEquipmentFinancing({
        equipmentCost: 50_000,
        downPayment: 50_000,
        interestRate: 7,
        termMonths: 60,
        residualValuePct: 0,
      }),
    ).toThrow(RangeError);
  });
});
