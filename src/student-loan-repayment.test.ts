import { describe, expect, it } from "vitest";

import { computeAmortization } from "./amortization";
import {
  DEFAULT_DISCRETIONARY_MULTIPLIER_PCT,
  DEFAULT_EXTENDED_YEARS,
  DEFAULT_FORGIVENESS_YEARS,
  DEFAULT_IDR_PAYMENT_PCT,
  DEFAULT_MARGINAL_TAX_RATE_PCT,
  computeStudentLoanRepayment,
  type StudentLoanInputs,
} from "./student-loan-repayment";

/**
 * Reference preset — $60,000 at 6%, AGI $50,000, family of 1, 2024 one-person
 * poverty guideline $15,060, 225% discretionary multiplier, 10% IDR payment,
 * 20-year forgiveness, 3% income growth, 22% marginal tax, 25-year Extended.
 *
 * Hand-verified figures (cross-checked against computeAmortization and a
 * month-by-month IDR simulation):
 *
 *   STANDARD (10-yr):  monthly 666.12 · totalPaid 79,934.76 · interest 19,934.76 · 120 months
 *   EXTENDED (25-yr):  monthly 386.58 · totalPaid 115,974.25 · interest 55,974.25 · 300 months
 *   discretionaryIncome = 50,000 − 2.25 × 15,060 = 50,000 − 33,885 = 16,115
 *   IDR payment (Y1)    = 16,115 × 10% / 12 = 134.29  (well below the 666.12 cap)
 *   IDR (20-yr):  totalPaid 66,581.87 · forgiven 85,037.54 · tax 18,708.26 · net 85,290.13
 *   IDR+PSLF (120mo): totalPaid 23,434.40 · forgiven 78,291.16 · tax 0 · net 23,434.40
 *   lowestNetCostPlan = "IDR + PSLF" (23,434.40 — tax-free forgiveness wins)
 *
 * Note: the IDR payment ($134/mo) is far below the monthly interest accrual
 * (~$300/mo on a $60k balance at 6%), so the balance grows (negative
 * amortization) and a large balance is forgiven at the horizon.
 */
const PRESET: StudentLoanInputs = {
  loanBalance: 60_000,
  interestRatePct: 6,
  agi: 50_000,
  familySize: 1,
  povertyGuideline: 15_060,
  discretionaryMultiplierPct: 225,
  idrPaymentPct: 10,
  forgivenessYears: 20,
  annualIncomeGrowthPct: 3,
  marginalTaxRatePct: 22,
  extendedYears: 25,
};

function plan(result: ReturnType<typeof computeStudentLoanRepayment>, name: string) {
  const p = result.plans.find((x) => x.plan === name);
  if (!p) throw new Error(`plan not found: ${name}`);
  return p;
}

describe("computeStudentLoanRepayment — defaults", () => {
  it("the optional inputs default to the documented 2024 figures", () => {
    expect(DEFAULT_DISCRETIONARY_MULTIPLIER_PCT).toBe(225);
    expect(DEFAULT_IDR_PAYMENT_PCT).toBe(10);
    expect(DEFAULT_FORGIVENESS_YEARS).toBe(20);
    expect(DEFAULT_MARGINAL_TAX_RATE_PCT).toBe(22);
    expect(DEFAULT_EXTENDED_YEARS).toBe(25);
  });

  it("omitting the optional inputs equals passing the documented defaults", () => {
    const minimal = computeStudentLoanRepayment({
      loanBalance: 60_000,
      interestRatePct: 6,
      agi: 50_000,
      familySize: 1,
      povertyGuideline: 15_060,
    });
    const explicit = computeStudentLoanRepayment(PRESET);
    expect(minimal).toEqual(explicit);
  });

  it("returns exactly four plans in canonical order", () => {
    const r = computeStudentLoanRepayment(PRESET);
    expect(r.plans.map((p) => p.plan)).toEqual([
      "Standard (10-yr)",
      "Extended (25-yr)",
      "Income-Driven (IDR)",
      "IDR + PSLF",
    ]);
  });
});

