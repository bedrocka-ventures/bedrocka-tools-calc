import { describe, expect, it } from "vitest";

import { computeAmortization } from "./amortization";
import { computeRenovationFinancing } from "./renovation-financing";

/**
 * Reference scenario — $40,000 renovation borrowed on each path:
 *
 *   Home Equity Loan : 8.5% / 15yr, $0 closing
 *   HELOC            : 9.0% / 10yr, $0 closing
 *   Cash-Out Refi    : 7.0% / 30yr, $4,000 closing
 *
 * Each product's monthly payment + total interest is cross-checked against a
 * DIRECT computeAmortization call on the same financed amount, so the test
 * proves the engine is reused rather than re-deriving the amortization math
 * here. From the shared engine:
 *
 *   HE loan : scheduledPayment 393.90 · totalInterest 30,901.25 · totalCost 30,901.25
 *   HELOC   : scheduledPayment 506.70 · totalInterest 20,804.37 · totalCost 20,804.37
 *   Refi    : scheduledPayment 266.12 · totalInterest 55,803.56 · totalCost 59,803.56
 *
 * Lowest total cost = HELOC (20,804.37) — the shortest term wins on interest
 * even though its rate is highest, and it carries no closing costs here.
 */

const FINANCED = 40_000;

const BASE = {
  financedAmount: FINANCED,
  homeEquityLoanRatePct: 8.5,
  homeEquityLoanTermYears: 15,
  homeEquityLoanClosingCosts: 0,
  helocRatePct: 9.0,
  helocTermYears: 10,
  helocClosingCosts: 0,
  cashOutRefiRatePct: 7.0,
  cashOutRefiTermYears: 30,
  cashOutRefiClosingCosts: 4_000,
} as const;

// Direct amortization references the comparator must reproduce.
const heLoanAmort = computeAmortization({
  principal: FINANCED,
  annualRatePct: 8.5,
  termYears: 15,
  paymentsPerYear: 12,
});
const helocAmort = computeAmortization({
  principal: FINANCED,
  annualRatePct: 9.0,
  termYears: 10,
  paymentsPerYear: 12,
});
const refiAmort = computeAmortization({
  principal: FINANCED,
  annualRatePct: 7.0,
  termYears: 30,
  paymentsPerYear: 12,
});

describe("computeRenovationFinancing — reference scenario ($40k)", () => {
  const r = computeRenovationFinancing(BASE);

  it("returns three products in canonical order", () => {
    expect(r.products).toHaveLength(3);
    expect(r.products.map((p) => p.product)).toEqual([
      "Home Equity Loan",
      "HELOC",
      "Cash-Out Refinance",
    ]);
    expect(r.financedAmount).toBe(40_000);
  });

  it("Home Equity Loan monthly + interest match a direct computeAmortization call", () => {
    const he = r.products[0]!;
    expect(he.monthlyPayment).toBe(heLoanAmort.scheduledPayment);
    expect(he.totalInterest).toBe(heLoanAmort.totalInterest);
    expect(he.monthlyPayment).toBe(393.9);
    expect(he.totalInterest).toBe(30_901.25);
    expect(he.ratePct).toBe(8.5);
    expect(he.termYears).toBe(15);
  });

  it("HELOC monthly + interest match a direct computeAmortization call", () => {
    const heloc = r.products[1]!;
    expect(heloc.monthlyPayment).toBe(helocAmort.scheduledPayment);
    expect(heloc.totalInterest).toBe(helocAmort.totalInterest);
    expect(heloc.monthlyPayment).toBe(506.7);
    expect(heloc.totalInterest).toBe(20_804.37);
    expect(heloc.ratePct).toBe(9.0);
    expect(heloc.termYears).toBe(10);
  });

  it("Cash-Out Refinance monthly + interest match a direct computeAmortization call", () => {
    const refi = r.products[2]!;
    expect(refi.monthlyPayment).toBe(refiAmort.scheduledPayment);
    expect(refi.totalInterest).toBe(refiAmort.totalInterest);
    expect(refi.monthlyPayment).toBe(266.12);
    expect(refi.totalInterest).toBe(55_803.56);
    expect(refi.ratePct).toBe(7.0);
    expect(refi.termYears).toBe(30);
  });

  it("totalCost = totalInterest + closingCosts for each product", () => {
    const [he, heloc, refi] = r.products as [
      (typeof r.products)[number],
      (typeof r.products)[number],
      (typeof r.products)[number],
    ];
    expect(he.totalCost).toBe(he.totalInterest + 0);
    expect(he.totalCost).toBe(30_901.25);
    expect(heloc.totalCost).toBe(heloc.totalInterest + 0);
    expect(heloc.totalCost).toBe(20_804.37);
    // refi carries $4,000 closing on top of interest
    expect(refi.totalCost).toBe(refi.totalInterest + 4_000);
    expect(refi.totalCost).toBe(59_803.56);
  });

  it("echoes the closing costs entered per product", () => {
    expect(r.products[0]!.closingCosts).toBe(0);
    expect(r.products[1]!.closingCosts).toBe(0);
    expect(r.products[2]!.closingCosts).toBe(4_000);
  });

  it("selects the lowest total cost of borrowing (HELOC, shortest term)", () => {
    expect(r.lowestTotalCostProduct).toBe("HELOC");
  });
});

