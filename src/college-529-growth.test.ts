import { describe, expect, it } from "vitest";

import {
  DEFAULT_CAP_GAINS_RATE_PCT,
  DEFAULT_EXPENSE_GROWTH_PCT,
  ROTH_ROLLOVER_LIFETIME_CAP,
  compute529Growth,
} from "./college-529-growth";

/**
 * Hand-verified zero-return accumulation — when annualReturnPct === 0, the
 * intra-year monthly compounding degenerates to simple addition of 12×
 * monthlyContribution per year, so the schedule is exactly checkable.
 *
 *   currentBalance 10,000 · monthly 100 · 2 years · 0% return
 *     yr1: 10,000 + 1,200 = 11,200   (growth 0)
 *     yr2: 11,200 + 1,200 = 12,400   (growth 0)
 *   balanceAtEnrollment   = 12,400
 *   totalContributions    = 10,000 + (100 × 12 × 2) = 12,400
 *   totalGrowth           = 12,400 − 12,400 = 0
 */
describe("compute529Growth — zero-return accumulation (exact)", () => {
  const r = compute529Growth({
    currentBalance: 10_000,
    monthlyContribution: 100,
    yearsUntilEnrollment: 2,
    annualReturnPct: 0,
    enrollmentYears: 1,
    annualQualifiedExpenses: 0,
    expenseGrowthPct: 0,
  });

  it("produces a 2-row accumulation schedule with no growth", () => {
    expect(r.accumulation).toHaveLength(2);
    expect(r.accumulation[0]).toMatchObject({
      year: 1,
      startBalance: 10_000,
      contributions: 1_200,
      growth: 0,
      endBalance: 11_200,
    });
    expect(r.accumulation[1]).toMatchObject({
      year: 2,
      startBalance: 11_200,
      contributions: 1_200,
      growth: 0,
      endBalance: 12_400,
    });
  });

  it("balanceAtEnrollment, totalContributions, totalGrowth", () => {
    expect(r.balanceAtEnrollment).toBe(12_400);
    expect(r.totalContributions).toBe(12_400);
    expect(r.totalGrowth).toBe(0);
  });

  it("each accumulation row's startBalance equals the prior row's endBalance", () => {
    for (let i = 1; i < r.accumulation.length; i++) {
      expect(r.accumulation[i]!.startBalance).toBe(r.accumulation[i - 1]!.endBalance);
    }
  });
});

/**
 * Hand-verified positive-return accumulation — single clean year.
 *
 *   0 start · 100/mo · 1 year · 12% return (monthlyRate 1%)
 *   12 deposits of 100 each compounding at 1% for the remainder of the year =
 *     future value of an ordinary annuity = 100 × ((1.01^12 − 1) / 0.01)
 *     = 1,268.25 (raw 1,268.2503…)
 */
describe("compute529Growth — positive-return accumulation (annuity FV)", () => {
  const r = compute529Growth({
    currentBalance: 0,
    monthlyContribution: 100,
    yearsUntilEnrollment: 1,
    annualReturnPct: 12,
    enrollmentYears: 1,
    annualQualifiedExpenses: 0,
  });

  it("year-1 end balance equals the monthly-annuity future value", () => {
    expect(r.accumulation).toHaveLength(1);
    expect(r.accumulation[0]!.endBalance).toBe(1_268.25);
    expect(r.balanceAtEnrollment).toBe(1_268.25);
  });

  it("growth equals end minus contributions (1,268.25 − 1,200 = 68.25)", () => {
    expect(r.accumulation[0]!.contributions).toBe(1_200);
    expect(r.accumulation[0]!.growth).toBe(68.25);
    expect(r.totalContributions).toBe(1_200);
    expect(r.totalGrowth).toBe(68.25);
  });
});

/**
 * Hand-verified withdrawal drawdown + leftover + Roth cap — a well-funded
 * account at 0% return so the drawdown is exact.
 *
 *   200,000 balance · 0 contributions · 0 years until enrollment · 0% return
 *   2 enrollment years · 10,000 expenses/yr · 0% expense growth
 *     yr1: start 200,000, growth 0, exp 10,000, withdraw 10,000, end 190,000
 *     yr2: start 190,000, growth 0, exp 10,000, withdraw 10,000, end 180,000
 *   leftoverBalance            = 180,000
 *   rothRolloverEligibleAmount = min(180,000, 35,000) = 35,000  (cap binds)
 */
