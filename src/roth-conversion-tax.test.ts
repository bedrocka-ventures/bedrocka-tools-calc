import { describe, expect, it } from "vitest";

import {
  FEDERAL_BRACKETS_2026_MFJ,
  FEDERAL_BRACKETS_2026_SINGLE,
  FEDERAL_BRACKETS_YEAR,
  computeRothConversionTax,
  taxOn,
} from "./roth-conversion-tax";

/**
 * Hand-checked reference figures use the documented baseline schedules
 * (FEDERAL_BRACKETS_YEAR = 2025; TCJA rates retained under OBBBA):
 *
 * SINGLE: 10% to 11,925 · 12% to 48,475 · 22% to 103,350 · 24% to 197,300 ·
 *         32% to 250,525 · 35% to 626,350 · 37% above
 * MFJ:    10% to 23,850 · 12% to 96,950 · 22% to 206,700 · 24% to 394,600 ·
 *         32% to 501,050 · 35% to 751,600 · 37% above
 */

describe("taxOn — progressive bracket sum (hand-checked)", () => {
  it("single, $60,000 → $8,114.00", () => {
    // 10% × 11,925 = 1,192.50
    // 12% × (48,475 − 11,925 = 36,550) = 4,386.00
    // 22% × (60,000 − 48,475 = 11,525) = 2,535.50
    // total = 8,114.00
    expect(taxOn(60_000, FEDERAL_BRACKETS_2026_SINGLE)).toBeCloseTo(8_114.0, 2);
  });

  it("single, exactly at a bracket boundary ($48,475 → $5,578.50)", () => {
    // 1,192.50 + 4,386.00 = 5,578.50 (top of the 12% band, no 22% yet)
    expect(taxOn(48_475, FEDERAL_BRACKETS_2026_SINGLE)).toBeCloseTo(5_578.5, 2);
  });

  it("mfj, $140,000 → $20,628.00", () => {
    // 10% × 23,850 = 2,385.00
    // 12% × (96,950 − 23,850 = 73,100) = 8,772.00
    // 22% × (140,000 − 96,950 = 43,050) = 9,471.00
    // total = 20,628.00
    expect(taxOn(140_000, FEDERAL_BRACKETS_2026_MFJ)).toBeCloseTo(20_628.0, 2);
  });

  it("zero and negative income owe no tax", () => {
    expect(taxOn(0, FEDERAL_BRACKETS_2026_SINGLE)).toBe(0);
    expect(taxOn(-5_000, FEDERAL_BRACKETS_2026_SINGLE)).toBe(0);
  });
});

describe("computeRothConversionTax — conversion entirely within one bracket", () => {
  // single, income 60,000 (22% band), convert 10,000 fully taxable → after 70,000
  const r = computeRothConversionTax({
    currentTaxableIncome: 60_000,
    conversionAmount: 10_000,
    filingStatus: "single",
  });

  it("taxes the whole conversion at the single bracket's rate", () => {
    expect(r.taxableConversion).toBe(10_000);
    expect(r.federalTaxOnConversion).toBe(2_200); // 22% × 10,000
    expect(r.afterConversionTaxableIncome).toBe(70_000);
  });

  it("marginal == effective == the single bracket rate (22%)", () => {
    expect(r.marginalRatePct).toBe(22);
    expect(r.effectiveFederalRatePct).toBe(22);
  });

  it("one bracket span covering the full taxable conversion", () => {
    expect(r.bracketSpans).toHaveLength(1);
    expect(r.bracketSpans[0]).toEqual({
      rate: 0.22,
      amountInBracket: 10_000,
      taxInBracket: 2_200,
    });
  });
});

