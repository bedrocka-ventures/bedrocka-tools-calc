import { describe, expect, it } from "vitest";

import {
  computeTermLifeCoverageNeed,
  presentValueOfAnnuity,
} from "./term-life-coverage-need";

describe("presentValueOfAnnuity (closed-form check)", () => {
  it("computes PV of $105K/yr for 30 years at 4% (matches article example)", () => {
    // C × (1 − 1.04^-30) / 0.04
    // 1.04^30 ≈ 3.243397...; 1/3.243397 ≈ 0.308319...; (1 − 0.308319)/0.04 ≈ 17.292033
    // 105000 × 17.292033 ≈ 1,815,663
    const pv = presentValueOfAnnuity(105_000, 0.04, 30);
    expect(pv).toBeGreaterThan(1_810_000);
    expect(pv).toBeLessThan(1_820_000);
  });

  it("collapses to C × n when rate = 0", () => {
    expect(presentValueOfAnnuity(50_000, 0, 20)).toBe(1_000_000);
  });

  it("returns 0 for zero cashflow", () => {
    expect(presentValueOfAnnuity(0, 0.04, 30)).toBe(0);
  });

  it("returns 0 for zero or negative periods", () => {
    expect(presentValueOfAnnuity(100_000, 0.04, 0)).toBe(0);
    expect(presentValueOfAnnuity(100_000, 0.04, -5)).toBe(0);
  });
});

describe("computeTermLifeCoverageNeed — happy path (article example)", () => {
  // 35-year-old earning $150K, $30K non-mortgage debt, $400K mortgage,
  // $100K education funding (2 kids × $50K), $200K existing assets.
  // 30-year working horizon, 4% real discount, 30% self-consumption.
  const result = computeTermLifeCoverageNeed({
    annualIncome: 150_000,
    replacementYears: 10,
    debt: 30_000,
    mortgage: 400_000,
    educationFundingPerChild: 50_000,
    numChildren: 2,
    existingAssets: 200_000,
  });

  it("DIME = $30K + $1.5M + $400K + $100K = $2.03M", () => {
    expect(result.dime).toBe(2_030_000);
  });

  it("DIME net of $200K assets = $1.83M", () => {
    expect(result.dimeNetOfAssets).toBe(1_830_000);
  });

  it("10× income = $1.5M", () => {
    expect(result.incomeMultiplierAmount).toBe(1_500_000);
  });

  it("HLV (gross) ≈ $1.815M (matches the article's stated figure)", () => {
    // 150_000 × 0.7 = 105_000 annual replacement income
    // PV at 4%, 30y ≈ 1,815,663
    expect(result.humanLifeValue).toBeGreaterThan(1_810_000);
    expect(result.humanLifeValue).toBeLessThan(1_820_000);
  });

  it("HLV net of assets ≈ $1.615M (no surviving-spouse income)", () => {
    expect(result.humanLifeValueNetOfNeed).toBeGreaterThan(1_610_000);
    expect(result.humanLifeValueNetOfNeed).toBeLessThan(1_620_000);
  });

  it("recommends DIME-net here ($1.83M > HLV-net $1.62M)", () => {
    expect(result.recommendedAmount).toBe(result.dimeNetOfAssets);
    expect(result.recommendedReasoning).toContain("DIME-net");
  });

  it("exposes DIME components for transparency", () => {
    expect(result.components.debt).toBe(30_000);
    expect(result.components.incomeReplacement).toBe(1_500_000);
    expect(result.components.mortgage).toBe(400_000);
    expect(result.components.education).toBe(100_000);
  });

  it("computes a non-trivial spread", () => {
    expect(result.spreadFraction).toBeGreaterThan(0);
    expect(result.spreadFraction).toBeLessThan(1);
  });
});

describe("computeTermLifeCoverageNeed — younger, longer horizon (HLV dominates)", () => {
  // 28-year-old, $200K income, no kids, $20K debt, no mortgage, $50K assets,
  // 35-year horizon at 4% real, 25% self-consumption.
  // HLV with replacement income $200K × 0.75 = $150K, 35y, 4%:
  //   1.04^35 ≈ 3.946; (1 − 1/3.946)/0.04 ≈ (1 − 0.2534)/0.04 ≈ 18.665
  //   PV ≈ 150_000 × 18.665 ≈ $2,799,750
  // HLV-net = $2,799,750 − $50K = $2,749,750
  // DIME = $20K + ($200K × 10) + 0 + 0 = $2,020,000
  // DIME-net = $2,020,000 − $50K = $1,970,000
  // 10× = $2,000,000
  // → HLV-net dominates; recommendation should pick HLV-net
  const result = computeTermLifeCoverageNeed({
    annualIncome: 200_000,
    replacementYears: 10,
    debt: 20_000,
    mortgage: 0,
    educationFundingPerChild: 0,
    numChildren: 0,
    existingAssets: 50_000,
    selfConsumptionRatePct: 25,
    remainingWorkingYears: 35,
  });

  it("HLV-net > DIME-net, so HLV-net is recommended", () => {
    expect(result.humanLifeValueNetOfNeed).toBeGreaterThan(result.dimeNetOfAssets);
    expect(result.recommendedAmount).toBe(result.humanLifeValueNetOfNeed);
    expect(result.recommendedReasoning).toContain("HLV-based");
  });

  it("HLV-net is in the expected $2.74M–$2.76M range", () => {
    expect(result.humanLifeValueNetOfNeed).toBeGreaterThan(2_740_000);
    expect(result.humanLifeValueNetOfNeed).toBeLessThan(2_760_000);
  });
});

