import { describe, expect, it } from "vitest";

import {
  DEFAULT_GC_MARKUP_PCT,
  DEFAULT_RENO_BAND_PCT,
  DEFAULT_RENO_CONTINGENCY_PCT,
  computeRenovationBudget,
} from "./renovation-budget";

/**
 * Hand-verified reference scenario — the page default preset, a ~$74k mid-range
 * kitchen-ish reno: 200 sqft × $250/sqft base, 18% GC markup, $1,500 permits,
 * $3,000 design, no temp housing, $2,000 other soft costs, 15% contingency,
 * ±20% band.
 *
 *   baseConstruction = 200 × 250            = 50,000.00
 *   gcMarkup         = 50,000 × 0.18         =  9,000.00
 *   permits                                  =  1,500.00
 *   designFees                               =  3,000.00
 *   tempHousing      = 0 × 0                  =      0.00
 *   otherSoftCosts                           =  2,000.00
 *   contingency      = (50,000 + 9,000) × 0.15 = 59,000 × 0.15 = 8,850.00
 *
 *   total = 50,000 + 9,000 + 1,500 + 3,000 + 0 + 2,000 + 8,850 = 74,350.00
 *   low   = 74,350 × 0.80                     = 59,480.00
 *   high  = 74,350 × 1.20                     = 89,220.00
 *   costPerSqFtAllIn = 74,350 / 200           =    371.75
 */

describe("computeRenovationBudget — reference preset (200sf × $250, 18/15/20)", () => {
  const r = computeRenovationBudget({
    squareFootage: 200,
    costPerSqFt: 250,
    gcMarkupPct: 18,
    permitsCost: 1_500,
    designFees: 3_000,
    tempHousingMonthly: 0,
    tempHousingMonths: 0,
    otherSoftCosts: 2_000,
    contingencyPct: 15,
    bandPct: 20,
  });

  it("computes base construction = sqft × $/sqft", () => {
    expect(r.baseConstruction).toBe(50_000);
  });

  it("computes the GC markup on base construction only", () => {
    expect(r.gcMarkup).toBe(9_000); // 50,000 × 0.18
  });

  it("passes soft costs through unchanged", () => {
    expect(r.permits).toBe(1_500);
    expect(r.designFees).toBe(3_000);
    expect(r.tempHousing).toBe(0);
    expect(r.otherSoftCosts).toBe(2_000);
  });

  it("computes contingency on base construction + GC markup", () => {
    expect(r.contingency).toBe(8_850); // (50,000 + 9,000) × 0.15
  });

  it("sums every category into the total", () => {
    expect(r.total).toBe(74_350);
  });

  it("the line items sum to the total and are ordered", () => {
    expect(r.lineItems.map((li) => li.label)).toEqual([
      "Base construction",
      "General-contractor markup",
      "Permits & inspections",
      "Design & architectural fees",
      "Temporary housing",
      "Other soft costs",
      "Contingency reserve",
    ]);
    const sum = r.lineItems.reduce((acc, li) => acc + li.amount, 0);
    expect(Math.round(sum * 100) / 100).toBe(r.total);
  });

  it("puts a ±20% band around the total", () => {
    expect(r.low).toBe(59_480); // 74,350 × 0.80
    expect(r.high).toBe(89_220); // 74,350 × 1.20
  });

  it("computes the all-in cost per square foot", () => {
    expect(r.costPerSqFtAllIn).toBe(371.75); // 74,350 / 200
  });
});

describe("computeRenovationBudget — whole-house default preset (1500sf × $150)", () => {
  // baseConstruction = 1500 × 150 = 225,000
  // gcMarkup         = 225,000 × 0.18 = 40,500            (default markup)
  // contingency      = (225,000 + 40,500) × 0.15 = 39,825 (default contingency)
  // total            = 225,000 + 40,500 + 39,825 = 305,325
  // low              = 305,325 × 0.80 = 244,260           (default band)
  // high             = 305,325 × 1.20 = 366,390
  // costPerSqFtAllIn = 305,325 / 1500 = 203.55
  const r = computeRenovationBudget({ squareFootage: 1_500, costPerSqFt: 150 });

  it("computes base + markup + contingency with defaults", () => {
    expect(r.baseConstruction).toBe(225_000);
    expect(r.gcMarkup).toBe(40_500);
    expect(r.contingency).toBe(39_825);
    expect(r.total).toBe(305_325);
  });

  it("applies the default ±20% band and all-in $/sqft", () => {
    expect(r.low).toBe(244_260);
    expect(r.high).toBe(366_390);
    expect(r.costPerSqFtAllIn).toBe(203.55);
  });
});

describe("computeRenovationBudget — DIY GC (markup 0)", () => {
  // baseConstruction = 100 × 200 = 20,000
  // gcMarkup         = 0
  // contingency      = (20,000 + 0) × 0.15 = 3,000
  // total            = 20,000 + 0 + 0 + 0 + 0 + 0 + 3,000 = 23,000
  const r = computeRenovationBudget({
    squareFootage: 100,
    costPerSqFt: 200,
    gcMarkupPct: 0,
    contingencyPct: 15,
  });

  it("applies no GC markup", () => {
    expect(r.baseConstruction).toBe(20_000);
    expect(r.gcMarkup).toBe(0);
  });

  it("computes contingency on base only when markup is zero", () => {
    expect(r.contingency).toBe(3_000); // 20,000 × 0.15
  });

  it("totals base + contingency with no other costs", () => {
    expect(r.total).toBe(23_000);
  });
});