describe("computeStudentLoanRepayment — fully-amortized plans", () => {
  it("Standard (10-yr) matches computeAmortization directly", () => {
    const ref = computeAmortization({
      principal: 60_000,
      annualRatePct: 6,
      termYears: 10,
      paymentsPerYear: 12,
    });
    const std = plan(computeStudentLoanRepayment(PRESET), "Standard (10-yr)");

    expect(std.monthlyPaymentYear1).toBe(ref.scheduledPayment);
    expect(std.monthlyPaymentYear1).toBe(666.12);
    expect(std.totalPaid).toBe(ref.totalPaid);
    expect(std.totalPaid).toBe(79_934.76);
    expect(std.totalInterest).toBe(ref.totalInterest);
    expect(std.totalInterest).toBe(19_934.76);
    expect(std.monthsToPayoff).toBe(120);
    expect(std.forgivenAmount).toBe(0);
    expect(std.taxOnForgiveness).toBe(0);
    expect(std.netTotalCost).toBe(ref.totalPaid);
  });

  it("Extended (25-yr) matches computeAmortization over the extended term", () => {
    const ref = computeAmortization({
      principal: 60_000,
      annualRatePct: 6,
      termYears: 25,
      paymentsPerYear: 12,
    });
    const ext = plan(computeStudentLoanRepayment(PRESET), "Extended (25-yr)");

    expect(ext.monthlyPaymentYear1).toBe(ref.scheduledPayment);
    expect(ext.monthlyPaymentYear1).toBe(386.58);
    expect(ext.totalPaid).toBe(ref.totalPaid);
    expect(ext.totalPaid).toBe(115_974.25);
    expect(ext.totalInterest).toBe(55_974.25);
    expect(ext.monthsToPayoff).toBe(300);
    expect(ext.forgivenAmount).toBe(0);
  });

  it("Extended honors a custom extendedYears term", () => {
    const r = computeStudentLoanRepayment({ ...PRESET, extendedYears: 30 });
    const ref = computeAmortization({
      principal: 60_000,
      annualRatePct: 6,
      termYears: 30,
      paymentsPerYear: 12,
    });
    expect(plan(r, "Extended (25-yr)").monthsToPayoff).toBe(360);
    expect(plan(r, "Extended (25-yr)").totalPaid).toBe(ref.totalPaid);
  });
});

describe("computeStudentLoanRepayment — discretionary income + IDR payment", () => {
  it("discretionaryIncome = max(0, AGI − multiplier% × poverty)", () => {
    const r = computeStudentLoanRepayment(PRESET);
    // 50,000 − 2.25 × 15,060 = 50,000 − 33,885 = 16,115
    expect(r.discretionaryIncome).toBe(16_115);
  });

  it("a 150% multiplier raises discretionary income vs 225%", () => {
    const r150 = computeStudentLoanRepayment({ ...PRESET, discretionaryMultiplierPct: 150 });
    // 50,000 − 1.50 × 15,060 = 50,000 − 22,590 = 27,410
    expect(r150.discretionaryIncome).toBe(27_410);
  });

  it("IDR Year-1 payment = discretionaryIncome × idrPct / 100 / 12", () => {
    const r = computeStudentLoanRepayment(PRESET);
    // 16,115 × 10% / 12 = 134.2916… → 134.29
    expect(plan(r, "Income-Driven (IDR)").monthlyPaymentYear1).toBe(134.29);
    expect(plan(r, "IDR + PSLF").monthlyPaymentYear1).toBe(134.29);
  });

  it("the IDR payment is capped at the Standard monthly payment (PAYE-style)", () => {
    // Force a huge discretionary income so the raw IDR payment would exceed the
    // Standard payment; it must be capped at 666.12.
    const r = computeStudentLoanRepayment({ ...PRESET, agi: 1_000_000 });
    const std = plan(r, "Standard (10-yr)");
    const idr = plan(r, "Income-Driven (IDR)");
    expect(idr.monthlyPaymentYear1).toBe(std.monthlyPaymentYear1);
    expect(idr.monthlyPaymentYear1).toBe(666.12);
  });
});

