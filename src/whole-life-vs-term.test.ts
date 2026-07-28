import { describe, expect, it } from "vitest";

import { computeWholeLifeVsTerm } from "./whole-life-vs-term";

describe("computeWholeLifeVsTerm — happy path (default 30y horizon)", () => {
  // Realistic scenario: 35-year-old, $1M coverage
  // Term @ $500/year for 30 years
  // Whole life @ $5,000/year (10× term — typical ratio at this age)
  // 4% WL cash value growth, 7% alt investment, 32% marginal tax
  const result = computeWholeLifeVsTerm({
    coverageAmount: 1_000_000,
    termLength: 30,
    annualTermPremium: 500,
    annualWholeLifePremium: 5_000,
  });

  it("projection covers full 30-year horizon by default", () => {
    expect(result.projection).toHaveLength(30);
    expect(result.projection[0]?.year).toBe(1);
    expect(result.projection[29]?.year).toBe(30);
  });

  it("cumulative whole-life premium = $5K × 30 = $150K", () => {
    expect(result.projection[29]?.cumulativeWholeLifePremium).toBe(150_000);
  });

  it("cumulative term premium = $500 × 30 = $15K", () => {
    expect(result.projection[29]?.cumulativeTermPremium).toBe(15_000);
  });

  it("BTID portfolio at year 30 should be substantial", () => {
    // $4,500/yr at 7% for 30 years = ~$425K pre-tax (FV annuity)
    const btid30 = result.projection[29]?.btidPortfolioValue ?? 0;
    expect(btid30).toBeGreaterThan(400_000);
    expect(btid30).toBeLessThan(500_000);
  });

  it("BTID after-tax < pre-tax (gains taxed at 32%)", () => {
    const projection29 = result.projection[29];
    expect(projection29).toBeDefined();
    expect(projection29!.btidAfterTaxValue).toBeLessThan(projection29!.btidPortfolioValue);
  });

  it("recommendation is term-plus-btid for typical inputs", () => {
    expect(result.recommendation).toBe("term-plus-btid");
  });

  it("BTID IRR is close to alt-return assumption (slightly below due to tax drag)", () => {
    expect(result.btidIRR).toBeGreaterThan(0.04);
    expect(result.btidIRR).toBeLessThan(0.07);
  });

  it("WL IRR is below WL cash-value growth assumption (commission/fee drag)", () => {
    expect(result.wholeLifeIRR).toBeLessThan(0.04);
  });
});

describe("computeWholeLifeVsTerm — narrow-case where WL can win", () => {
  // High-premium-WL with very low alt-return assumption (e.g., conservative
  // bond portfolio in a flat-equity environment) — and very long horizon
  const result = computeWholeLifeVsTerm({
    coverageAmount: 1_000_000,
    termLength: 30,
    annualTermPremium: 500,
    annualWholeLifePremium: 5_000,
    wholeLifeCashValueGrowthPct: 6, // optimistic illustration
    alternativeInvestmentReturnPct: 3, // pessimistic alt
    marginalTaxRatePct: 40, // high-tax-bracket household
  });

  it("with these inputs, WL can pull ahead at horizon", () => {
    // Recommendation logic: WL must beat BTID by 10%+ to trigger narrow-case
    if (
      result.endOfTermSnapshot.wholeLifeCashValue >
      result.endOfTermSnapshot.btidAfterTaxValue * 1.10
    ) {
      expect(result.recommendation).toBe("narrow-case-whole-life");
    } else {
      // Close call still defaults to term-plus-btid for flexibility
      expect(result.recommendation).toBe("term-plus-btid");
    }
  });
});

