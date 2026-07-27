import { describe, expect, it } from "vitest";

import { computeAutoLoan } from "./auto-loan";

/**
 * Hand-verified reference deal (the canonical worked example):
 *
 *   vehiclePrice   = $35,000
 *   downPayment    = $5,000
 *   tradeInValue   = $3,000
 *   salesTaxRate   = 7%   (with trade-in tax credit)
 *   fees           = $500
 *   APR            = 6%
 *   term           = 60 months
 *
 *   taxableAmount  = 35,000 − 3,000              = $32,000
 *   salesTax       = 32,000 × 0.07               = $2,240
 *   amountFinanced = 35,000 + 2,240 + 500
 *                    − 5,000 − 3,000             = $29,740
 *
 *   Monthly P&I via M = P·[r(1+r)^n]/[(1+r)^n − 1]
 *     r = 6/100/12 = 0.005 ; n = 60
 *     M = 29,740 · 0.005·1.005^60 / (1.005^60 − 1) = $574.96
 *   totalInterest  = Σ interest                  = $4,757.45
 *   totalOfPayments = 29,740 + 4,757.45          = $34,497.45
 *   totalCost      = 5,000 + 34,497.45           = $39,497.45
 */

const REFERENCE = {
  vehiclePrice: 35_000,
  downPayment: 5_000,
  tradeInValue: 3_000,
  salesTaxRatePct: 7,
  fees: 500,
  annualRatePct: 6,
  termMonths: 60,
} as const;

describe("computeAutoLoan — reference deal (hand-verified)", () => {
  const r = computeAutoLoan(REFERENCE);

  it("derives the taxable amount with the trade-in credit (price − trade-in)", () => {
    expect(r.taxableAmount).toBe(32_000);
  });

  it("computes sales tax on the taxable amount", () => {
    expect(r.salesTax).toBe(2_240);
  });

  it("rolls tax + fees in and nets out down + trade-in for the financed principal", () => {
    // 35,000 + 2,240 + 500 − 5,000 − 3,000 = 29,740
    expect(r.amountFinanced).toBe(29_740);
  });

  it("computes the monthly P&I via the amortization formula", () => {
    expect(r.monthlyPayment).toBe(574.96);
  });

  it("computes total interest over the life of the loan", () => {
    expect(r.totalInterest).toBe(4_757.45);
  });

  it("total of payments = amount financed + total interest", () => {
    expect(r.totalOfPayments).toBe(34_497.45);
  });

  it("total cost = down payment + total of payments (tax + fees already financed)", () => {
    expect(r.totalCost).toBe(39_497.45);
  });

  it("payoffMonths equals the loan term for a vanilla loan", () => {
    expect(r.payoffMonths).toBe(60);
  });

  it("returns a full month-by-month schedule of the right length", () => {
    expect(r.schedule).toHaveLength(60);
    expect(r.schedule[0]?.month).toBe(1);
    expect(r.schedule[59]?.month).toBe(60);
  });

  it("front-loads interest: month 1 interest = balance × monthly rate", () => {
    // 29,740 × 0.005 = 148.70 of interest in month 1.
    expect(r.schedule[0]?.interest).toBe(148.7);
    // Final-month balance amortizes to zero.
    expect(r.schedule[59]?.balance).toBe(0);
  });

  it("the schedule's interest sums to the reported total interest", () => {
    const sumInterest = r.schedule.reduce((acc, row) => acc + row.interest, 0);
    expect(Math.round(sumInterest * 100) / 100).toBeCloseTo(r.totalInterest, 1);
  });
});

describe("computeAutoLoan — trade-in tax credit on vs. off", () => {
  const withCredit = computeAutoLoan(REFERENCE);
  const withoutCredit = computeAutoLoan({ ...REFERENCE, taxTradeInCredit: false });

  it("taxes the FULL price when the credit is off", () => {
    // No credit: taxable = full price; tax = 35,000 × 0.07 = 2,450.
    expect(withoutCredit.taxableAmount).toBe(35_000);
    expect(withoutCredit.salesTax).toBe(2_450);
  });

  it("finances more (and pays more interest) without the trade-in credit", () => {
    // financed = 35,000 + 2,450 + 500 − 5,000 − 3,000 = 29,950
    expect(withoutCredit.amountFinanced).toBe(29_950);
    expect(withoutCredit.amountFinanced).toBeGreaterThan(withCredit.amountFinanced);
    expect(withoutCredit.totalInterest).toBeGreaterThan(withCredit.totalInterest);
    expect(withoutCredit.monthlyPayment).toBe(579.02);
  });

  it("defaults to crediting the trade-in (taxTradeInCredit omitted)", () => {
    // REFERENCE omits taxTradeInCredit, so it must match the explicit-true result.
    const explicitTrue = computeAutoLoan({ ...REFERENCE, taxTradeInCredit: true });
    expect(withCredit.salesTax).toBe(explicitTrue.salesTax);
  });
});

describe("computeAutoLoan — zero-rate loan", () => {
  const r = computeAutoLoan({ ...REFERENCE, annualRatePct: 0 });

  it("charges zero interest at 0% APR", () => {
    expect(r.totalInterest).toBe(0);
  });

  it("splits the financed principal evenly across the term", () => {
    // 29,740 / 60 = 495.666… → 495.67 (rounded to cents).
    expect(r.monthlyPayment).toBe(495.67);
    expect(r.totalOfPayments).toBe(29_740);
  });
});

describe("computeAutoLoan — fully-covered (nothing to finance)", () => {
  it("returns a zeroed, no-payment result when down + trade-in cover everything", () => {
    const r = computeAutoLoan({
      vehiclePrice: 10_000,
      downPayment: 8_000,
      tradeInValue: 5_000,
      salesTaxRatePct: 0,
      fees: 0,
      annualRatePct: 6,
      termMonths: 36,
    });
    expect(r.amountFinanced).toBe(0);
    expect(r.monthlyPayment).toBe(0);
    expect(r.totalInterest).toBe(0);
    expect(r.payoffMonths).toBe(0);
    expect(r.schedule).toHaveLength(0);
    // Total cost is just the cash down payment when nothing is financed.
    expect(r.totalCost).toBe(8_000);
  });
});

describe("computeAutoLoan — validation", () => {
  it("throws RangeError on a non-positive vehicle price", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, vehiclePrice: 0 })).toThrow(RangeError);
  });

  it("throws RangeError on a negative down payment, trade-in, or fees", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, downPayment: -1 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, tradeInValue: -1 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, fees: -1 })).toThrow(RangeError);
  });

  it("throws RangeError on a negative APR but accepts zero", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, annualRatePct: -0.5 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, annualRatePct: 0 })).not.toThrow();
  });

  it("throws RangeError on a non-positive or non-integer term", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, termMonths: 0 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, termMonths: -12 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, termMonths: 60.5 })).toThrow(RangeError);
  });

  it("throws RangeError on a sales-tax rate outside [0, 30]", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, salesTaxRatePct: -1 })).toThrow(RangeError);
    expect(() => computeAutoLoan({ ...REFERENCE, salesTaxRatePct: 31 })).toThrow(RangeError);
    // The bounds themselves are valid.
    expect(() => computeAutoLoan({ ...REFERENCE, salesTaxRatePct: 0 })).not.toThrow();
    expect(() => computeAutoLoan({ ...REFERENCE, salesTaxRatePct: 30 })).not.toThrow();
  });

  it("throws TypeError on a NaN numeric input", () => {
    expect(() => computeAutoLoan({ ...REFERENCE, vehiclePrice: NaN })).toThrow(TypeError);
  });
});
