import { describe, expect, it } from "vitest";

import {
  computeAnnualDebtService,
  computeRentalCashFlow,
} from "./rental-cash-flow";

const baseInputs = {
  grossPotentialRent: 60_000,
  vacancyAndCreditLossPct: 7,
  propertyTax: 8_000,
  insurance: 2_400,
  propertyManagement: 6_000,
  repairsAndMaintenance: 4_000,
  utilities: 0,
  hoa: 0,
  marketingAndLeasing: 1_200,
  accountingAndLegal: 800,
  capExReservePct: 5,
  purchasePrice: 500_000,
  loanAmount: 375_000, // 75% LTV
  annualInterestRatePct: 7,
  amortizationYears: 30,
};

describe("computeAnnualDebtService", () => {
  it("zero loan → zero debt service", () => {
    expect(computeAnnualDebtService(0, 7, 30)).toBe(0);
  });

  it("$375K @ 7% / 30y ≈ $29,949 annual P&I", () => {
    const ds = computeAnnualDebtService(375_000, 7, 30);
    // Monthly P&I ≈ $2,495.39 → annual ≈ $29,944.65
    expect(ds).toBeGreaterThan(29_900);
    expect(ds).toBeLessThan(30_000);
  });

  it("zero-interest case = principal / years", () => {
    expect(computeAnnualDebtService(120_000, 0, 30)).toBe(4_000);
  });
});

describe("computeRentalCashFlow — happy path", () => {
  const result = computeRentalCashFlow(baseInputs);

  it("NOI ≈ $33,400 (gross $60K - $4,200 vacancy - $22,400 expenses)", () => {
    // EGI = $55,800; expenses sum = $22,400; NOI = $33,400
    expect(result.noi).toBe(33_400);
  });

  it("annual debt service ≈ $29,945", () => {
    expect(result.annualDebtService).toBeGreaterThan(29_900);
    expect(result.annualDebtService).toBeLessThan(30_000);
  });

  it("CapEx reserve = 5% of EGI = $2,790", () => {
    expect(result.capExReserveAnnual).toBe(2_790);
  });

  it("annual cash flow = NOI - debt service - capex", () => {
    // 33,400 - ~29,945 - 2,790 ≈ $665
    expect(result.annualCashFlow).toBeGreaterThan(500);
    expect(result.annualCashFlow).toBeLessThan(1_000);
  });

  it("DSCR = NOI / debt service", () => {
    // 33,400 / 29,945 ≈ 1.115
    expect(result.dscr).toBeGreaterThan(1.10);
    expect(result.dscr).toBeLessThan(1.13);
  });

  it("DSCR after CapEx is lower than DSCR (more conservative)", () => {
    expect(result.dscrAfterCapEx).toBeLessThan(result.dscr);
  });

  it("cash-on-cash = annual cash flow / total cash invested", () => {
    // Total cash = $125K down + $12.5K closing + $0 rehab = $137,500
    // Cash-on-cash = $665 / $137,500 ≈ 0.48%
    expect(result.totalCashInvested).toBe(137_500);
    expect(result.cashOnCashPct).toBeGreaterThan(0);
    expect(result.cashOnCashPct).toBeLessThan(1);
  });

  it("cap rate = NOI / purchase price = $33,400 / $500K = 6.68%", () => {
    expect(result.capRatePct).toBeCloseTo(6.68, 2);
  });
});

describe("computeRentalCashFlow — DSCR thresholds", () => {
  it("Fannie Mae §B6 1.20× threshold detection", () => {
    // Bump rent to make DSCR > 1.20
    const r = computeRentalCashFlow({
      ...baseInputs,
      grossPotentialRent: 72_000, // higher rent = higher NOI
    });
    expect(r.dscr).toBeGreaterThan(1.20);
  });

  it("DSCR can be < 1.0 (under-water) with bad fundamentals", () => {
    const r = computeRentalCashFlow({
      ...baseInputs,
      grossPotentialRent: 36_000, // way too low
    });
    expect(r.dscr).toBeLessThan(1.0);
  });

  it("zero loan → infinite DSCR", () => {
    const r = computeRentalCashFlow({
      ...baseInputs,
      loanAmount: 0,
    });
    expect(r.dscr).toBe(Infinity);
  });
});

