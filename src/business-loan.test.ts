import { describe, it, expect } from "vitest";

import { computeBusinessLoan, compareExtraPayment } from "./business-loan";

/**
 * Business loan — the last calculator module without tests.
 *
 * It is a thin wrapper over `computeAmortization`, which is well covered. That
 * is exactly why it was easy to skip, and exactly why it is worth pinning: a
 * wrapper's risk is not the arithmetic, it is MIS-WIRING — mapping
 * `totalPaid` to `totalInterest`, dropping fees, or passing the extra payment
 * to the wrong side of a comparison. Every one of those produces a plausible
 * number that is wrong, on the calculator that fronts a lending page.
 *
 * The comparison helper drives "what if I paid $X extra per month?" — copy
 * that directly influences whether someone sends money to a lender early.
 */

const LOAN = {
  loanAmount: 250_000,
  interestRatePct: 9.5,
  termYears: 10,
};

describe("the wrapper maps amortization fields to the right names", () => {
  it("does not confuse total interest with total cost", () => {
    const r = computeBusinessLoan(LOAN);
    // Total cost must exceed interest by roughly the principal — swapping the
    // two is the classic wrapper bug and would understate the loan wildly.
    expect(r.totalCost).toBeGreaterThan(r.totalInterest);
    expect(r.totalCost - r.totalInterest).toBeCloseTo(LOAN.loanAmount + r.totalFees, 0);
  });

  it("surfaces the same numbers as the schedule it wraps", () => {
    const r = computeBusinessLoan(LOAN);
    expect(r.monthlyPayment).toBe(r.amortization.scheduledPayment);
    expect(r.totalInterest).toBe(r.amortization.totalInterest);
    expect(r.totalCost).toBe(r.amortization.totalPaid);
    expect(r.totalFees).toBe(r.amortization.totalFees);
    expect(r.payoffYears).toBe(r.amortization.payoffYears);
  });

  it("a 10-year monthly loan pays off in 10 years with 120 periods", () => {
    const r = computeBusinessLoan(LOAN);
    expect(r.payoffYears).toBeCloseTo(10, 2);
    expect(r.amortization.payoffPeriods).toBe(120);
  });

  it("the payment is in a sane range for the inputs", () => {
    // $250k at 9.5% over 10y is ~$3,235/mo. A wrapper that dropped the rate or
    // the term would land far outside this band.
    const r = computeBusinessLoan(LOAN);
    expect(r.monthlyPayment).toBeGreaterThan(3_000);
    expect(r.monthlyPayment).toBeLessThan(3_500);
  });
});

describe("origination fees are carried through, not silently dropped", () => {
  it("a fee increases total cost and appears in totalFees", () => {
    const noFee = computeBusinessLoan(LOAN);
    const withFee = computeBusinessLoan({ ...LOAN, originationFee: { type: "percent", amount: 2 } });
    expect(withFee.totalFees).toBeGreaterThan(noFee.totalFees);
    expect(withFee.totalCost).toBeGreaterThan(noFee.totalCost);
  });
});

describe("extra-payment comparison — the number that moves money", () => {
  const EXTRA = 500;

  it("paying extra saves interest and shortens the term", () => {
    const c = compareExtraPayment(LOAN, EXTRA);
    expect(c.interestSaved).toBeGreaterThan(0);
    expect(c.yearsSaved).toBeGreaterThan(0);
    expect(c.periodsSaved).toBeGreaterThan(0);
  });

  it("the baseline really is the no-extra case", () => {
    // If the helper passed `extra` to both sides, savings would be 0 and the
    // page would tell people prepaying does nothing.
    const c = compareExtraPayment(LOAN, EXTRA);
    const plain = computeBusinessLoan(LOAN);
    expect(c.baseline.totalInterest).toBe(plain.totalInterest);
    expect(c.withExtra.totalInterest).toBeLessThan(c.baseline.totalInterest);
  });

  it("savings reconcile with the two schedules — no free money", () => {
    const c = compareExtraPayment(LOAN, EXTRA);
    expect(c.interestSaved).toBeCloseTo(
      c.baseline.totalInterest - c.withExtra.totalInterest,
      2,
    );
    expect(c.periodsSaved).toBe(
      c.baseline.amortization.payoffPeriods - c.withExtra.amortization.payoffPeriods,
    );
  });

  it("a larger extra payment never saves less", () => {
    let prev = -1;
    for (const extra of [100, 250, 500, 1_000, 2_000]) {
      const { interestSaved } = compareExtraPayment(LOAN, extra);
      expect(interestSaved).toBeGreaterThanOrEqual(prev);
      prev = interestSaved;
    }
  });

  it("zero extra saves exactly zero — the identity case", () => {
    const c = compareExtraPayment(LOAN, 0);
    expect(c.interestSaved).toBe(0);
    expect(c.periodsSaved).toBe(0);
    expect(c.yearsSaved).toBe(0);
  });
});

describe("invalid input is rejected by the underlying engine", () => {
  it("rejects a negative principal", () => {
    expect(() => computeBusinessLoan({ ...LOAN, loanAmount: -1 })).toThrow();
  });

  it("rejects non-finite values", () => {
    expect(() => computeBusinessLoan({ ...LOAN, interestRatePct: Number.NaN })).toThrow();
  });
});
