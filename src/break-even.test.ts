import { describe, it, expect } from "vitest";
import { computeBreakEven } from "./break-even";

describe("computeBreakEven — textbook example", () => {
  it("$60K fixed / $100 price / $40 variable cost → 1,000 units, $100K revenue", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.breakEvenUnits).toBe(1_000);
    expect(r.breakEvenRevenue).toBe(100_000);
    expect(r.contributionMargin).toBe(60);
    expect(r.contributionMarginRatio).toBe(0.6);
    expect(r.classification).toBe("standard");
  });

  it("Garrison Ch. 5 example: $35K fixed / $250 price / $150 VC → 350 units, $87.5K revenue", () => {
    const r = computeBreakEven({
      fixedCosts: 35_000,
      pricePerUnit: 250,
      variableCostPerUnit: 150,
    });
    expect(r.breakEvenUnits).toBe(350);
    expect(r.breakEvenRevenue).toBe(87_500);
    expect(r.contributionMargin).toBe(100);
    expect(r.contributionMarginRatio).toBe(0.4);
  });

  it("service business: $20K monthly overhead / $5K avg engagement / $1.5K direct cost → ~5.71 engagements", () => {
    const r = computeBreakEven({
      fixedCosts: 20_000,
      pricePerUnit: 5_000,
      variableCostPerUnit: 1_500,
    });
    expect(r.breakEvenUnits).toBeCloseTo(5.7143, 3);
    expect(r.breakEvenRevenue).toBeCloseTo(28_571.43, 1);
    expect(r.contributionMargin).toBe(3_500);
  });
});

describe("computeBreakEven — margin of safety", () => {
  it("expected 1,500 units vs break-even 1,000 → 500 unit cushion, 33.33%", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
      expectedSalesUnits: 1_500,
    });
    expect(r.marginOfSafetyUnits).toBe(500);
    expect(r.marginOfSafetyRevenue).toBe(50_000);
    expect(r.marginOfSafetyPercentage).toBeCloseTo(0.3333, 3);
    expect(r.profitAtExpectedSales).toBe(30_000);
  });

  it("expected sales below break-even → negative margin of safety + negative profit", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
      expectedSalesUnits: 800,
    });
    expect(r.marginOfSafetyUnits).toBe(-200);
    expect(r.marginOfSafetyPercentage).toBeCloseTo(-0.25, 3);
    expect(r.profitAtExpectedSales).toBe(-12_000);
  });

  it("expected sales = 0 → marginOfSafetyPercentage is null (avoid divide-by-zero)", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
      expectedSalesUnits: 0,
    });
    expect(r.marginOfSafetyPercentage).toBeNull();
    // Profit at 0 sales = -fixed costs.
    expect(r.profitAtExpectedSales).toBe(-60_000);
  });

  it("no expected sales provided → all margin-of-safety fields null", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.marginOfSafetyUnits).toBeNull();
    expect(r.marginOfSafetyPercentage).toBeNull();
    expect(r.profitAtExpectedSales).toBeNull();
  });
});

