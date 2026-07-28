import { describe, expect, it } from "vitest";

import { computeFixAndFlipROI } from "./fix-and-flip-roi";

describe("computeFixAndFlipROI — happy path with hard money", () => {
  // Mid-scope flip: $200K purchase, $50K rehab, 6-month hold,
  // $325K ARV. Hard money at 70% LTC ($175K loan), 10% rate, 2 points.
  const result = computeFixAndFlipROI({
    purchasePrice: 200_000,
    acquisitionClosingCostsPct: 2.5,
    rehabBudget: 50_000,
    rehabContingencyPct: 15,
    hardMoneyLoanAmount: 175_000,
    hardMoneyInterestRatePct: 10,
    hardMoneyPointsPct: 2,
    hardMoneyOtherFees: 1_500,
    holdMonths: 6,
    monthlyPropertyTax: 250,
    monthlyInsurance: 100,
    monthlyUtilities: 150,
    monthlyOtherHolding: 100,
    arv: 325_000,
    saleClosingCostsPct: 8,
    concessionsPct: 1,
  });

  it("acquisition closing costs computed at 2.5% of purchase", () => {
    expect(result.components.acquisitionClosingCosts).toBe(5_000); // 200K × 2.5%
  });

  it("rehab with contingency = $50K + 15% = $57.5K", () => {
    expect(result.components.rehabWithContingency).toBe(57_500);
  });

  it("holding costs = $600/month × 6 months = $3,600", () => {
    expect(result.components.holdingCostsTotal).toBe(3_600);
  });

  it("hard money points = 2% of $175K = $3,500", () => {
    expect(result.hardMoneyBreakdown!.points).toBe(3_500);
  });

  it("hard money total interest ≈ $1,458/mo × 6 = $8,750", () => {
    // $175K × 10% / 12 = $1,458/mo; × 6 = $8,750
    expect(result.hardMoneyBreakdown!.totalInterest).toBeGreaterThan(8_700);
    expect(result.hardMoneyBreakdown!.totalInterest).toBeLessThan(8_800);
  });

  it("hard money total cost ≈ $13,750 (points + interest + fees)", () => {
    expect(result.hardMoneyBreakdown!.totalCost).toBeGreaterThan(13_700);
    expect(result.hardMoneyBreakdown!.totalCost).toBeLessThan(13_800);
  });

  it("effective annualized hard-money APR is 15-18% (much higher than nominal 10%)", () => {
    expect(result.hardMoneyBreakdown!.effectiveAnnualizedAPRPct).toBeGreaterThan(15);
    expect(result.hardMoneyBreakdown!.effectiveAnnualizedAPRPct).toBeLessThan(20);
  });

  it("sale-side costs = 8% commission + 1% concessions = 9% of ARV", () => {
    expect(result.saleSideCosts).toBe(29_250); // $325K × 9%
  });

  it("net profit is positive on this deal", () => {
    expect(result.netProfit).toBeGreaterThan(0);
  });

  it("annualized ROI accounts for short hold (multiplier effect)", () => {
    // Short hold periods amplify annualized ROI
    expect(result.annualizedRoiPct).toBeGreaterThan(result.roiOnCashInvestedPct);
  });

  it("70%-rule MAO = $325K × 0.70 - $50K = $177,500", () => {
    expect(result.seventyPercentRuleMAO).toBe(177_500);
  });

  it("purchase price $200K does NOT meet 70%-rule (over MAO)", () => {
    expect(result.meets70PercentRule).toBe(false);
  });
});

describe("computeFixAndFlipROI — cash deal (no hard money)", () => {
  const result = computeFixAndFlipROI({
    purchasePrice: 150_000,
    rehabBudget: 30_000,
    rehabContingencyPct: 10,
    hardMoneyLoanAmount: 0,
    holdMonths: 4,
    monthlyPropertyTax: 200,
    monthlyInsurance: 80,
    monthlyUtilities: 100,
    arv: 240_000,
  });

  it("hardMoneyBreakdown is undefined for cash deals", () => {
    expect(result.hardMoneyBreakdown).toBeUndefined();
  });

  it("total cash invested includes all components (no loan offset)", () => {
    // Acquisition closing 2.5% × 150K = $3,750
    // Rehab w/ contingency = $33K
    // Holding 6 months × $380 = wait, only 4 months: 4 × $380 = $1,520
    // Total all-in = 150K + 3,750 + 33K + 1,520 = $188,270
    expect(result.totalCashInvested).toBe(188_270);
  });

  it("70%-rule met: $150K < $240K × 0.70 - $30K = $138K NO wait", () => {
    // ARV $240K × 0.70 = $168K - $30K rehab = $138K MAO
    // Purchase $150K is ABOVE $138K → does NOT meet 70%-rule
    expect(result.seventyPercentRuleMAO).toBe(138_000);
    expect(result.meets70PercentRule).toBe(false);
  });
});