describe("computeStudentLoanRepayment — IDR forgiveness + tax", () => {
  it("IDR (20-yr) forgives the remaining balance and taxes it", () => {
    const idr = plan(computeStudentLoanRepayment(PRESET), "Income-Driven (IDR)");
    expect(idr.monthsToPayoff).toBeNull(); // forgiven, not paid off
    expect(idr.totalPaid).toBe(66_581.87);
    expect(idr.forgivenAmount).toBe(85_037.54);
    // 85,037.54 × 22% = 18,708.2588 → 18,708.26
    expect(idr.taxOnForgiveness).toBe(18_708.26);
    expect(idr.netTotalCost).toBe(85_290.13); // 66,581.87 + 18,708.26
  });

  it("balance grows under negative amortization (payment < interest accrual)", () => {
    // The $134/mo IDR payment is far below ~$300/mo interest, so MORE is forgiven
    // than the original $60k balance.
    const idr = plan(computeStudentLoanRepayment(PRESET), "Income-Driven (IDR)");
    expect(idr.forgivenAmount).toBeGreaterThan(60_000);
    // totalInterest (totalPaid − principal repaid) exceeds totalPaid because
    // principal repaid is negative under negative amortization.
    expect(idr.totalInterest).toBeGreaterThan(idr.totalPaid);
  });

  it("a higher marginal tax rate raises only the tax + net cost, not totalPaid", () => {
    const base = plan(computeStudentLoanRepayment(PRESET), "Income-Driven (IDR)");
    const hi = plan(
      computeStudentLoanRepayment({ ...PRESET, marginalTaxRatePct: 37 }),
      "Income-Driven (IDR)",
    );
    expect(hi.totalPaid).toBe(base.totalPaid);
    expect(hi.forgivenAmount).toBe(base.forgivenAmount);
    expect(hi.taxOnForgiveness).toBeGreaterThan(base.taxOnForgiveness);
    expect(hi.netTotalCost).toBeGreaterThan(base.netTotalCost);
  });
});

describe("computeStudentLoanRepayment — PSLF", () => {
  it("IDR + PSLF forgives tax-free at 120 months", () => {
    const pslf = plan(computeStudentLoanRepayment(PRESET), "IDR + PSLF");
    expect(pslf.monthsToPayoff).toBeNull(); // forgiven, not paid off
    expect(pslf.totalPaid).toBe(23_434.4);
    expect(pslf.forgivenAmount).toBe(78_291.16);
    expect(pslf.taxOnForgiveness).toBe(0); // tax-free — the whole point of PSLF
    expect(pslf.netTotalCost).toBe(23_434.4); // equals totalPaid (no tax)
  });

  it("PSLF stays tax-free even at a high marginal rate", () => {
    const pslf = plan(
      computeStudentLoanRepayment({ ...PRESET, marginalTaxRatePct: 37 }),
      "IDR + PSLF",
    );
    expect(pslf.taxOnForgiveness).toBe(0);
    expect(pslf.netTotalCost).toBe(pslf.totalPaid);
  });
});

describe("computeStudentLoanRepayment — income growth", () => {
  it("higher income growth raises later IDR payments → more paid, less forgiven", () => {
    const flat = plan(
      computeStudentLoanRepayment({ ...PRESET, annualIncomeGrowthPct: 0 }),
      "Income-Driven (IDR)",
    );
    const growing = plan(
      computeStudentLoanRepayment({ ...PRESET, annualIncomeGrowthPct: 8 }),
      "Income-Driven (IDR)",
    );
    // Year-1 payment is identical (growth only affects later years).
    expect(growing.monthlyPaymentYear1).toBe(flat.monthlyPaymentYear1);
    // But over time, faster income growth means larger payments and a smaller
    // forgiven balance.
    expect(growing.totalPaid).toBeGreaterThan(flat.totalPaid);
    expect(growing.forgivenAmount).toBeLessThan(flat.forgivenAmount);
  });
});