describe("computeBreakEven — edge cases", () => {
  it("variable cost > price → unprofitable-at-any-volume + Infinity break-even", () => {
    const r = computeBreakEven({
      fixedCosts: 10_000,
      pricePerUnit: 50,
      variableCostPerUnit: 80,
    });
    expect(r.classification).toBe("unprofitable-at-any-volume");
    expect(r.breakEvenUnits).toBe(Infinity);
    expect(r.breakEvenRevenue).toBe(Infinity);
    expect(r.contributionMargin).toBe(-30);
  });

  it("variable cost = price → unprofitable-at-any-volume (zero contribution)", () => {
    const r = computeBreakEven({
      fixedCosts: 10_000,
      pricePerUnit: 50,
      variableCostPerUnit: 50,
    });
    expect(r.classification).toBe("unprofitable-at-any-volume");
    expect(r.breakEvenUnits).toBe(Infinity);
    expect(r.contributionMargin).toBe(0);
  });

  it("fixed costs = 0 → no-fixed-costs classification, break-even at 0 units", () => {
    const r = computeBreakEven({
      fixedCosts: 0,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.classification).toBe("no-fixed-costs");
    expect(r.breakEvenUnits).toBe(0);
    expect(r.breakEvenRevenue).toBe(0);
  });

  it("variable cost = 0 → contribution margin equals price (100% CM ratio)", () => {
    const r = computeBreakEven({
      fixedCosts: 50_000,
      pricePerUnit: 100,
      variableCostPerUnit: 0,
    });
    expect(r.contributionMargin).toBe(100);
    expect(r.contributionMarginRatio).toBe(1);
    expect(r.breakEvenUnits).toBe(500);
  });

  it("unprofitable + expected sales → margin of safety is -Infinity", () => {
    const r = computeBreakEven({
      fixedCosts: 10_000,
      pricePerUnit: 50,
      variableCostPerUnit: 80,
      expectedSalesUnits: 100,
    });
    expect(r.marginOfSafetyUnits).toBe(-Infinity);
    expect(r.marginOfSafetyPercentage).toBe(-Infinity);
    // Profit is still computable: 100 × (-30) − 10K = -13K.
    expect(r.profitAtExpectedSales).toBe(-13_000);
  });
});

describe("computeBreakEven — volume projection", () => {
  it("returns 9 rows at 0% / 25% / 50% / 75% / 100% / 125% / 150% / 175% / 200% of break-even", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.volumeProjection).toHaveLength(9);
    expect(r.volumeProjection[0]?.units).toBe(0);
    expect(r.volumeProjection[4]?.units).toBe(1_000); // 100% of break-even
    expect(r.volumeProjection[8]?.units).toBe(2_000); // 200% of break-even
  });

  it("profit at 100% of break-even is zero (within rounding)", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.volumeProjection[4]?.profit).toBe(0);
  });

  it("profit at 0 units = -fixedCosts", () => {
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.volumeProjection[0]?.profit).toBe(-60_000);
    expect(r.volumeProjection[0]?.revenue).toBe(0);
    expect(r.volumeProjection[0]?.totalCosts).toBe(60_000);
  });

  it("profit at 200% of break-even equals fixedCosts (the doubling effect)", () => {
    // At 2× break-even, contribution covers fixed costs once over → that excess is profit.
    const r = computeBreakEven({
      fixedCosts: 60_000,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
    });
    expect(r.volumeProjection[8]?.profit).toBe(60_000);
  });

  it("zero-fixed-costs case projects against expected sales (or fallback)", () => {
    const r = computeBreakEven({
      fixedCosts: 0,
      pricePerUnit: 100,
      variableCostPerUnit: 40,
      expectedSalesUnits: 500,
    });
    // Anchor falls back to expectedSales when break-even is 0.
    expect(r.volumeProjection[4]?.units).toBe(500);
  });
});

describe("computeBreakEven — validation", () => {
  it("negative fixed costs throws RangeError", () => {
    expect(() =>
      computeBreakEven({
        fixedCosts: -1,
        pricePerUnit: 100,
        variableCostPerUnit: 40,
      }),
    ).toThrow(RangeError);
  });

  it("zero price throws RangeError", () => {
    expect(() =>
      computeBreakEven({
        fixedCosts: 60_000,
        pricePerUnit: 0,
        variableCostPerUnit: 40,
      }),
    ).toThrow(RangeError);
  });

  it("negative variable cost throws RangeError", () => {
    expect(() =>
      computeBreakEven({
        fixedCosts: 60_000,
        pricePerUnit: 100,
        variableCostPerUnit: -10,
      }),
    ).toThrow(RangeError);
  });

  it("NaN fixed cost throws TypeError", () => {
    expect(() =>
      computeBreakEven({
        fixedCosts: Number.NaN,
        pricePerUnit: 100,
        variableCostPerUnit: 40,
      }),
    ).toThrow(TypeError);
  });

  it("Infinity price throws TypeError", () => {
    expect(() =>
      computeBreakEven({
        fixedCosts: 60_000,
        pricePerUnit: Number.POSITIVE_INFINITY,
        variableCostPerUnit: 40,
      }),
    ).toThrow(TypeError);
  });
});