describe("compute529Growth — drawdown, leftover, Roth cap (exact)", () => {
  const r = compute529Growth({
    currentBalance: 200_000,
    monthlyContribution: 0,
    yearsUntilEnrollment: 0,
    annualReturnPct: 0,
    enrollmentYears: 2,
    annualQualifiedExpenses: 10_000,
    expenseGrowthPct: 0,
  });

  it("zero years until enrollment means current balance IS the enrollment balance", () => {
    expect(r.accumulation).toHaveLength(0);
    expect(r.balanceAtEnrollment).toBe(200_000);
    expect(r.totalContributions).toBe(200_000);
    expect(r.totalGrowth).toBe(0);
  });

  it("withdrawal schedule draws down 10k/year with no shortfall", () => {
    expect(r.withdrawals).toHaveLength(2);
    expect(r.withdrawals[0]).toMatchObject({
      year: 1,
      startBalance: 200_000,
      growth: 0,
      expenses: 10_000,
      withdrawal: 10_000,
      endBalance: 190_000,
      shortfall: 0,
    });
    expect(r.withdrawals[1]!.endBalance).toBe(180_000);
  });

  it("leftover carries forward and Roth rollover is capped at $35,000", () => {
    expect(r.leftoverBalance).toBe(180_000);
    expect(r.totalShortfall).toBe(0);
    expect(ROTH_ROLLOVER_LIFETIME_CAP).toBe(35_000);
    expect(r.rothRolloverEligibleAmount).toBe(35_000);
  });
});

/**
 * Hand-verified shortfall path — underfunded account runs out mid-enrollment.
 *
 *   5,000 balance · 0% return · 2 enrollment years · 10,000 expenses/yr · 0% growth
 *     yr1: start 5,000, exp 10,000, withdraw 5,000, end 0,  shortfall 5,000
 *     yr2: start 0,     exp 10,000, withdraw 0,     end 0,  shortfall 10,000
 *   leftoverBalance = 0 · totalShortfall = 15,000 · Roth eligible = 0
 */
describe("compute529Growth — shortfall when underfunded (exact)", () => {
  const r = compute529Growth({
    currentBalance: 5_000,
    monthlyContribution: 0,
    yearsUntilEnrollment: 0,
    annualReturnPct: 0,
    enrollmentYears: 2,
    annualQualifiedExpenses: 10_000,
    expenseGrowthPct: 0,
  });

  it("partial then total shortfall accrues", () => {
    expect(r.withdrawals[0]!.withdrawal).toBe(5_000);
    expect(r.withdrawals[0]!.shortfall).toBe(5_000);
    expect(r.withdrawals[0]!.endBalance).toBe(0);
    expect(r.withdrawals[1]!.withdrawal).toBe(0);
    expect(r.withdrawals[1]!.shortfall).toBe(10_000);
  });

  it("leftover is zero, total shortfall is 15,000, Roth eligible is zero", () => {
    expect(r.leftoverBalance).toBe(0);
    expect(r.totalShortfall).toBe(15_000);
    expect(r.rothRolloverEligibleAmount).toBe(0);
  });
});

/**
 * Hand-verified college-cost inflation — expenses compound off year-1 (index 0).
 *
 *   20,000 base expenses · 5% growth · 3 enrollment years
 *     yr1 (i=0): 20,000 × 1.05^0 = 20,000.00
 *     yr2 (i=1): 20,000 × 1.05^1 = 21,000.00
 *     yr3 (i=2): 20,000 × 1.05^2 = 22,050.00
 */
describe("compute529Growth — expense inflation across enrollment years (exact)", () => {
  const r = compute529Growth({
    currentBalance: 500_000,
    monthlyContribution: 0,
    yearsUntilEnrollment: 0,
    annualReturnPct: 0,
    enrollmentYears: 3,
    annualQualifiedExpenses: 20_000,
    expenseGrowthPct: 5,
  });

  it("expenses inflate at 5% off the first year", () => {
    expect(r.withdrawals[0]!.expenses).toBe(20_000);
    expect(r.withdrawals[1]!.expenses).toBe(21_000);
    expect(r.withdrawals[2]!.expenses).toBe(22_050);
  });
});

/**
 * Hand-verified tax-savings estimate + state deduction total.
 *
 *   0 start · 100/mo · 1 year · 12% return → totalGrowth 68.25
 *   capGainsRatePct 15 → estTaxSavingsVsTaxable = 68.25 × 0.15 = 10.2375 → 10.24
 *   stateDeductionAnnualBenefit 300 over... here 1 year → 300
 */
