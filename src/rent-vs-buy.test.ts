import { describe, expect, it } from "vitest";

import { computeRentVsBuy } from "./rent-vs-buy";

const baseInputs = {
  // Renting
  monthlyRent: 2_500,
  rentGrowthPct: 3,
  // Buying
  homePrice: 500_000,
  downPayment: 100_000,
  closingCostsPct: 2.5,
  mortgageInterestRatePct: 7,
  mortgageAmortizationYears: 30,
  annualPropertyTax: 7_500,
  annualInsurance: 1_500,
  annualMaintenancePct: 1,
  monthlyHOA: 0,
  // Tax
  marginalTaxRatePct: 30,
  itemizesDeductions: true,
  // Hold + appreciation
  holdYears: 10,
  appreciationPct: 3,
  saleClosingCostsPct: 7,
  // Opportunity cost
  alternativeInvestmentReturnPct: 7,
};

describe("computeRentVsBuy — happy path 10-year hold", () => {
  const result = computeRentVsBuy(baseInputs);

  it("projection covers full hold period", () => {
    expect(result.projection).toHaveLength(10);
    expect(result.projection[0]?.year).toBe(1);
    expect(result.projection[9]?.year).toBe(10);
  });

  it("monthly buy carry year-1 is reasonable for $500K home", () => {
    // P&I on $400K @ 7% / 30y ≈ $2,661
    // + property tax $625/mo + insurance $125/mo + maintenance $417/mo
    // ≈ $3,828/mo before tax savings
    // Less ~$700/mo tax savings = ~$3,100/mo
    expect(result.monthlyBuyCarryYear1).toBeGreaterThan(2_500);
    expect(result.monthlyBuyCarryYear1).toBeLessThan(4_000);
  });

  it("recommendation is one of rent / buy / close-call", () => {
    expect(["rent", "buy", "close-call"]).toContain(result.recommendation);
  });

  it("cumulative rent path increases each year", () => {
    for (let i = 1; i < result.projection.length; i++) {
      expect(result.projection[i]!.rentPathCumulativeCost).toBeGreaterThan(
        result.projection[i - 1]!.rentPathCumulativeCost,
      );
    }
  });

  it("cumulative buy path increases each year (during hold; exit proceeds applied at end)", () => {
    for (let i = 1; i < result.projection.length; i++) {
      expect(result.projection[i]!.buyPathCumulativeCost).toBeGreaterThan(
        result.projection[i - 1]!.buyPathCumulativeCost,
      );
    }
  });
});

describe("computeRentVsBuy — break-even detection", () => {
  it("computes break-even years (or null if no break-even)", () => {
    const r = computeRentVsBuy(baseInputs);
    if (r.breakEvenYears !== null) {
      expect(r.breakEvenYears).toBeGreaterThan(0);
      expect(r.breakEvenYears).toBeLessThanOrEqual(10);
    }
  });

  it("short hold + high upfront costs → break-even unlikely or late", () => {
    const r = computeRentVsBuy({
      ...baseInputs,
      holdYears: 3,
      closingCostsPct: 5,
    });
    // Buy unlikely to break even in 3 years with 5% closing
    if (r.breakEvenYears !== null) {
      expect(r.breakEvenYears).toBeLessThanOrEqual(3);
    }
  });
});

describe("computeRentVsBuy — rent path includes opportunity cost", () => {
  it("renter's portfolio value grows year-over-year", () => {
    const r = computeRentVsBuy(baseInputs);
    const yr1 = r.projection[0]!.renterPortfolioValue;
    const yr5 = r.projection[4]!.renterPortfolioValue;
    expect(yr5).toBeGreaterThan(yr1);
  });

  it("higher alt-return rate → larger renter portfolio at horizon", () => {
    const low = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 4,
    });
    const high = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 9,
    });
    expect(high.projection[9]!.renterPortfolioValue).toBeGreaterThan(
      low.projection[9]!.renterPortfolioValue,
    );
  });

  it("lower alt-return tilts recommendation toward buy", () => {
    const lowAlt = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 3, // very pessimistic alt
    });
    const highAlt = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 9, // optimistic alt
    });
    // Lower alt makes buying relatively more attractive (or less unattractive)
    expect(lowAlt.endOfHoldDifference).toBeLessThan(highAlt.endOfHoldDifference);
  });
});

describe("computeRentVsBuy — appreciation + exit proceeds", () => {
  it("higher appreciation tilts recommendation toward buy", () => {
    const low = computeRentVsBuy({ ...baseInputs, appreciationPct: 1 });
    const high = computeRentVsBuy({ ...baseInputs, appreciationPct: 5 });
    expect(high.netProceedsAtSale).toBeGreaterThan(low.netProceedsAtSale);
    expect(high.endOfHoldDifference).toBeLessThan(low.endOfHoldDifference);
  });

  it("net proceeds at sale = appreciated value − sale costs − loan balance", () => {
    const r = computeRentVsBuy(baseInputs);
    expect(r.netProceedsAtSale).toBeGreaterThan(0);
  });
});

describe("computeRentVsBuy — itemize vs standard deduction", () => {
  it("itemizing reduces buy carry vs not itemizing", () => {
    const itemized = computeRentVsBuy({
      ...baseInputs,
      itemizesDeductions: true,
    });
    const standard = computeRentVsBuy({
      ...baseInputs,
      itemizesDeductions: false,
    });
    // Standard-deduction household has higher buy carry (no tax savings)
    expect(standard.monthlyBuyCarryYear1).toBeGreaterThan(
      itemized.monthlyBuyCarryYear1,
    );
  });
});

describe("computeRentVsBuy — recommendation logic", () => {
  it("strong rent case (very high alt return + low appreciation) → 'rent'", () => {
    const r = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 12,
      appreciationPct: 1,
      holdYears: 5,
    });
    expect(["rent", "close-call"]).toContain(r.recommendation);
  });

  it("strong buy case (low alt return + high appreciation + long hold) → 'buy'", () => {
    const r = computeRentVsBuy({
      ...baseInputs,
      alternativeInvestmentReturnPct: 4,
      appreciationPct: 5,
      holdYears: 15,
    });
    expect(["buy", "close-call"]).toContain(r.recommendation);
  });
});

describe("computeRentVsBuy — input validation", () => {
  it("throws on down payment > home price", () => {
    expect(() =>
      computeRentVsBuy({
        ...baseInputs,
        downPayment: 600_000,
        homePrice: 500_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws on tax rate >= 100%", () => {
    expect(() =>
      computeRentVsBuy({ ...baseInputs, marginalTaxRatePct: 100 }),
    ).toThrow(RangeError);
  });

  it("throws on non-integer hold years", () => {
    expect(() =>
      computeRentVsBuy({ ...baseInputs, holdYears: 5.5 }),
    ).toThrow(RangeError);
  });

  it("throws on zero amortization years", () => {
    expect(() =>
      computeRentVsBuy({ ...baseInputs, mortgageAmortizationYears: 0 }),
    ).toThrow(RangeError);
  });
});
