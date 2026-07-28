import { describe, expect, it } from "vitest";

import {
  computeBandOfInvestment,
  computeCapRate,
  computeDirectCapValuation,
  computeFullCapRateAnalysis,
  computeNOI,
} from "./cap-rate";

const baseExpenses = {
  propertyTax: 8_000,
  insurance: 2_400,
  propertyManagement: 6_000,
  repairsAndMaintenance: 4_000,
  utilities: 0,
  hoa: 0,
  marketingAndLeasing: 1_200,
  accountingAndLegal: 800,
  other: 0,
};

describe("computeNOI — happy path", () => {
  it("computes NOI = effective gross income − total expenses", () => {
    // Gross $60K, 7% vacancy = $4,200 loss → EGI $55,800
    // Expenses sum = $8K + $2.4K + $6K + $4K + 0 + 0 + $1.2K + $0.8K + 0 = $22,400
    // NOI = $55,800 − $22,400 = $33,400
    const r = computeNOI({
      grossPotentialRent: 60_000,
      vacancyAndCreditLossPct: 7,
      expenses: baseExpenses,
    });
    expect(r.grossPotentialRent).toBe(60_000);
    expect(r.vacancyLoss).toBe(4_200);
    expect(r.effectiveGrossIncome).toBe(55_800);
    expect(r.totalExpenses).toBe(22_400);
    expect(r.noi).toBe(33_400);
  });

  it("includes other income when provided", () => {
    const r = computeNOI({
      grossPotentialRent: 60_000,
      vacancyAndCreditLossPct: 7,
      otherIncome: 2_400, // laundry + parking
      expenses: baseExpenses,
    });
    expect(r.effectiveGrossIncome).toBe(58_200);
    expect(r.noi).toBe(35_800);
  });

  it("expense ratio is expenses / EGI", () => {
    const r = computeNOI({
      grossPotentialRent: 60_000,
      vacancyAndCreditLossPct: 7,
      expenses: baseExpenses,
    });
    // 22,400 / 55,800 = 0.4014 → 40.14%
    expect(r.expenseRatio).toBeCloseTo(0.4014, 3);
  });

  it("zero-vacancy case", () => {
    const r = computeNOI({
      grossPotentialRent: 60_000,
      vacancyAndCreditLossPct: 0,
      expenses: baseExpenses,
    });
    expect(r.vacancyLoss).toBe(0);
    expect(r.effectiveGrossIncome).toBe(60_000);
  });
});

describe("computeNOI — input validation", () => {
  it("throws on negative gross rent", () => {
    expect(() =>
      computeNOI({
        grossPotentialRent: -1,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      }),
    ).toThrow(RangeError);
  });

  it("throws on vacancy >= 100%", () => {
    expect(() =>
      computeNOI({
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 100,
        expenses: baseExpenses,
      }),
    ).toThrow(RangeError);
  });

  it("throws on negative individual expense", () => {
    expect(() =>
      computeNOI({
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: { ...baseExpenses, propertyTax: -1 },
      }),
    ).toThrow(RangeError);
  });
});

describe("computeCapRate", () => {
  it("cap rate = NOI / property value × 100", () => {
    expect(computeCapRate({ noi: 50_000, propertyValue: 1_000_000 })).toBe(5);
    expect(computeCapRate({ noi: 65_000, propertyValue: 1_000_000 })).toBe(6.5);
  });

  it("rounds to 4 decimal places", () => {
    expect(computeCapRate({ noi: 33_400, propertyValue: 500_000 })).toBeCloseTo(
      6.68,
      2,
    );
  });

  it("throws on zero or negative property value", () => {
    expect(() =>
      computeCapRate({ noi: 50_000, propertyValue: 0 }),
    ).toThrow(RangeError);
  });
});

describe("computeDirectCapValuation", () => {
  it("property value = NOI / cap rate", () => {
    // $50K NOI at 5% cap = $1M valuation
    expect(
      computeDirectCapValuation({ noi: 50_000, targetCapRatePct: 5 }),
    ).toBe(1_000_000);
  });

  it("higher cap rate → lower valuation", () => {
    const v5 = computeDirectCapValuation({ noi: 50_000, targetCapRatePct: 5 });
    const v8 = computeDirectCapValuation({ noi: 50_000, targetCapRatePct: 8 });
    expect(v8).toBeLessThan(v5);
  });

  it("throws on zero cap rate", () => {
    expect(() =>
      computeDirectCapValuation({ noi: 50_000, targetCapRatePct: 0 }),
    ).toThrow(RangeError);
  });
});