describe("computeRentalCashFlow — break-even occupancy", () => {
  it("break-even occupancy is reasonable for the deal", () => {
    const r = computeRentalCashFlow(baseInputs);
    // Break-even = occupancy where cash flow = 0
    // For a deal at 6.68% cap with 75% LTV at 7%, this is high (90s%)
    expect(r.breakEvenOccupancyPct).toBeGreaterThan(85);
    expect(r.breakEvenOccupancyPct).toBeLessThan(100);
  });

  it("strong-cash-flow deal has low break-even occupancy", () => {
    const r = computeRentalCashFlow({
      ...baseInputs,
      grossPotentialRent: 96_000,
      loanAmount: 250_000,
    });
    expect(r.breakEvenOccupancyPct).toBeLessThan(70);
  });
});

describe("computeRentalCashFlow — 5-year projection + IRR", () => {
  const result = computeRentalCashFlow({
    ...baseInputs,
    holdYears: 5,
    rentGrowthPct: 3,
    appreciationPct: 3,
    expenseInflationPct: 3,
    exitCapRatePct: 6.5,
    saleClosingCostsPct: 7,
  });

  it("projection has 5 years", () => {
    expect(result.projection).toHaveLength(5);
  });

  it("rent grows year-over-year", () => {
    const yr1 = result.projection![0]!;
    const yr5 = result.projection![4]!;
    expect(yr5.effectiveGrossIncome).toBeGreaterThan(yr1.effectiveGrossIncome);
  });

  it("loan balance decreases over time (amortization)", () => {
    const yr1 = result.projection![0]!;
    const yr5 = result.projection![4]!;
    expect(yr5.loanBalance).toBeLessThan(yr1.loanBalance);
  });

  it("equity grows from appreciation + paydown", () => {
    const yr1 = result.projection![0]!;
    const yr5 = result.projection![4]!;
    expect(yr5.equity).toBeGreaterThan(yr1.equity);
  });

  it("IRR is positive and reasonable", () => {
    expect(result.fiveYearIRRPct).toBeGreaterThan(0);
    expect(result.fiveYearIRRPct).toBeLessThan(50); // sanity bound
  });

  it("exit profit is positive on a defensible deal", () => {
    expect(result.exitTotalProfit).toBeGreaterThan(0);
  });
});

describe("computeRentalCashFlow — rent growth sensitivity", () => {
  it("higher rent growth → higher 5-year IRR", () => {
    const lowGrowth = computeRentalCashFlow({
      ...baseInputs,
      holdYears: 5,
      rentGrowthPct: 1,
    });
    const highGrowth = computeRentalCashFlow({
      ...baseInputs,
      holdYears: 5,
      rentGrowthPct: 5,
    });
    expect(highGrowth.fiveYearIRRPct!).toBeGreaterThan(lowGrowth.fiveYearIRRPct!);
  });
});

describe("computeRentalCashFlow — exit cap sensitivity", () => {
  it("higher exit cap → lower exit value → lower IRR (cap-rate decompression)", () => {
    const lowExit = computeRentalCashFlow({
      ...baseInputs,
      holdYears: 5,
      exitCapRatePct: 5,
    });
    const highExit = computeRentalCashFlow({
      ...baseInputs,
      holdYears: 5,
      exitCapRatePct: 8,
    });
    expect(highExit.fiveYearIRRPct!).toBeLessThan(lowExit.fiveYearIRRPct!);
  });
});

describe("computeRentalCashFlow — input validation", () => {
  it("throws on loan > purchase price", () => {
    expect(() =>
      computeRentalCashFlow({
        ...baseInputs,
        loanAmount: 600_000,
        purchasePrice: 500_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws on vacancy >= 100%", () => {
    expect(() =>
      computeRentalCashFlow({ ...baseInputs, vacancyAndCreditLossPct: 100 }),
    ).toThrow(RangeError);
  });

  it("throws on non-integer hold years", () => {
    expect(() =>
      computeRentalCashFlow({ ...baseInputs, holdYears: 5.5 }),
    ).toThrow(RangeError);
  });

  it("throws on zero amortization years", () => {
    expect(() =>
      computeRentalCashFlow({ ...baseInputs, amortizationYears: 0 }),
    ).toThrow(RangeError);
  });
});