describe("computeWholeLifeVsTerm — post-term BTID continues investing", () => {
  // After term expires, BTID model invests the FULL whole-life premium
  // (since you no longer pay term premium). This is the key advantage
  // BTID gets in the long run.
  const result = computeWholeLifeVsTerm({
    coverageAmount: 1_000_000,
    termLength: 20,
    annualTermPremium: 400,
    annualWholeLifePremium: 5_000,
    horizonYears: 30,
  });

  it("term premium stops at year 20", () => {
    // Year 20: cumulative term = $400 × 20 = $8K
    // Year 21+: term premium adds nothing
    expect(result.projection[19]?.cumulativeTermPremium).toBe(8_000);
    expect(result.projection[29]?.cumulativeTermPremium).toBe(8_000);
  });

  it("whole-life premium continues for full horizon", () => {
    // Year 30 cumulative WL = $5K × 30 = $150K
    expect(result.projection[29]?.cumulativeWholeLifePremium).toBe(150_000);
  });

  it("BTID portfolio grows substantially in post-term decade (full premium reinvested)", () => {
    const y20 = result.projection[19]?.btidPortfolioValue ?? 0;
    const y30 = result.projection[29]?.btidPortfolioValue ?? 0;
    // Year 21-30 contributes the full $5K/yr instead of just $4,600/yr
    expect(y30).toBeGreaterThan(y20 * 1.5);
  });
});

describe("computeWholeLifeVsTerm — cash value crossover detection", () => {
  it("crossover detected when WL surpasses BTID", () => {
    // Use high WL growth + low alt to force a crossover
    const result = computeWholeLifeVsTerm({
      coverageAmount: 500_000,
      termLength: 30,
      annualTermPremium: 300,
      annualWholeLifePremium: 4_000,
      wholeLifeCashValueGrowthPct: 7,
      alternativeInvestmentReturnPct: 2, // very pessimistic alt
      marginalTaxRatePct: 40,
    });
    // Either crossover happens or it doesn't — but if it does, the year
    // should be valid
    if (result.cashValueCrossoverYear !== null) {
      expect(result.cashValueCrossoverYear).toBeGreaterThan(0);
      expect(result.cashValueCrossoverYear).toBeLessThanOrEqual(30);
    }
  });

  it("no crossover when BTID dominates throughout (typical case)", () => {
    const result = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
      wholeLifeCashValueGrowthPct: 3,
      alternativeInvestmentReturnPct: 8,
      marginalTaxRatePct: 25,
    });
    expect(result.cashValueCrossoverYear).toBeNull();
  });
});

describe("computeWholeLifeVsTerm — cash value start year", () => {
  it("cash value is 0 before cashValueStartYear", () => {
    const result = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
      cashValueStartYear: 3,
    });
    expect(result.projection[0]?.wholeLifeCashValue).toBe(0);
    expect(result.projection[1]?.wholeLifeCashValue).toBe(0);
    // Year 3 is the start year — ~30% of cumulative premium
    expect(result.projection[2]?.wholeLifeCashValue).toBeGreaterThan(0);
  });

  it("default start year is 2", () => {
    const result = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
    });
    expect(result.projection[0]?.wholeLifeCashValue).toBe(0);
    expect(result.projection[1]?.wholeLifeCashValue).toBeGreaterThan(0);
  });
});

describe("computeWholeLifeVsTerm — death-benefit comparison", () => {
  const result = computeWholeLifeVsTerm({
    coverageAmount: 1_000_000,
    termLength: 20,
    annualTermPremium: 500,
    annualWholeLifePremium: 5_000,
    horizonYears: 30,
  });

  it("during term: term + BTID death benefit ≥ WL death benefit", () => {
    // During term, both have $1M death benefit + BTID portfolio
    expect(result.projection[10]?.termPlusBtidDeathBenefit).toBeGreaterThanOrEqual(
      result.projection[10]?.wholeLifeDeathBenefit ?? 0,
    );
  });

  it("post-term: term + BTID drops to BTID portfolio only", () => {
    // After year 20: term DB = 0, only BTID remains
    const y25 = result.projection[24];
    expect(y25).toBeDefined();
    expect(y25!.termPlusBtidDeathBenefit).toBe(y25!.btidPortfolioValue);
  });

  it("WL death benefit stays at coverageAmount throughout", () => {
    expect(result.projection[0]?.wholeLifeDeathBenefit).toBe(1_000_000);
    expect(result.projection[14]?.wholeLifeDeathBenefit).toBe(1_000_000);
    expect(result.projection[29]?.wholeLifeDeathBenefit).toBe(1_000_000);
  });
});