describe("computeTermLifeCoverageNeed — surviving spouse income reduces HLV-net", () => {
  // Same as article example but with $80K surviving-spouse income.
  // Spouse PV at $80K, 30y, 4% = 80_000 × 17.292 ≈ $1,383,360
  // HLV-net = $1,815,663 − $200K − $1,383,360 ≈ $232,303
  const result = computeTermLifeCoverageNeed({
    annualIncome: 150_000,
    replacementYears: 10,
    debt: 30_000,
    mortgage: 400_000,
    educationFundingPerChild: 50_000,
    numChildren: 2,
    existingAssets: 200_000,
    survivingSpouseAnnualIncome: 80_000,
  });

  it("surviving-spouse PV is computed at the same horizon", () => {
    expect(result.hlvDetails.survivingSpousePresentValue).toBeGreaterThan(1_380_000);
    expect(result.hlvDetails.survivingSpousePresentValue).toBeLessThan(1_390_000);
  });

  it("HLV-net is correspondingly small", () => {
    expect(result.humanLifeValueNetOfNeed).toBeGreaterThan(225_000);
    expect(result.humanLifeValueNetOfNeed).toBeLessThan(240_000);
  });

  it("DIME-net is the dominant recommendation here", () => {
    expect(result.recommendedAmount).toBe(result.dimeNetOfAssets);
  });
});

describe("computeTermLifeCoverageNeed — assets exceed both methods (edge case)", () => {
  // Modest income, no obligations, large existing assets — both DIME-net
  // and HLV-net floor at zero.
  const result = computeTermLifeCoverageNeed({
    annualIncome: 50_000,
    replacementYears: 10,
    debt: 0,
    mortgage: 0,
    educationFundingPerChild: 0,
    numChildren: 0,
    existingAssets: 5_000_000,
    remainingWorkingYears: 10,
  });

  it("DIME-net = 0", () => {
    expect(result.dimeNetOfAssets).toBe(0);
  });

  it("HLV-net = 0 (assets exceed gross HLV)", () => {
    expect(result.humanLifeValueNetOfNeed).toBe(0);
  });

  it("recommendedAmount = 0 with transitional-period reasoning", () => {
    expect(result.recommendedAmount).toBe(0);
    expect(result.recommendedReasoning).toContain("transitional");
  });
});

describe("computeTermLifeCoverageNeed — discount-rate sensitivity", () => {
  // Same income/horizon, vary the discount rate. Higher rate → lower HLV.
  const base = {
    annualIncome: 150_000,
    replacementYears: 10,
    debt: 0,
    mortgage: 0,
    educationFundingPerChild: 0,
    numChildren: 0,
    existingAssets: 0,
    remainingWorkingYears: 30,
  };

  it("HLV at 3% > HLV at 4% > HLV at 5%", () => {
    const hlv3 = computeTermLifeCoverageNeed({
      ...base,
      realDiscountRatePct: 3,
    }).humanLifeValue;
    const hlv4 = computeTermLifeCoverageNeed({
      ...base,
      realDiscountRatePct: 4,
    }).humanLifeValue;
    const hlv5 = computeTermLifeCoverageNeed({
      ...base,
      realDiscountRatePct: 5,
    }).humanLifeValue;
    expect(hlv3).toBeGreaterThan(hlv4);
    expect(hlv4).toBeGreaterThan(hlv5);
  });

  it("4% → 5% rate change moves HLV by ~10–15% (article's stated sensitivity)", () => {
    const hlv4 = computeTermLifeCoverageNeed({
      ...base,
      realDiscountRatePct: 4,
    }).humanLifeValue;
    const hlv5 = computeTermLifeCoverageNeed({
      ...base,
      realDiscountRatePct: 5,
    }).humanLifeValue;
    const change = (hlv4 - hlv5) / hlv4;
    expect(change).toBeGreaterThan(0.08);
    expect(change).toBeLessThan(0.15);
  });
});

describe("computeTermLifeCoverageNeed — input validation", () => {
  const valid = {
    annualIncome: 100_000,
    replacementYears: 10,
    debt: 0,
    mortgage: 0,
    educationFundingPerChild: 0,
    numChildren: 0,
    existingAssets: 0,
  };

  it("throws on negative income", () => {
    expect(() =>
      computeTermLifeCoverageNeed({ ...valid, annualIncome: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on zero replacement years", () => {
    expect(() =>
      computeTermLifeCoverageNeed({ ...valid, replacementYears: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on non-integer numChildren", () => {
    expect(() =>
      computeTermLifeCoverageNeed({ ...valid, numChildren: 1.5 }),
    ).toThrow(RangeError);
  });

  it("throws on selfConsumptionRatePct >= 100", () => {
    expect(() =>
      computeTermLifeCoverageNeed({
        ...valid,
        selfConsumptionRatePct: 100,
      }),
    ).toThrow(RangeError);
  });

  it("throws on NaN inputs", () => {
    expect(() =>
      computeTermLifeCoverageNeed({ ...valid, annualIncome: NaN }),
    ).toThrow(TypeError);
  });
});

describe("computeTermLifeCoverageNeed — IRC §101 disclaimer surface", () => {
  // The recommended-amount logic does not encode tax treatment; that's the
  // calculator page's editorial responsibility. This test just locks in
  // that the math layer doesn't accidentally adjust the death benefit for
  // taxes (since IRC §101(a)(1) excludes death benefits from gross income).
  it("does not apply any tax adjustment to the recommended amount", () => {
    const result = computeTermLifeCoverageNeed({
      annualIncome: 150_000,
      replacementYears: 10,
      debt: 0,
      mortgage: 0,
      educationFundingPerChild: 0,
      numChildren: 0,
      existingAssets: 0,
    });
    // 10× income should be exactly $1.5M — no tax-grossing-up
    expect(result.incomeMultiplierAmount).toBe(1_500_000);
  });
});
