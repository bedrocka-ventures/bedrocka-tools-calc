import { describe, it, expect } from "vitest";
import { computeAmortization } from "./amortization";

describe("computeAmortization — standard cases", () => {
  it("$150K at 8.5% for 7yr monthly: payment and total interest match formula", () => {
    const r = computeAmortization({
      principal: 150_000,
      annualRatePct: 8.5,
      termYears: 7,
      paymentsPerYear: 12,
    });

    // Direct formula: M = P * r(1+r)^n / ((1+r)^n - 1), r = 0.085/12, n = 84.
    // Reference: 2375.47 / total interest 49,539.72.
    expect(r.scheduledPayment).toBeCloseTo(2375.47, 1);
    expect(r.totalInterest).toBeCloseTo(49_539.72, 0);
    expect(r.payoffPeriods).toBe(84);
    expect(r.schedule).toHaveLength(84);
    expect(r.totalFees).toBe(0);
  });

  it("$250K at 9.5% for 10yr monthly (business-loan calculator default)", () => {
    const r = computeAmortization({
      principal: 250_000,
      annualRatePct: 9.5,
      termYears: 10,
      paymentsPerYear: 12,
    });
    // Reference: 3234.94 / total interest 138,192.67.
    expect(r.scheduledPayment).toBeCloseTo(3234.94, 1);
    expect(r.totalInterest).toBeCloseTo(138_192.67, 0);
    expect(r.payoffPeriods).toBe(120);
  });

  it("schedule final balance is zero", () => {
    const r = computeAmortization({
      principal: 150_000,
      annualRatePct: 8.5,
      termYears: 7,
      paymentsPerYear: 12,
    });
    const last = r.schedule[r.schedule.length - 1];
    expect(last).toBeDefined();
    expect(last?.balance).toBe(0);
  });

  it("interestByYear sums ~= totalInterest", () => {
    const r = computeAmortization({
      principal: 150_000,
      annualRatePct: 8.5,
      termYears: 7,
      paymentsPerYear: 12,
    });
    const sum = r.interestByYear.reduce((acc, y) => acc + y.interest, 0);
    expect(sum).toBeCloseTo(r.totalInterest, 0);
  });
});

describe("computeAmortization — edge cases", () => {
  it("zero-interest loan: straight-line payments, zero total interest", () => {
    const r = computeAmortization({
      principal: 12_000,
      annualRatePct: 0,
      termYears: 1,
      paymentsPerYear: 12,
    });
    expect(r.scheduledPayment).toBeCloseTo(1000, 2);
    expect(r.totalInterest).toBe(0);
    expect(r.payoffPeriods).toBe(12);
  });

  it("very short term (1 month): single payment = principal + minimal interest", () => {
    const r = computeAmortization({
      principal: 10_000,
      annualRatePct: 12,
      termYears: 1 / 12,
      paymentsPerYear: 12,
    });
    expect(r.payoffPeriods).toBe(1);
    // One month at 12% annual = 1% monthly interest ≈ $100 interest on $10K.
    expect(r.totalInterest).toBeCloseTo(100, 0);
    expect(r.scheduledPayment).toBeCloseTo(10_100, 0);
  });

  it("30-year mortgage doesn't overflow and returns reasonable values", () => {
    const r = computeAmortization({
      principal: 500_000,
      annualRatePct: 7,
      termYears: 30,
      paymentsPerYear: 12,
    });
    expect(r.scheduledPayment).toBeGreaterThan(3000);
    expect(r.scheduledPayment).toBeLessThan(4000);
    expect(Number.isFinite(r.scheduledPayment)).toBe(true);
    expect(r.payoffPeriods).toBe(360);
  });

  it("max loan $10M doesn't overflow", () => {
    const r = computeAmortization({
      principal: 10_000_000,
      annualRatePct: 8,
      termYears: 25,
      paymentsPerYear: 12,
    });
    expect(Number.isFinite(r.scheduledPayment)).toBe(true);
    expect(r.payoffPeriods).toBe(300);
  });
});

describe("computeAmortization — extra payments", () => {
  it("positive extra payment shortens term and reduces total interest", () => {
    const base = computeAmortization({
      principal: 150_000,
      annualRatePct: 8.5,
      termYears: 7,
      paymentsPerYear: 12,
    });
    const withExtra = computeAmortization({
      principal: 150_000,
      annualRatePct: 8.5,
      termYears: 7,
      paymentsPerYear: 12,
      extraPaymentPerPeriod: 200,
    });
    expect(withExtra.payoffPeriods).toBeLessThan(base.payoffPeriods);
    expect(withExtra.totalInterest).toBeLessThan(base.totalInterest);
  });

  it("extra payment larger than balance on final period is clamped", () => {
    const r = computeAmortization({
      principal: 1_000,
      annualRatePct: 0,
      termYears: 1,
      paymentsPerYear: 12,
      extraPaymentPerPeriod: 10_000,
    });
    // With a giant extra, should close out in 1 period.
    expect(r.payoffPeriods).toBe(1);
    const last = r.schedule[0];
    expect(last?.balance).toBe(0);
  });
});

describe("computeAmortization — origination fee", () => {
  it("percent-based origination fee computes correctly", () => {
    const r = computeAmortization({
      principal: 100_000,
      annualRatePct: 6,
      termYears: 5,
      paymentsPerYear: 12,
      originationFee: { type: "percent", amount: 2 },
    });
    expect(r.totalFees).toBeCloseTo(2000, 2);
  });

  it("flat origination fee computes correctly", () => {
    const r = computeAmortization({
      principal: 100_000,
      annualRatePct: 6,
      termYears: 5,
      paymentsPerYear: 12,
      originationFee: { type: "flat", amount: 495 },
    });
    expect(r.totalFees).toBe(495);
  });
});

describe("computeAmortization — input validation", () => {
  it("negative principal throws RangeError", () => {
    expect(() =>
      computeAmortization({
        principal: -1000,
        annualRatePct: 5,
        termYears: 5,
        paymentsPerYear: 12,
      }),
    ).toThrow(RangeError);
  });

  it("zero principal throws RangeError", () => {
    expect(() =>
      computeAmortization({
        principal: 0,
        annualRatePct: 5,
        termYears: 5,
        paymentsPerYear: 12,
      }),
    ).toThrow(RangeError);
  });

  it("negative term throws RangeError", () => {
    expect(() =>
      computeAmortization({
        principal: 1000,
        annualRatePct: 5,
        termYears: -1,
        paymentsPerYear: 12,
      }),
    ).toThrow(RangeError);
  });

  it("negative extra payment throws RangeError", () => {
    expect(() =>
      computeAmortization({
        principal: 1000,
        annualRatePct: 5,
        termYears: 5,
        paymentsPerYear: 12,
        extraPaymentPerPeriod: -50,
      }),
    ).toThrow(RangeError);
  });

  it("NaN principal throws TypeError", () => {
    expect(() =>
      computeAmortization({
        principal: Number.NaN,
        annualRatePct: 5,
        termYears: 5,
        paymentsPerYear: 12,
      }),
    ).toThrow(TypeError);
  });

  it("NaN rate throws TypeError", () => {
    expect(() =>
      computeAmortization({
        principal: 1000,
        annualRatePct: Number.NaN,
        termYears: 5,
        paymentsPerYear: 12,
      }),
    ).toThrow(TypeError);
  });

  it("non-integer paymentsPerYear throws RangeError", () => {
    expect(() =>
      computeAmortization({
        principal: 1000,
        annualRatePct: 5,
        termYears: 5,
        paymentsPerYear: 12.5,
      }),
    ).toThrow(RangeError);
  });
});
