import { describe, expect, it } from "vitest";

import {
  DEFAULT_BENEFITS_PCT,
  DEFAULT_LOST_WAGES_DISCOUNT_PCT,
  DEFAULT_REAL_WAGE_GROWTH_PCT,
  computeLostWages,
} from "./lost-wages";

/**
 * Hand-verified reference scenario — the page default preset:
 *   annualGrossWages   = 80,000
 *   benefitsPct        = 30
 *   pastMonthsOff      = 6
 *   futureReductionPct = 50
 *   workLifeYears      = 20  (integer)
 *   realWageGrowthPct  = 1.5
 *   discountRatePct    = 4
 *
 *   fullCompRate     = 80,000 × 1.30          = 104,000.00
 *   pastLostWages    = 104,000 / 12 × 6        =  52,000.00
 *   annualFutureLoss = 104,000 × 0.50          =  52,000.00
 *
 *   futureLostCapacityPV = Σ_{t=1..20} 52,000 × 1.015^(t−1) / 1.04^t
 *                        = 801,450.95
 *   totalClaim           = 52,000 + 801,450.95 = 853,450.95
 *
 *   pvScenarios (future PV at discount −1 / base / +1):
 *     lowRate (3%)  = 881,500.67
 *     midRate (4%)  = 801,450.95
 *     highRate (5%) = 731,542.71
 */