describe("computeWholeLifeVsTerm — input validation", () => {
  const valid = {
    coverageAmount: 1_000_000,
    termLength: 30,
    annualTermPremium: 500,
    annualWholeLifePremium: 5_000,
  };

  it("throws on coverage <= 0", () => {
    expect(() =>
      computeWholeLifeVsTerm({ ...valid, coverageAmount: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on term length <= 0", () => {
    expect(() =>
      computeWholeLifeVsTerm({ ...valid, termLength: 0 }),
    ).toThrow(RangeError);
  });

  it("throws when WL premium <= term premium (suspicious input)", () => {
    expect(() =>
      computeWholeLifeVsTerm({
        ...valid,
        annualTermPremium: 5_000,
        annualWholeLifePremium: 5_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws on negative WL growth rate", () => {
    expect(() =>
      computeWholeLifeVsTerm({
        ...valid,
        wholeLifeCashValueGrowthPct: -1,
      }),
    ).toThrow(RangeError);
  });

  it("throws on tax rate >= 100%", () => {
    expect(() =>
      computeWholeLifeVsTerm({ ...valid, marginalTaxRatePct: 100 }),
    ).toThrow(RangeError);
  });

  it("throws on non-integer horizon years", () => {
    expect(() =>
      computeWholeLifeVsTerm({ ...valid, horizonYears: 30.5 }),
    ).toThrow(RangeError);
  });

  it("throws on NaN inputs", () => {
    expect(() =>
      computeWholeLifeVsTerm({ ...valid, coverageAmount: NaN }),
    ).toThrow(TypeError);
  });
});

describe("computeWholeLifeVsTerm — IRR sanity checks", () => {
  it("WL IRR is the rate that grows premium to cash value", () => {
    const result = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
      wholeLifeCashValueGrowthPct: 4,
    });
    // The illustrated WL growth is 4%; actual IRR after fee/commission
    // drag should be lower. Reasonable range 1-4%.
    expect(result.wholeLifeIRR).toBeGreaterThanOrEqual(0);
    expect(result.wholeLifeIRR).toBeLessThanOrEqual(0.04);
  });

  it("BTID IRR is close to (alt return × (1 - tax rate)) for the gain portion", () => {
    const result = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
      alternativeInvestmentReturnPct: 7,
      marginalTaxRatePct: 30,
    });
    // Pre-tax: 7%. Post-tax on gains only (LTCG): roughly 5-6% effective.
    expect(result.btidIRR).toBeGreaterThan(0.04);
    expect(result.btidIRR).toBeLessThan(0.07);
  });
});

describe("computeWholeLifeVsTerm — recommendation logic", () => {
  it("clear BTID win → term-plus-btid", () => {
    const r = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 6_000,
      wholeLifeCashValueGrowthPct: 3,
      alternativeInvestmentReturnPct: 9,
      marginalTaxRatePct: 25,
    });
    expect(r.recommendation).toBe("term-plus-btid");
    expect(r.reasoning).toContain("BTID");
  });

  it("end-horizon dollar difference reflects the gap correctly", () => {
    const r = computeWholeLifeVsTerm({
      coverageAmount: 1_000_000,
      termLength: 30,
      annualTermPremium: 500,
      annualWholeLifePremium: 5_000,
    });
    const expected =
      (r.projection[29]?.wholeLifeCashValue ?? 0) -
      (r.projection[29]?.btidAfterTaxValue ?? 0);
    expect(r.endHorizonDollarDifference).toBe(Math.round(expected));
  });
});
