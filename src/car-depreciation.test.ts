import { describe, expect, it } from "vitest";

import {
  DEFAULT_FIRST_YEAR_DROP_PCT,
  DEFAULT_SUBSEQUENT_YEAR_PCT,
  computeCarDepreciation,
} from "./car-depreciation";

/**
 * Hand-verified reference scenario — $40,000, 5 years, 20% first-year drop,
 * 15% each subsequent year (the documented industry-typical defaults):
 *
 *   yr1: 40,000 × 0.80 = 32,000.00
 *   yr2: 32,000 × 0.85 = 27,200.00
 *   yr3: 27,200 × 0.85 = 23,120.00
 *   yr4: 23,120 × 0.85 = 19,652.00
 *   yr5: 19,652 × 0.85 = 16,704.20
 *
 *   finalValue            = 16,704.20
 *   totalDepreciation     = 40,000 − 16,704.20 = 23,295.80
 *   retainedValuePct      = 16,704.20 / 40,000  = 41.76%   (≈ 41.8%)
 *   avgAnnualDepreciation = 23,295.80 / 5       = 4,659.16
 *
 *   cumulative depreciation by year end:
 *     yr1 8,000.00 · yr2 12,800.00 · yr3 16,880.00 · yr4 20,348.00 · yr5 23,295.80
 *   retainedPct by year end:
 *     yr1 80.00 · yr2 68.00 · yr3 57.80 · yr4 49.13 · yr5 41.76
 */

describe("computeCarDepreciation — reference scenario ($40k, 5yr, 20%/15%)", () => {
  const r = computeCarDepreciation({
    purchasePrice: 40_000,
    years: 5,
    firstYearDropPct: 20,
    subsequentYearPct: 15,
  });

  it("produces a 5-row schedule", () => {
    expect(r.schedule).toHaveLength(5);
    expect(r.schedule.map((row) => row.year)).toEqual([1, 2, 3, 4, 5]);
  });

  it("year-1 applies the first-year cliff (40,000 → 32,000)", () => {
    const y1 = r.schedule[0]!;
    expect(y1.startValue).toBe(40_000);
    expect(y1.endValue).toBe(32_000);
    expect(y1.depreciation).toBe(8_000);
    expect(y1.retainedPct).toBe(80);
  });

  it("subsequent years apply the flatter 15% rate on the declining balance", () => {
    expect(r.schedule[1]!.endValue).toBe(27_200); // 32,000 × 0.85
    expect(r.schedule[2]!.endValue).toBe(23_120); // 27,200 × 0.85
    expect(r.schedule[3]!.endValue).toBe(19_652); // 23,120 × 0.85
    expect(r.schedule[4]!.endValue).toBe(16_704.2); // 19,652 × 0.85
  });

  it("each year's startValue equals the prior year's endValue", () => {
    for (let i = 1; i < r.schedule.length; i++) {
      expect(r.schedule[i]!.startValue).toBe(r.schedule[i - 1]!.endValue);
    }
  });

  it("cumulative depreciation accrues correctly", () => {
    expect(r.schedule[2]!.cumulativeDepreciation).toBe(16_880); // 40,000 − 23,120
    expect(r.schedule[4]!.cumulativeDepreciation).toBe(23_295.8); // 40,000 − 16,704.20
  });

  it("retainedPct falls below 50% by year 5 (≈ 41.8%)", () => {
    expect(r.schedule[4]!.retainedPct).toBe(41.76);
  });

  it("summary: finalValue, totalDepreciation, retained %, avg annual", () => {
    expect(r.finalValue).toBe(16_704.2);
    expect(r.totalDepreciation).toBe(23_295.8);
    expect(r.retainedValuePct).toBe(41.76);
    expect(r.avgAnnualDepreciation).toBe(4_659.16);
  });
});

describe("computeCarDepreciation — defaults + custom rates", () => {
  it("omitting rates uses the documented industry-typical defaults (20 / 15)", () => {
    const withDefaults = computeCarDepreciation({ purchasePrice: 40_000, years: 5 });
    const explicit = computeCarDepreciation({
      purchasePrice: 40_000,
      years: 5,
      firstYearDropPct: DEFAULT_FIRST_YEAR_DROP_PCT,
      subsequentYearPct: DEFAULT_SUBSEQUENT_YEAR_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_FIRST_YEAR_DROP_PCT).toBe(20);
    expect(DEFAULT_SUBSEQUENT_YEAR_PCT).toBe(15);
  });

  it("honors custom rates: $30,000, 3yr, 25% / 10%", () => {
    // yr1: 30,000 × 0.75 = 22,500
    // yr2: 22,500 × 0.90 = 20,250
    // yr3: 20,250 × 0.90 = 18,225
    const r = computeCarDepreciation({
      purchasePrice: 30_000,
      years: 3,
      firstYearDropPct: 25,
      subsequentYearPct: 10,
    });
    expect(r.schedule[0]!.endValue).toBe(22_500);
    expect(r.schedule[1]!.endValue).toBe(20_250);
    expect(r.finalValue).toBe(18_225);
    expect(r.totalDepreciation).toBe(11_775); // 30,000 − 18,225
    expect(r.retainedValuePct).toBe(60.75); // 18,225 / 30,000
  });

  it("0% rates retain full value (no depreciation)", () => {
    const r = computeCarDepreciation({
      purchasePrice: 25_000,
      years: 4,
      firstYearDropPct: 0,
      subsequentYearPct: 0,
    });
    expect(r.finalValue).toBe(25_000);
    expect(r.totalDepreciation).toBe(0);
    expect(r.retainedValuePct).toBe(100);
    expect(r.avgAnnualDepreciation).toBe(0);
  });
});

describe("computeCarDepreciation — edge cases", () => {
  it("1-year hold only applies the first-year drop", () => {
    const r = computeCarDepreciation({
      purchasePrice: 50_000,
      years: 1,
      firstYearDropPct: 20,
      subsequentYearPct: 15,
    });
    expect(r.schedule).toHaveLength(1);
    expect(r.finalValue).toBe(40_000); // 50,000 × 0.80
    expect(r.totalDepreciation).toBe(10_000);
    expect(r.retainedValuePct).toBe(80);
    expect(r.avgAnnualDepreciation).toBe(10_000);
  });
});

describe("computeCarDepreciation — validation", () => {
  it("throws RangeError on a non-positive purchase price", () => {
    expect(() => computeCarDepreciation({ purchasePrice: 0, years: 5 })).toThrow(RangeError);
    expect(() => computeCarDepreciation({ purchasePrice: -1_000, years: 5 })).toThrow(RangeError);
  });

  it("throws RangeError when years is out of [1, 30] or non-integer", () => {
    expect(() => computeCarDepreciation({ purchasePrice: 40_000, years: 0 })).toThrow(RangeError);
    expect(() => computeCarDepreciation({ purchasePrice: 40_000, years: 31 })).toThrow(RangeError);
    expect(() => computeCarDepreciation({ purchasePrice: 40_000, years: 5.5 })).toThrow(RangeError);
  });

  it("throws RangeError when a percentage is outside 0–100", () => {
    expect(() =>
      computeCarDepreciation({ purchasePrice: 40_000, years: 5, firstYearDropPct: -5 }),
    ).toThrow(RangeError);
    expect(() =>
      computeCarDepreciation({ purchasePrice: 40_000, years: 5, subsequentYearPct: 150 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeCarDepreciation({ purchasePrice: Number.NaN, years: 5 })).toThrow(
      TypeError,
    );
    expect(() =>
      computeCarDepreciation({ purchasePrice: 40_000, years: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