describe("computeLostWages — default preset ($80k, 30% benefits, 6mo, 50%, 20yr)", () => {
  const r = computeLostWages({
    annualGrossWages: 80_000,
    benefitsPct: 30,
    pastMonthsOff: 6,
    futureReductionPct: 50,
    workLifeYears: 20,
    realWageGrowthPct: 1.5,
    discountRatePct: 4,
  });

  it("fullCompRate adds benefits to the wage base", () => {
    expect(r.fullCompRate).toBe(104_000);
  });

  it("pastLostWages prorates the full comp rate over the months off (not discounted)", () => {
    expect(r.pastLostWages).toBe(52_000);
  });

  it("builds a future schedule with one row per ceil(workLifeYears)", () => {
    expect(r.futureSchedule).toHaveLength(20);
    expect(r.futureSchedule.map((row) => row.year)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
  });

  it("present-values the future stream", () => {
    expect(r.futureLostCapacityPV).toBe(801_450.95);
  });

  it("totalClaim = past + future PV", () => {
    expect(r.totalClaim).toBe(853_450.95);
    expect(round2(r.pastLostWages + r.futureLostCapacityPV)).toBe(r.totalClaim);
  });

  it("pvScenarios bracket the base PV (low discount → high PV)", () => {
    expect(r.pvScenarios.lowRate).toBe(881_500.67);
    expect(r.pvScenarios.midRate).toBe(801_450.95);
    expect(r.pvScenarios.highRate).toBe(731_542.71);
  });
});

describe("computeLostWages — future PV hand-checks", () => {
  it("$50k/yr, 0% growth, 4% discount, 20 yrs → 679,516.32", () => {
    // Σ_{t=1..20} 50,000 / 1.04^t  (an ordinary annuity of 50k at 4% for 20yr)
    const r = computeLostWages({
      annualGrossWages: 100_000,
      benefitsPct: 0, // fullCompRate = 100,000
      pastMonthsOff: 0,
      futureReductionPct: 50, // annualFutureLoss = 50,000
      workLifeYears: 20,
      realWageGrowthPct: 0,
      discountRatePct: 4,
    });
    expect(r.futureLostCapacityPV).toBe(679_516.32);
    // Year 1 present value is 50,000 / 1.04 = 48,076.92.
    expect(r.futureSchedule[0]!.discountedLoss).toBe(48_076.92);
  });

  it("small 2-year annuity: $10k/yr, 0% growth, 10% discount → 17,355.37", () => {
    // 10,000/1.1 + 10,000/1.21 = 9,090.91 + 8,264.46 = 17,355.37
    const r = computeLostWages({
      annualGrossWages: 10_000,
      benefitsPct: 0, // fullCompRate = 10,000
      pastMonthsOff: 0,
      futureReductionPct: 100, // annualFutureLoss = 10,000
      workLifeYears: 2,
      realWageGrowthPct: 0,
      discountRatePct: 10,
    });
    expect(r.futureLostCapacityPV).toBe(17_355.37);
    expect(r.futureSchedule[0]!.discountedLoss).toBe(9_090.91);
    expect(r.futureSchedule[1]!.discountedLoss).toBe(8_264.46);
  });
});

describe("computeLostWages — growth, discount, and reduction behavior", () => {
  it("positive wage growth raises later nominal projected losses", () => {
    // 1,000/yr, 5% growth, 0% discount, 3 yr → 1,000 / 1,050 / 1,102.50 nominal.
    const r = computeLostWages({
      annualGrossWages: 1_000,
      benefitsPct: 0,
      pastMonthsOff: 0,
      futureReductionPct: 100,
      workLifeYears: 3,
      realWageGrowthPct: 5,
      discountRatePct: 0,
    });
    expect(r.futureSchedule.map((row) => row.projectedLoss)).toEqual([1_000, 1_050, 1_102.5]);
    // Each year's nominal loss is strictly larger than the year before.
    for (let i = 1; i < r.futureSchedule.length; i++) {
      expect(r.futureSchedule[i]!.projectedLoss).toBeGreaterThan(
        r.futureSchedule[i - 1]!.projectedLoss,
      );
    }
  });

  it("a higher discount rate lowers the present value", () => {
    const base = {
      annualGrossWages: 60_000,
      benefitsPct: 25,
      pastMonthsOff: 0,
      futureReductionPct: 40,
      workLifeYears: 15,
      realWageGrowthPct: 1.5,
    };
    const low = computeLostWages({ ...base, discountRatePct: 3 });
    const high = computeLostWages({ ...base, discountRatePct: 6 });
    expect(high.futureLostCapacityPV).toBeLessThan(low.futureLostCapacityPV);
  });

  it("pvScenarios are ordered lowRate > midRate > highRate", () => {
    const r = computeLostWages({
      annualGrossWages: 90_000,
      benefitsPct: 30,
      pastMonthsOff: 3,
      futureReductionPct: 60,
      workLifeYears: 18,
      realWageGrowthPct: 1.5,
      discountRatePct: 4,
    });
    expect(r.pvScenarios.lowRate).toBeGreaterThan(r.pvScenarios.midRate);
    expect(r.pvScenarios.midRate).toBeGreaterThan(r.pvScenarios.highRate);
    expect(r.pvScenarios.midRate).toBe(r.futureLostCapacityPV);
  });

  it("0% future reduction produces no future loss (claim is past wages only)", () => {
    const r = computeLostWages({
      annualGrossWages: 70_000,
      benefitsPct: 30,
      pastMonthsOff: 4,
      futureReductionPct: 0,
      workLifeYears: 20,
      realWageGrowthPct: 1.5,
      discountRatePct: 4,
    });
    expect(r.futureLostCapacityPV).toBe(0);
    expect(r.futureSchedule.every((row) => row.discountedLoss === 0)).toBe(true);
    expect(r.totalClaim).toBe(r.pastLostWages);
    // fullCompRate 91,000 → past = 91,000 / 12 × 4 = 30,333.33
    expect(r.pastLostWages).toBe(30_333.33);
  });
});

describe("computeLostWages — fractional work-life proration", () => {
  it("prorates the final partial year by the fractional remainder", () => {
    // 12,000/yr, 0% growth, 0% discount, 2.5 yr → 12,000 + 12,000 + 6,000 = 30,000.
    const r = computeLostWages({
      annualGrossWages: 12_000,
      benefitsPct: 0,
      pastMonthsOff: 0,
      futureReductionPct: 100,
      workLifeYears: 2.5,
      realWageGrowthPct: 0,
      discountRatePct: 0,
    });
    expect(r.futureSchedule).toHaveLength(3); // ceil(2.5) = 3
    expect(r.futureSchedule[0]!.projectedLoss).toBe(12_000);
    expect(r.futureSchedule[1]!.projectedLoss).toBe(12_000);
    expect(r.futureSchedule[2]!.projectedLoss).toBe(6_000); // half year prorated
    expect(r.futureLostCapacityPV).toBe(30_000);
  });

  it("workLifeYears of 0 produces an empty future schedule", () => {
    const r = computeLostWages({
      annualGrossWages: 50_000,
      benefitsPct: 30,
      pastMonthsOff: 6,
      futureReductionPct: 50,
      workLifeYears: 0,
      realWageGrowthPct: 1.5,
      discountRatePct: 4,
    });
    expect(r.futureSchedule).toHaveLength(0);
    expect(r.futureLostCapacityPV).toBe(0);
    expect(r.totalClaim).toBe(r.pastLostWages);
  });
});

describe("computeLostWages — defaults", () => {
  it("omitting benefitsPct / growth / discount uses the documented defaults", () => {
    const withDefaults = computeLostWages({
      annualGrossWages: 80_000,
      pastMonthsOff: 6,
      futureReductionPct: 50,
      workLifeYears: 20,
    });
    const explicit = computeLostWages({
      annualGrossWages: 80_000,
      benefitsPct: DEFAULT_BENEFITS_PCT,
      pastMonthsOff: 6,
      futureReductionPct: 50,
      workLifeYears: 20,
      realWageGrowthPct: DEFAULT_REAL_WAGE_GROWTH_PCT,
      discountRatePct: DEFAULT_LOST_WAGES_DISCOUNT_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_BENEFITS_PCT).toBe(30);
    expect(DEFAULT_REAL_WAGE_GROWTH_PCT).toBe(1.5);
    expect(DEFAULT_LOST_WAGES_DISCOUNT_PCT).toBe(4);
  });
});

describe("computeLostWages — validation", () => {
  const ok = {
    annualGrossWages: 80_000,
    pastMonthsOff: 6,
    futureReductionPct: 50,
    workLifeYears: 20,
  };

  it("throws RangeError on a non-positive wage", () => {
    expect(() => computeLostWages({ ...ok, annualGrossWages: 0 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, annualGrossWages: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on negative months off or negative work-life years", () => {
    expect(() => computeLostWages({ ...ok, pastMonthsOff: -1 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, workLifeYears: -2 })).toThrow(RangeError);
  });

  it("throws RangeError when a percentage is outside its allowed range", () => {
    expect(() => computeLostWages({ ...ok, benefitsPct: -5 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, benefitsPct: 150 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, futureReductionPct: 150 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, realWageGrowthPct: 20 })).toThrow(RangeError);
    expect(() => computeLostWages({ ...ok, discountRatePct: 50 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeLostWages({ ...ok, annualGrossWages: Number.NaN })).toThrow(TypeError);
    expect(() =>
      computeLostWages({ ...ok, workLifeYears: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});

/** Round to cents (2 dp) — mirrors the engine's rounding for assertion math. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