describe("computeRothConversionTax — conversion spanning two brackets", () => {
  // single, income 40,000 (12% band), convert 20,000 fully taxable → after 60,000
  const r = computeRothConversionTax({
    currentTaxableIncome: 40_000,
    conversionAmount: 20_000,
    filingStatus: "single",
  });

  it("incremental federal tax = tax(after) − tax(before)", () => {
    // tax(40,000) = 4,561.50 · tax(60,000) = 8,114.00 → 3,552.50
    expect(r.federalTaxOnConversion).toBe(3_552.5);
  });

  it("marginal is the HIGHER bracket (22%), effective lands between 12 and 22", () => {
    expect(r.marginalRatePct).toBe(22);
    // 3,552.50 / 20,000 × 100 = 17.7625 → 17.76
    expect(r.effectiveFederalRatePct).toBe(17.76);
    expect(r.effectiveFederalRatePct).toBeGreaterThan(12);
    expect(r.effectiveFederalRatePct).toBeLessThan(22);
  });

  it("bracket spans split across the 12% and 22% bands", () => {
    expect(r.bracketSpans).toHaveLength(2);
    // 40,000 → 48,475 = 8,475 @ 12% = 1,017.00
    expect(r.bracketSpans[0]).toEqual({
      rate: 0.12,
      amountInBracket: 8_475,
      taxInBracket: 1_017,
    });
    // 48,475 → 60,000 = 11,525 @ 22% = 2,535.50
    expect(r.bracketSpans[1]).toEqual({
      rate: 0.22,
      amountInBracket: 11_525,
      taxInBracket: 2_535.5,
    });
  });

  it("bracketSpans amounts sum to taxableConversion; tax sums to federalTaxOnConversion", () => {
    const dollars = r.bracketSpans.reduce((s, b) => s + b.amountInBracket, 0);
    const tax = r.bracketSpans.reduce((s, b) => s + b.taxInBracket, 0);
    expect(dollars).toBeCloseTo(r.taxableConversion, 2);
    expect(tax).toBeCloseTo(r.federalTaxOnConversion, 2);
  });
});

describe("computeRothConversionTax — taxableConversionFraction < 1", () => {
  // single, income 40,000, convert 20,000 but only half taxable → taxable 10,000, after 50,000
  const partial = computeRothConversionTax({
    currentTaxableIncome: 40_000,
    conversionAmount: 20_000,
    taxableConversionFraction: 0.5,
    filingStatus: "single",
  });

  it("reduces the taxable amount and the resulting tax", () => {
    expect(partial.taxableConversion).toBe(10_000);
    expect(partial.afterConversionTaxableIncome).toBe(50_000);
    // tax(50,000) = 5,914.00 · tax(40,000) = 4,561.50 → 1,352.50
    expect(partial.federalTaxOnConversion).toBe(1_352.5);
  });

  it("fraction = 1.0 is the default (fully taxable)", () => {
    const full = computeRothConversionTax({
      currentTaxableIncome: 40_000,
      conversionAmount: 20_000,
      filingStatus: "single",
    });
    expect(full.taxableConversion).toBe(20_000);
    // a half-taxable conversion is taxed strictly less than a fully-taxable one
    expect(partial.federalTaxOnConversion).toBeLessThan(full.federalTaxOnConversion);
  });

  it("spans still sum to the (reduced) taxable conversion", () => {
    const dollars = partial.bracketSpans.reduce((s, b) => s + b.amountInBracket, 0);
    expect(dollars).toBeCloseTo(partial.taxableConversion, 2);
  });
});

describe("computeRothConversionTax — state tax overlay (default MFJ preset)", () => {
  // mfj, income 90,000, convert 50,000 fully taxable, state 5% → after 140,000
  const r = computeRothConversionTax({
    currentTaxableIncome: 90_000,
    conversionAmount: 50_000,
    filingStatus: "mfj",
    stateTaxRatePct: 5,
  });

  it("federal tax stacks the conversion on top of existing income", () => {
    // tax(140,000) − tax(90,000) = 20,628.00 − 10,323.00 = 10,305.00
    expect(r.federalTaxOnConversion).toBe(10_305);
  });

  it("state tax is a flat overlay on the taxable conversion", () => {
    expect(r.stateTax).toBe(2_500); // 50,000 × 5%
    expect(r.totalTax).toBe(12_805); // 10,305 + 2,500
  });

  it("reports both effective rates (federal-only and total)", () => {
    expect(r.marginalRatePct).toBe(22);
    expect(r.effectiveFederalRatePct).toBe(20.61); // 10,305 / 50,000
    expect(r.totalEffectiveRatePct).toBe(25.61); // 12,805 / 50,000
  });

  it("zero state rate is the default (no state overlay)", () => {
    const noState = computeRothConversionTax({
      currentTaxableIncome: 90_000,
      conversionAmount: 50_000,
      filingStatus: "mfj",
    });
    expect(noState.stateTax).toBe(0);
    expect(noState.totalTax).toBe(noState.federalTaxOnConversion);
  });
});