describe("compute529Growth — tax savings + state deduction estimates", () => {
  it("estTaxSavingsVsTaxable = totalGrowth × capGainsRatePct/100", () => {
    const r = compute529Growth({
      currentBalance: 0,
      monthlyContribution: 100,
      yearsUntilEnrollment: 1,
      annualReturnPct: 12,
      enrollmentYears: 1,
      annualQualifiedExpenses: 0,
      capGainsRatePct: 15,
    });
    expect(r.totalGrowth).toBe(68.25);
    expect(r.estTaxSavingsVsTaxable).toBe(10.24); // 68.25 × 0.15 = 10.2375 → 10.24
  });

  it("totalStateDeductionValue = stateDeductionAnnualBenefit × yearsUntilEnrollment", () => {
    const r = compute529Growth({
      currentBalance: 10_000,
      monthlyContribution: 100,
      yearsUntilEnrollment: 5,
      annualReturnPct: 0,
      enrollmentYears: 1,
      annualQualifiedExpenses: 0,
      stateDeductionAnnualBenefit: 300,
    });
    expect(r.totalStateDeductionValue).toBe(1_500); // 300 × 5
  });

  it("state deduction defaults to 0 when omitted", () => {
    const r = compute529Growth({
      currentBalance: 10_000,
      monthlyContribution: 0,
      yearsUntilEnrollment: 3,
      annualReturnPct: 0,
      enrollmentYears: 1,
      annualQualifiedExpenses: 0,
    });
    expect(r.totalStateDeductionValue).toBe(0);
  });
});

describe("compute529Growth — defaults", () => {
  it("exposes the documented typical defaults", () => {
    expect(DEFAULT_EXPENSE_GROWTH_PCT).toBe(5);
    expect(DEFAULT_CAP_GAINS_RATE_PCT).toBe(15);
    expect(ROTH_ROLLOVER_LIFETIME_CAP).toBe(35_000);
  });

  it("omitting optional rates uses the documented defaults", () => {
    const withDefaults = compute529Growth({
      currentBalance: 0,
      monthlyContribution: 0,
      yearsUntilEnrollment: 0,
      annualReturnPct: 0,
      enrollmentYears: 2,
      annualQualifiedExpenses: 10_000,
    });
    const explicit = compute529Growth({
      currentBalance: 0,
      monthlyContribution: 0,
      yearsUntilEnrollment: 0,
      annualReturnPct: 0,
      enrollmentYears: 2,
      annualQualifiedExpenses: 10_000,
      expenseGrowthPct: DEFAULT_EXPENSE_GROWTH_PCT,
      capGainsRatePct: DEFAULT_CAP_GAINS_RATE_PCT,
      stateDeductionAnnualBenefit: 0,
    });
    expect(withDefaults).toEqual(explicit);
  });
});

describe("compute529Growth — schedule lengths", () => {
  it("accumulation length === yearsUntilEnrollment, withdrawals === enrollmentYears", () => {
    const r = compute529Growth({
      currentBalance: 10_000,
      monthlyContribution: 300,
      yearsUntilEnrollment: 10,
      annualReturnPct: 6,
      enrollmentYears: 4,
      annualQualifiedExpenses: 28_000,
    });
    expect(r.accumulation).toHaveLength(10);
    expect(r.withdrawals).toHaveLength(4);
    // Default preset's enrollment balance (raw 67,357.77…) — sanity anchor.
    expect(r.balanceAtEnrollment).toBeCloseTo(67_357.77, 1);
  });
});

describe("compute529Growth — validation", () => {
  const base = {
    currentBalance: 10_000,
    monthlyContribution: 300,
    yearsUntilEnrollment: 10,
    annualReturnPct: 6,
    enrollmentYears: 4,
    annualQualifiedExpenses: 28_000,
  };

  it("throws RangeError on negative money inputs", () => {
    expect(() => compute529Growth({ ...base, currentBalance: -1 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, monthlyContribution: -1 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, annualQualifiedExpenses: -1 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, stateDeductionAnnualBenefit: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when yearsUntilEnrollment is out of [0, 30] or non-integer", () => {
    expect(() => compute529Growth({ ...base, yearsUntilEnrollment: -1 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, yearsUntilEnrollment: 31 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, yearsUntilEnrollment: 5.5 })).toThrow(RangeError);
  });

  it("throws RangeError when enrollmentYears is out of [1, 8] or non-integer", () => {
    expect(() => compute529Growth({ ...base, enrollmentYears: 0 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, enrollmentYears: 9 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, enrollmentYears: 2.5 })).toThrow(RangeError);
  });

  it("throws RangeError when a rate is outside its allowed band", () => {
    expect(() => compute529Growth({ ...base, annualReturnPct: -21 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, annualReturnPct: 31 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, expenseGrowthPct: 21 })).toThrow(RangeError);
    expect(() => compute529Growth({ ...base, capGainsRatePct: 41 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => compute529Growth({ ...base, currentBalance: Number.NaN })).toThrow(TypeError);
    expect(() =>
      compute529Growth({ ...base, annualReturnPct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