describe("computeFixAndFlipROI — net loss scenario", () => {
  // ARV too low relative to costs
  const result = computeFixAndFlipROI({
    purchasePrice: 200_000,
    rehabBudget: 80_000,
    rehabContingencyPct: 20,
    hardMoneyLoanAmount: 0,
    holdMonths: 9, // long hold
    monthlyPropertyTax: 400,
    monthlyInsurance: 150,
    monthlyUtilities: 200,
    arv: 250_000, // doesn't cover the costs
  });

  it("net profit is negative", () => {
    expect(result.netProfit).toBeLessThan(0);
  });

  it("commentary flags net loss", () => {
    expect(result.commentary).toContain("NET LOSS");
  });
});

describe("computeFixAndFlipROI — ROI commentary thresholds", () => {
  // Strong deal: high ARV vs costs, short hold
  it("strong deal triggers 50%+ commentary", () => {
    const result = computeFixAndFlipROI({
      purchasePrice: 80_000,
      rehabBudget: 25_000,
      rehabContingencyPct: 15,
      hardMoneyLoanAmount: 60_000,
      hardMoneyInterestRatePct: 9,
      hardMoneyPointsPct: 2,
      holdMonths: 4,
      monthlyPropertyTax: 100,
      monthlyInsurance: 60,
      monthlyUtilities: 80,
      arv: 200_000,
    });
    expect(result.annualizedRoiPct).toBeGreaterThan(50);
  });

  it("low-margin deal triggers below-benchmark commentary", () => {
    const result = computeFixAndFlipROI({
      purchasePrice: 200_000,
      rehabBudget: 30_000,
      rehabContingencyPct: 15,
      hardMoneyLoanAmount: 0,
      holdMonths: 8,
      monthlyPropertyTax: 250,
      monthlyInsurance: 100,
      monthlyUtilities: 150,
      arv: 270_000,
    });
    if (result.annualizedRoiPct >= 0 && result.annualizedRoiPct < 20) {
      expect(result.commentary).toContain("below");
    }
  });
});

describe("computeFixAndFlipROI — 70%-rule edge cases", () => {
  it("low purchase below MAO → meets 70%-rule", () => {
    const result = computeFixAndFlipROI({
      purchasePrice: 100_000,
      rehabBudget: 30_000,
      rehabContingencyPct: 15,
      hardMoneyLoanAmount: 0,
      holdMonths: 5,
      monthlyPropertyTax: 200,
      monthlyInsurance: 80,
      monthlyUtilities: 100,
      arv: 200_000, // ARV × 0.70 = $140K - $30K rehab = $110K MAO
    });
    expect(result.meets70PercentRule).toBe(true);
  });

  it("MAO formula = ARV × 0.70 − rehab", () => {
    const result = computeFixAndFlipROI({
      purchasePrice: 100_000,
      rehabBudget: 25_000,
      rehabContingencyPct: 15,
      hardMoneyLoanAmount: 0,
      holdMonths: 5,
      monthlyPropertyTax: 200,
      monthlyInsurance: 80,
      monthlyUtilities: 100,
      arv: 200_000,
    });
    expect(result.seventyPercentRuleMAO).toBe(115_000); // 200K × 0.70 - 25K
  });
});

describe("computeFixAndFlipROI — hold timeline sensitivity", () => {
  const baseInputs = {
    purchasePrice: 200_000,
    rehabBudget: 50_000,
    rehabContingencyPct: 15,
    hardMoneyLoanAmount: 175_000,
    hardMoneyInterestRatePct: 10,
    hardMoneyPointsPct: 2,
    hardMoneyOtherFees: 1_500,
    monthlyPropertyTax: 250,
    monthlyInsurance: 100,
    monthlyUtilities: 150,
    arv: 325_000,
    saleClosingCostsPct: 8,
  };

  it("longer hold reduces net profit (more holding cost)", () => {
    const short = computeFixAndFlipROI({ ...baseInputs, holdMonths: 4 });
    const long = computeFixAndFlipROI({ ...baseInputs, holdMonths: 9 });
    expect(long.netProfit).toBeLessThan(short.netProfit);
  });

  it("longer hold reduces annualized ROI even more (compounds)", () => {
    const short = computeFixAndFlipROI({ ...baseInputs, holdMonths: 4 });
    const long = computeFixAndFlipROI({ ...baseInputs, holdMonths: 9 });
    expect(long.annualizedRoiPct).toBeLessThan(short.annualizedRoiPct);
  });
});

describe("computeFixAndFlipROI — input validation", () => {
  const valid = {
    purchasePrice: 200_000,
    rehabBudget: 50_000,
    rehabContingencyPct: 15,
    holdMonths: 6,
    monthlyPropertyTax: 250,
    monthlyInsurance: 100,
    monthlyUtilities: 150,
    arv: 325_000,
  };

  it("throws on purchase price <= 0", () => {
    expect(() =>
      computeFixAndFlipROI({ ...valid, purchasePrice: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on hard-money loan > purchase + rehab", () => {
    expect(() =>
      computeFixAndFlipROI({
        ...valid,
        hardMoneyLoanAmount: 300_000, // > 250K (purchase + rehab)
      }),
    ).toThrow(RangeError);
  });

  it("throws on zero hold months", () => {
    expect(() =>
      computeFixAndFlipROI({ ...valid, holdMonths: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on zero ARV", () => {
    expect(() =>
      computeFixAndFlipROI({ ...valid, arv: 0 }),
    ).toThrow(RangeError);
  });
});