describe("computeRothConversionTax — MFJ vs single differ", () => {
  const base = { currentTaxableIncome: 90_000, conversionAmount: 50_000 } as const;
  const single = computeRothConversionTax({ ...base, filingStatus: "single" });
  const mfj = computeRothConversionTax({ ...base, filingStatus: "mfj" });

  it("same inputs produce more federal tax for single filers (narrower bands)", () => {
    // single: tax(140,000) − tax(90,000) = 26,447.00 − 14,714.00 = 11,733.00
    expect(single.federalTaxOnConversion).toBe(11_733);
    expect(mfj.federalTaxOnConversion).toBe(10_305);
    expect(single.federalTaxOnConversion).toBeGreaterThan(mfj.federalTaxOnConversion);
  });

  it("single's conversion reaches the 24% bracket; MFJ tops out at 22%", () => {
    expect(single.marginalRatePct).toBe(24);
    expect(mfj.marginalRatePct).toBe(22);
  });
});

describe("computeRothConversionTax — marginal rate identification", () => {
  it("a conversion that stays inside the top bracket is taxed at 37%", () => {
    const r = computeRothConversionTax({
      currentTaxableIncome: 700_000, // above the single 37% threshold (626,350)
      conversionAmount: 50_000,
      filingStatus: "single",
    });
    expect(r.marginalRatePct).toBe(37);
    expect(r.federalTaxOnConversion).toBe(18_500); // 37% × 50,000
    expect(r.effectiveFederalRatePct).toBe(37);
    expect(r.bracketSpans).toHaveLength(1);
    expect(r.bracketSpans[0]!.rate).toBe(0.37);
  });
});

describe("computeRothConversionTax — custom brackets override", () => {
  it("accepts a user-supplied schedule (flat 20% example)", () => {
    const r = computeRothConversionTax({
      currentTaxableIncome: 50_000,
      conversionAmount: 30_000,
      filingStatus: "single",
      brackets: [{ rate: 0.2, upTo: null }],
    });
    expect(r.federalTaxOnConversion).toBe(6_000); // 20% × 30,000
    expect(r.marginalRatePct).toBe(20);
  });
});

describe("computeRothConversionTax — documented constants", () => {
  it("baseline year is stamped and the schedules use the seven TCJA rates", () => {
    expect(FEDERAL_BRACKETS_YEAR).toBe(2025);
    const rates = FEDERAL_BRACKETS_2026_SINGLE.map((b) => b.rate);
    expect(rates).toEqual([0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37]);
    // both schedules end with an open-ended top bracket
    expect(FEDERAL_BRACKETS_2026_SINGLE.at(-1)!.upTo).toBeNull();
    expect(FEDERAL_BRACKETS_2026_MFJ.at(-1)!.upTo).toBeNull();
  });
});

describe("computeRothConversionTax — validation", () => {
  it("throws RangeError on a non-positive conversion amount", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: 50_000,
        conversionAmount: 0,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative current income", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: -1,
        conversionAmount: 10_000,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when taxableConversionFraction is outside 0..1", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: 50_000,
        conversionAmount: 10_000,
        taxableConversionFraction: 1.5,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when stateTaxRatePct is outside 0..15", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: 50_000,
        conversionAmount: 10_000,
        filingStatus: "single",
        stateTaxRatePct: 20,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an unrecognized filing status", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: 50_000,
        conversionAmount: 10_000,
        // @ts-expect-error — intentionally invalid for the runtime guard
        filingStatus: "hoh",
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: Number.NaN,
        conversionAmount: 10_000,
        filingStatus: "single",
      }),
    ).toThrow(TypeError);
  });

  it("throws RangeError on a malformed custom bracket schedule (no open top)", () => {
    expect(() =>
      computeRothConversionTax({
        currentTaxableIncome: 50_000,
        conversionAmount: 10_000,
        filingStatus: "single",
        brackets: [{ rate: 0.2, upTo: 100_000 }],
      }),
    ).toThrow(RangeError);
  });
});