describe("computeRenovationBudget — temp housing rate × months", () => {
  // baseConstruction = 50 × 100 = 5,000
  // gcMarkup         = 5,000 × 0.18 = 900   (default markup)
  // tempHousing      = 4,000 × 3 = 12,000
  // contingency      = (5,000 + 900) × 0.15 = 5,900 × 0.15 = 885   (default contingency)
  // total            = 5,000 + 900 + 0 + 0 + 12,000 + 0 + 885 = 18,785
  const r = computeRenovationBudget({
    squareFootage: 50,
    costPerSqFt: 100,
    tempHousingMonthly: 4_000,
    tempHousingMonths: 3,
  });

  it("multiplies the monthly rate by the month count", () => {
    expect(r.tempHousing).toBe(12_000);
  });

  it("uses the documented defaults for markup and contingency when omitted", () => {
    expect(r.gcMarkup).toBe(900); // 5,000 × 0.18
    expect(r.contingency).toBe(885); // 5,900 × 0.15
  });

  it("includes temp housing in the total without marking it up", () => {
    expect(r.total).toBe(18_785);
  });
});

describe("computeRenovationBudget — defaults + band math", () => {
  it("omitting optional fields uses the documented planning defaults", () => {
    const withDefaults = computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250 });
    const explicit = computeRenovationBudget({
      squareFootage: 200,
      costPerSqFt: 250,
      gcMarkupPct: DEFAULT_GC_MARKUP_PCT,
      permitsCost: 0,
      designFees: 0,
      tempHousingMonthly: 0,
      tempHousingMonths: 0,
      otherSoftCosts: 0,
      contingencyPct: DEFAULT_RENO_CONTINGENCY_PCT,
      bandPct: DEFAULT_RENO_BAND_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_GC_MARKUP_PCT).toBe(18);
    expect(DEFAULT_RENO_CONTINGENCY_PCT).toBe(15);
    expect(DEFAULT_RENO_BAND_PCT).toBe(20);
  });

  it("a 0% band collapses low and high onto the total", () => {
    const r = computeRenovationBudget({
      squareFootage: 100,
      costPerSqFt: 100,
      gcMarkupPct: 0,
      contingencyPct: 0,
      bandPct: 0,
    });
    // base 10,000, no markup, no contingency, no soft costs → total 10,000
    expect(r.total).toBe(10_000);
    expect(r.low).toBe(10_000);
    expect(r.high).toBe(10_000);
  });

  it("a wide band widens the low/high range symmetrically", () => {
    const r = computeRenovationBudget({
      squareFootage: 100,
      costPerSqFt: 100,
      gcMarkupPct: 0,
      contingencyPct: 0,
      bandPct: 50,
    });
    expect(r.total).toBe(10_000);
    expect(r.low).toBe(5_000); // 10,000 × 0.50
    expect(r.high).toBe(15_000); // 10,000 × 1.50
  });
});

describe("computeRenovationBudget — zero soft costs", () => {
  // baseConstruction = 300 × 150 = 45,000
  // gcMarkup         = 45,000 × 0.20 = 9,000
  // contingency      = (45,000 + 9,000) × 0.10 = 54,000 × 0.10 = 5,400
  // total            = 45,000 + 9,000 + 5,400 = 59,400
  // costPerSqFtAllIn = 59,400 / 300 = 198
  const r = computeRenovationBudget({
    squareFootage: 300,
    costPerSqFt: 150,
    gcMarkupPct: 20,
    contingencyPct: 10,
    bandPct: 20,
  });

  it("totals only base + markup + contingency when soft costs are zero", () => {
    expect(r.permits).toBe(0);
    expect(r.designFees).toBe(0);
    expect(r.tempHousing).toBe(0);
    expect(r.otherSoftCosts).toBe(0);
    expect(r.total).toBe(59_400);
  });

  it("derives the all-in $/sqft from the total", () => {
    expect(r.costPerSqFtAllIn).toBe(198); // 59,400 / 300
  });
});

describe("computeRenovationBudget — validation", () => {
  it("throws RangeError on non-positive square footage or $/sqft", () => {
    expect(() => computeRenovationBudget({ squareFootage: 0, costPerSqFt: 250 })).toThrow(
      RangeError,
    );
    expect(() => computeRenovationBudget({ squareFootage: 200, costPerSqFt: 0 })).toThrow(
      RangeError,
    );
    expect(() => computeRenovationBudget({ squareFootage: -10, costPerSqFt: 250 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when a percentage is out of range", () => {
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250, gcMarkupPct: 60 }),
    ).toThrow(RangeError);
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250, contingencyPct: -5 }),
    ).toThrow(RangeError);
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250, bandPct: 150 }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative soft cost or a non-integer month count", () => {
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250, permitsCost: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: 250, tempHousingMonths: 2.5 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeRenovationBudget({ squareFootage: Number.NaN, costPerSqFt: 250 }),
    ).toThrow(TypeError);
    expect(() =>
      computeRenovationBudget({ squareFootage: 200, costPerSqFt: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