describe("computeRenovationFinancing — closing costs change the winner", () => {
  it("a large HELOC closing cost can flip the winner to the Home Equity Loan", () => {
    // HELOC interest 20,804.37; HE loan interest 30,901.25 (+0 closing).
    // Add $11,000 HELOC closing → HELOC total 31,804.37 > HE loan 30,901.25.
    const r = computeRenovationFinancing({
      ...BASE,
      helocClosingCosts: 11_000,
    });
    const heloc = r.products[1]!;
    expect(heloc.totalCost).toBe(20_804.37 + 11_000); // 31,804.37
    expect(r.lowestTotalCostProduct).toBe("Home Equity Loan");
  });

  it("zero closing costs everywhere leaves HELOC as the lowest-interest winner", () => {
    const r = computeRenovationFinancing({
      ...BASE,
      cashOutRefiClosingCosts: 0,
    });
    expect(r.products[2]!.totalCost).toBe(55_803.56); // refi interest only
    expect(r.lowestTotalCostProduct).toBe("HELOC");
  });

  it("closing-cost defaults to 0 when omitted", () => {
    const r = computeRenovationFinancing({
      financedAmount: FINANCED,
      homeEquityLoanRatePct: 8.5,
      homeEquityLoanTermYears: 15,
      helocRatePct: 9.0,
      helocTermYears: 10,
      cashOutRefiRatePct: 7.0,
      cashOutRefiTermYears: 30,
      // all three closing costs omitted
    });
    expect(r.products[0]!.closingCosts).toBe(0);
    expect(r.products[1]!.closingCosts).toBe(0);
    expect(r.products[2]!.closingCosts).toBe(0);
    expect(r.products[2]!.totalCost).toBe(55_803.56);
    expect(r.lowestTotalCostProduct).toBe("HELOC");
  });
});

describe("computeRenovationFinancing — tie-breaking", () => {
  it("identical products on every path tie → first product (Home Equity Loan) wins", () => {
    const r = computeRenovationFinancing({
      financedAmount: 25_000,
      homeEquityLoanRatePct: 8.0,
      homeEquityLoanTermYears: 10,
      homeEquityLoanClosingCosts: 1_000,
      helocRatePct: 8.0,
      helocTermYears: 10,
      helocClosingCosts: 1_000,
      cashOutRefiRatePct: 8.0,
      cashOutRefiTermYears: 10,
      cashOutRefiClosingCosts: 1_000,
    });
    const costs = r.products.map((p) => p.totalCost);
    expect(costs[0]).toBe(costs[1]);
    expect(costs[1]).toBe(costs[2]);
    expect(r.lowestTotalCostProduct).toBe("Home Equity Loan");
  });

  it("HELOC tied with Home Equity Loan on cost → Home Equity Loan (earlier) wins", () => {
    // Make HE loan and HELOC equal-cost by giving HE loan a closing cost that
    // closes the interest gap exactly; HELOC stays cheaper than refi but ties HE.
    // HE interest 30,901.25; HELOC interest 20,804.37. Difference 10,096.88.
    // Give HELOC +10,096.88 closing so HELOC total == HE total (30,901.25).
    const r = computeRenovationFinancing({
      ...BASE,
      homeEquityLoanClosingCosts: 0,
      helocClosingCosts: 10_096.88,
      cashOutRefiClosingCosts: 4_000,
    });
    expect(r.products[0]!.totalCost).toBe(30_901.25);
    expect(r.products[1]!.totalCost).toBe(30_901.25);
    expect(r.lowestTotalCostProduct).toBe("Home Equity Loan");
  });
});

describe("computeRenovationFinancing — variable financed amount", () => {
  it("a smaller renovation borrow scales every product down", () => {
    const small = computeRenovationFinancing({ ...BASE, financedAmount: 10_000 });
    const direct = computeAmortization({
      principal: 10_000,
      annualRatePct: 9.0,
      termYears: 10,
      paymentsPerYear: 12,
    });
    expect(small.financedAmount).toBe(10_000);
    expect(small.products[1]!.monthlyPayment).toBe(direct.scheduledPayment);
    expect(small.products[1]!.totalInterest).toBe(direct.totalInterest);
  });
});

describe("computeRenovationFinancing — validation", () => {
  it("throws RangeError on a non-positive financed amount", () => {
    expect(() => computeRenovationFinancing({ ...BASE, financedAmount: 0 })).toThrow(RangeError);
    expect(() => computeRenovationFinancing({ ...BASE, financedAmount: -5_000 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when a rate exceeds 20%", () => {
    expect(() => computeRenovationFinancing({ ...BASE, homeEquityLoanRatePct: 25 })).toThrow(
      RangeError,
    );
    expect(() => computeRenovationFinancing({ ...BASE, helocRatePct: 20.5 })).toThrow(RangeError);
  });

  it("throws RangeError when a rate is negative", () => {
    expect(() => computeRenovationFinancing({ ...BASE, cashOutRefiRatePct: -1 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a zero or non-integer term", () => {
    expect(() => computeRenovationFinancing({ ...BASE, homeEquityLoanTermYears: 0 })).toThrow(
      RangeError,
    );
    expect(() => computeRenovationFinancing({ ...BASE, helocTermYears: 10.5 })).toThrow(RangeError);
  });

  it("enforces the second-lien 30-year cap but allows refi up to 40 years", () => {
    // HELOC capped at 30 → 31 throws.
    expect(() => computeRenovationFinancing({ ...BASE, helocTermYears: 31 })).toThrow(RangeError);
    // Refi allows up to 40 → 40 is fine, 41 throws.
    expect(() =>
      computeRenovationFinancing({ ...BASE, cashOutRefiTermYears: 40 }),
    ).not.toThrow();
    expect(() => computeRenovationFinancing({ ...BASE, cashOutRefiTermYears: 41 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on negative closing costs", () => {
    expect(() =>
      computeRenovationFinancing({ ...BASE, cashOutRefiClosingCosts: -100 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeRenovationFinancing({ ...BASE, financedAmount: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() =>
      computeRenovationFinancing({ ...BASE, helocRatePct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