describe("computeBandOfInvestment", () => {
  it("70% LTV at 7% / 25y + 9% equity ≈ 8.6% cap (article example)", () => {
    // Article worked example: 70% LTV at 7%, 25-year amortization
    // Mortgage constant ≈ 8.5%; equity yield 9%
    // (0.70 × 0.085) + (0.30 × 0.09) = 5.95% + 2.7% = 8.65%
    const r = computeBandOfInvestment({
      ltvPct: 70,
      annualInterestRatePct: 7,
      amortizationYears: 25,
      targetEquityYieldPct: 9,
    });
    expect(r.derivedCapRatePct).toBeGreaterThan(8.5);
    expect(r.derivedCapRatePct).toBeLessThan(8.8);
    expect(r.mortgageConstant).toBeGreaterThan(0.08);
    expect(r.mortgageConstant).toBeLessThan(0.09);
  });

  it("higher LTV pushes cap rate toward debt cost", () => {
    const low = computeBandOfInvestment({
      ltvPct: 50,
      annualInterestRatePct: 7,
      amortizationYears: 25,
      targetEquityYieldPct: 9,
    });
    const high = computeBandOfInvestment({
      ltvPct: 80,
      annualInterestRatePct: 7,
      amortizationYears: 25,
      targetEquityYieldPct: 9,
    });
    // Mortgage constant (~8.5%) < equity yield (9%), so higher LTV
    // pulls cap rate DOWN toward the lower debt cost
    expect(high.derivedCapRatePct).toBeLessThan(low.derivedCapRatePct);
  });

  it("falling interest rates compress cap rates (compression mechanic)", () => {
    const high = computeBandOfInvestment({
      ltvPct: 70,
      annualInterestRatePct: 8,
      amortizationYears: 25,
      targetEquityYieldPct: 9,
    });
    const low = computeBandOfInvestment({
      ltvPct: 70,
      annualInterestRatePct: 5,
      amortizationYears: 25,
      targetEquityYieldPct: 9,
    });
    expect(low.derivedCapRatePct).toBeLessThan(high.derivedCapRatePct);
  });

  it("zero-interest case uses 1 / years for mortgage constant", () => {
    const r = computeBandOfInvestment({
      ltvPct: 50,
      annualInterestRatePct: 0,
      amortizationYears: 20,
      targetEquityYieldPct: 8,
    });
    // Zero-interest 20-year loan: $1 / 20 = $0.05 annual debt service per $1 loan
    expect(r.mortgageConstant).toBeCloseTo(0.05, 3);
  });

  it("throws on LTV >= 100%", () => {
    expect(() =>
      computeBandOfInvestment({
        ltvPct: 100,
        annualInterestRatePct: 7,
        amortizationYears: 25,
        targetEquityYieldPct: 9,
      }),
    ).toThrow(RangeError);
  });
});

describe("computeFullCapRateAnalysis — integration", () => {
  it("computes NOI + cap rate + commentary in one call", () => {
    const r = computeFullCapRateAnalysis({
      noi: {
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      },
      propertyValue: 500_000,
    });
    expect(r.noiBreakdown.noi).toBe(33_400);
    expect(r.capRatePct).toBeCloseTo(6.68, 2);
    expect(r.commentary).toContain("Cap rate of");
  });

  it("includes direct-cap valuation when target cap rate provided", () => {
    const r = computeFullCapRateAnalysis({
      noi: {
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      },
      propertyValue: 500_000,
      targetCapRatePct: 7,
    });
    // NOI 33,400 / 7% = 477,143
    expect(r.directCapValuation).toBeGreaterThan(475_000);
    expect(r.directCapValuation).toBeLessThan(480_000);
  });

  it("includes band-of-investment when inputs provided", () => {
    const r = computeFullCapRateAnalysis({
      noi: {
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      },
      propertyValue: 500_000,
      bandOfInvestment: {
        ltvPct: 70,
        annualInterestRatePct: 7,
        amortizationYears: 25,
        targetEquityYieldPct: 9,
      },
    });
    expect(r.bandOfInvestment).toBeDefined();
    expect(r.capRateSpreadVsBOI).toBeDefined();
  });

  it("commentary flags above-BOI cap as distress / risk premium", () => {
    // Cap rate 10% vs BOI ~8.6% → spread ~1.4% (just under threshold)
    // Use 11% cap to clearly trigger
    const r = computeFullCapRateAnalysis({
      noi: {
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      },
      propertyValue: 304_545, // produces ~11% cap rate
      bandOfInvestment: {
        ltvPct: 70,
        annualInterestRatePct: 7,
        amortizationYears: 25,
        targetEquityYieldPct: 9,
      },
    });
    expect(r.capRateSpreadVsBOI).toBeGreaterThan(1.5);
    expect(r.commentary).toContain("distress");
  });

  it("commentary flags below-BOI cap as priced for growth", () => {
    // Cap rate 6% vs BOI ~8.6% → spread ~-2.6%
    const r = computeFullCapRateAnalysis({
      noi: {
        grossPotentialRent: 60_000,
        vacancyAndCreditLossPct: 7,
        expenses: baseExpenses,
      },
      propertyValue: 556_667, // produces ~6% cap rate
      bandOfInvestment: {
        ltvPct: 70,
        annualInterestRatePct: 7,
        amortizationYears: 25,
        targetEquityYieldPct: 9,
      },
    });
    expect(r.capRateSpreadVsBOI).toBeLessThan(-1.5);
    expect(r.commentary).toContain("rent growth");
  });
});