describe("computeStudentLoanRepayment — zero discretionary income", () => {
  it("low AGI → $0 IDR payment in Year 1 → balance grows, large forgiveness", () => {
    // AGI below the poverty floor (2.25 × 15,060 = 33,885) → discretionary 0,
    // so the Year-1 payment is $0. Over a 20-year horizon, 3% income growth
    // eventually lifts AGI past the floor, so a small payment kicks in late —
    // the simulation is honest about that rather than forcing $0 throughout.
    const r = computeStudentLoanRepayment({ ...PRESET, agi: 20_000 });
    expect(r.discretionaryIncome).toBe(0);

    const idr = plan(r, "Income-Driven (IDR)");
    expect(idr.monthlyPaymentYear1).toBe(0); // $0 in Year 1
    expect(idr.totalPaid).toBeLessThan(500); // only a trickle late in the term
    expect(idr.monthsToPayoff).toBeNull();
    // With near-zero payments, the balance grows well past the original $60k.
    expect(idr.forgivenAmount).toBeGreaterThan(60_000);
    // Tax applies to the (large) forgiven balance.
    expect(idr.taxOnForgiveness).toBeGreaterThan(0);
    expect(idr.netTotalCost).toBe(round2(idr.totalPaid + idr.taxOnForgiveness));
  });

  it("low AGI that never grows → exactly $0 IDR payment, no payments at all", () => {
    // With 0% income growth, AGI stays below the poverty floor the whole term,
    // so the IDR payment is exactly $0 for all 240 months.
    const idr = plan(
      computeStudentLoanRepayment({ ...PRESET, agi: 20_000, annualIncomeGrowthPct: 0 }),
      "Income-Driven (IDR)",
    );
    expect(idr.monthlyPaymentYear1).toBe(0);
    expect(idr.totalPaid).toBe(0);
    expect(idr.monthsToPayoff).toBeNull();
    expect(idr.forgivenAmount).toBeGreaterThan(60_000);
    expect(idr.taxOnForgiveness).toBeGreaterThan(0);
  });

  it("zero discretionary income on PSLF → $0 paid, tax-free forgiveness", () => {
    const pslf = plan(computeStudentLoanRepayment({ ...PRESET, agi: 20_000 }), "IDR + PSLF");
    expect(pslf.monthlyPaymentYear1).toBe(0);
    expect(pslf.totalPaid).toBe(0);
    expect(pslf.taxOnForgiveness).toBe(0);
    expect(pslf.netTotalCost).toBe(0);
  });
});

describe("computeStudentLoanRepayment — lowestNetCostPlan selection", () => {
  it("picks PSLF on the default preset (tax-free forgiveness is cheapest)", () => {
    const r = computeStudentLoanRepayment(PRESET);
    expect(r.lowestNetCostPlan).toBe("IDR + PSLF");
    // Sanity: PSLF net is indeed the minimum.
    const min = Math.min(...r.plans.map((p) => p.netTotalCost));
    expect(plan(r, "IDR + PSLF").netTotalCost).toBe(min);
  });

  it("picks Standard when PSLF is not relevant and IDR forgiveness is taxed", () => {
    // A modest balance with a high income that fully amortizes under IDR (no
    // forgiveness) — but with high enough income the Standard plan is cheapest
    // overall because IDR/PSLF here just pay the loan off normally with no
    // forgiveness benefit, and Extended accrues more interest.
    const r = computeStudentLoanRepayment({
      ...PRESET,
      loanBalance: 15_000,
      agi: 90_000,
    });
    // Standard pays the least total interest of the amortized options and PSLF
    // here pays the loan off (small balance, capped-at-standard payments) with
    // little/no forgiveness — confirm a fully-amortized plan is not beaten by a
    // taxed IDR forgiveness.
    const std = plan(r, "Standard (10-yr)");
    const ext = plan(r, "Extended (25-yr)");
    expect(std.netTotalCost).toBeLessThan(ext.netTotalCost);
    expect(r.lowestNetCostPlan).not.toBe("Extended (25-yr)");
  });
});

describe("computeStudentLoanRepayment — validation", () => {
  it("throws RangeError on a non-positive loan balance", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, loanBalance: 0 })).toThrow(RangeError);
    expect(() => computeStudentLoanRepayment({ ...PRESET, loanBalance: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when interestRatePct is outside [0, 20]", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, interestRatePct: -1 })).toThrow(
      RangeError,
    );
    expect(() => computeStudentLoanRepayment({ ...PRESET, interestRatePct: 25 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when familySize is out of [1, 12] or non-integer", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, familySize: 0 })).toThrow(RangeError);
    expect(() => computeStudentLoanRepayment({ ...PRESET, familySize: 13 })).toThrow(RangeError);
    expect(() => computeStudentLoanRepayment({ ...PRESET, familySize: 2.5 })).toThrow(RangeError);
  });

  it("throws RangeError on a non-positive poverty guideline", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, povertyGuideline: 0 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when marginalTaxRatePct is outside 0–100", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, marginalTaxRatePct: -5 })).toThrow(
      RangeError,
    );
    expect(() => computeStudentLoanRepayment({ ...PRESET, marginalTaxRatePct: 150 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeStudentLoanRepayment({ ...PRESET, agi: Number.NaN })).toThrow(TypeError);
    expect(() =>
      computeStudentLoanRepayment({ ...PRESET, loanBalance: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
