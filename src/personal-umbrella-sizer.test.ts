import { describe, expect, it } from "vitest";

import { computePersonalUmbrellaSizer } from "./personal-umbrella-sizer";

describe("computePersonalUmbrellaSizer — net-worth tier baseline", () => {
  const baseInputs = {
    annualIncome: 100_000,
    dependents: 1,
    currentAutoBIPerAccident: 500,
    currentAutoPD: 250,
    currentHomeownersLiability: 500,
  };

  it("net worth $100K → $0 base recommendation (no umbrella needed)", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, netWorth: 100_000 });
    expect(r.components.baseFromNetWorth).toBe(0);
  });

  it("net worth $500K → $1M base", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, netWorth: 500_000 });
    expect(r.components.baseFromNetWorth).toBe(1_000);
    expect(r.recommendedTier).toBe(1_000);
  });

  it("net worth $2M → $2M base (matches net worth)", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, netWorth: 2_000_000 });
    expect(r.components.baseFromNetWorth).toBe(2_000);
    expect(r.recommendedTier).toBe(2_000);
  });

  it("net worth $4.3M → $5M base (rounds up)", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, netWorth: 4_300_000 });
    expect(r.components.baseFromNetWorth).toBe(5_000);
    expect(r.recommendedTier).toBe(5_000);
  });

  it("net worth $8M → $8M base, rounds up to $10M tier", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, netWorth: 8_000_000 });
    expect(r.components.baseFromNetWorth).toBe(8_000);
    expect(r.recommendedTier).toBe(10_000);
  });
});

describe("computePersonalUmbrellaSizer — future-earnings addition", () => {
  const baseInputs = {
    netWorth: 200_000, // base = 0
    dependents: 1,
    currentAutoBIPerAccident: 500,
    currentAutoPD: 250,
    currentHomeownersLiability: 500,
  };

  it("modest income → no future-earnings addition", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, annualIncome: 100_000 });
    expect(r.components.futureEarningsAddition).toBe(0);
  });

  it("$200K-$500K income → +$1M future-earnings addition", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, annualIncome: 300_000 });
    expect(r.components.futureEarningsAddition).toBe(1_000);
    expect(r.recommendedTier).toBe(1_000); // 0 + 1M = 1M tier
  });

  it("$500K+ income → +$2M future-earnings addition", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, annualIncome: 750_000 });
    expect(r.components.futureEarningsAddition).toBe(2_000);
    expect(r.recommendedTier).toBe(2_000);
  });

  it("very-high net worth suppresses future-earnings addition", () => {
    // At $5M+ net worth, the base already covers exposure
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      netWorth: 6_000_000,
      annualIncome: 750_000,
    });
    expect(r.components.futureEarningsAddition).toBe(0);
  });
});

describe("computePersonalUmbrellaSizer — risk factor multipliers", () => {
  const baseInputs = {
    netWorth: 600_000,
    annualIncome: 150_000,
    dependents: 1,
    currentAutoBIPerAccident: 500,
    currentAutoPD: 250,
    currentHomeownersLiability: 500,
  };

  it("pool adds $1M to recommendation", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, hasPool: true });
    expect(r.components.riskFactorAddition).toBe(1_000);
    expect(r.components.riskFactorsApplied).toContain(
      "swimming pool (attractive nuisance)",
    );
  });

  it("teen driver adds $1M", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, hasTeenDriver: true });
    expect(r.components.riskFactorAddition).toBe(1_000);
  });

  it("rental property adds $1M", () => {
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      ownsRentalProperty: true,
    });
    expect(r.components.riskFactorAddition).toBe(1_000);
  });

  it("dog adds $500K", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, hasDog: true });
    expect(r.components.riskFactorAddition).toBe(500);
  });

  it("multiple risk factors compound", () => {
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      hasPool: true,
      hasTeenDriver: true,
      hasDog: true,
    });
    expect(r.components.riskFactorAddition).toBe(2_500);
    // base 1M + risk 2.5M = 3.5M raw → rounds up to 5M tier
    expect(r.recommendedTier).toBe(5_000);
  });

  it("3+ dependents adds $500K", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, dependents: 3 });
    expect(r.components.riskFactorAddition).toBe(500);
  });

  it("only 2 dependents → no addition", () => {
    const r = computePersonalUmbrellaSizer({ ...baseInputs, dependents: 2 });
    expect(r.components.riskFactorAddition).toBe(0);
  });
});

describe("computePersonalUmbrellaSizer — underlying prerequisites", () => {
  const baseInputs = {
    netWorth: 600_000,
    annualIncome: 150_000,
    dependents: 1,
  };

  it("all prerequisites met for $1M-$3M umbrella", () => {
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      currentAutoBIPerAccident: 500,
      currentAutoPD: 250,
      currentHomeownersLiability: 500,
    });
    expect(r.prerequisitesMet).toBe(true);
    expect(r.prerequisiteGaps).toHaveLength(0);
  });

  it("underlying auto BI below 250 → not met for $1M tier", () => {
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      currentAutoBIPerAccident: 100, // below 250 prereq
      currentAutoPD: 250,
      currentHomeownersLiability: 500,
    });
    expect(r.prerequisitesMet).toBe(false);
    expect(r.prerequisiteGaps[0]).toContain("Auto BI per-accident");
  });

  it("homeowners liability below required for $5M tier", () => {
    const r = computePersonalUmbrellaSizer({
      ...baseInputs,
      netWorth: 6_000_000, // forces $5M+ tier
      annualIncome: 200_000,
      currentAutoBIPerAccident: 500,
      currentAutoPD: 500,
      currentHomeownersLiability: 300, // below 500 prereq for $5M+
    });
    expect(r.recommendedTier).toBeGreaterThanOrEqual(5_000);
    expect(r.prerequisitesMet).toBe(false);
  });

  it("higher tier requires higher underlying", () => {
    // Same household, $5M umbrella requires 500 auto BI + 500 PD vs 250/100 for $1M
    const result = computePersonalUmbrellaSizer({
      ...baseInputs,
      netWorth: 6_000_000,
      annualIncome: 200_000,
      currentAutoBIPerAccident: 250, // OK for $1M but not $5M
      currentAutoPD: 100,
      currentHomeownersLiability: 500,
    });
    expect(result.prerequisitesMet).toBe(false);
    expect(result.prerequisiteGaps.some((g) => g.includes("Auto BI"))).toBe(true);
  });
});

describe("computePersonalUmbrellaSizer — premium estimation", () => {
  const baseInputs = {
    netWorth: 600_000,
    annualIncome: 150_000,
    dependents: 1,
    currentAutoBIPerAccident: 500,
    currentAutoPD: 250,
    currentHomeownersLiability: 500,
  };

  it("$1M tier premium in $200-$500 range", () => {
    const r = computePersonalUmbrellaSizer(baseInputs);
    expect(r.recommendedTier).toBe(1_000);
    expect(r.estimatedAnnualPremium.low).toBeGreaterThanOrEqual(200);
    expect(r.estimatedAnnualPremium.high).toBeLessThanOrEqual(500);
  });

  it("teen driver doubles premium impact (~20% multiplier)", () => {
    const noTeen = computePersonalUmbrellaSizer(baseInputs);
    const withTeen = computePersonalUmbrellaSizer({
      ...baseInputs,
      hasTeenDriver: true,
    });
    expect(withTeen.estimatedAnnualPremium.mid).toBeGreaterThan(
      noTeen.estimatedAnnualPremium.mid,
    );
  });

  it("cost-per-million decreases with tier (volume pricing)", () => {
    const r1M = computePersonalUmbrellaSizer({
      ...baseInputs,
      netWorth: 600_000,
    });
    const r5M = computePersonalUmbrellaSizer({
      ...baseInputs,
      netWorth: 5_000_000,
    });
    expect(r5M.costPerMillion).toBeLessThan(r1M.costPerMillion);
  });
});

describe("computePersonalUmbrellaSizer — edge cases + notes", () => {
  it("low net worth + no risk factors → optional reasoning", () => {
    const r = computePersonalUmbrellaSizer({
      netWorth: 100_000,
      annualIncome: 75_000,
      dependents: 0,
      currentAutoBIPerAccident: 250,
      currentAutoPD: 100,
      currentHomeownersLiability: 300,
    });
    expect(r.reasoning).toContain("optional");
    expect(r.notes.some((n) => n.includes("low net worth"))).toBe(true);
  });

  it("teen driver flagged in notes", () => {
    const r = computePersonalUmbrellaSizer({
      netWorth: 600_000,
      annualIncome: 150_000,
      dependents: 2,
      hasTeenDriver: true,
      currentAutoBIPerAccident: 500,
      currentAutoPD: 250,
      currentHomeownersLiability: 500,
    });
    expect(r.notes.some((n) => n.toLowerCase().includes("teen driver"))).toBe(true);
  });

  it("rental property flagged in notes", () => {
    const r = computePersonalUmbrellaSizer({
      netWorth: 1_500_000,
      annualIncome: 250_000,
      dependents: 1,
      ownsRentalProperty: true,
      currentAutoBIPerAccident: 500,
      currentAutoPD: 250,
      currentHomeownersLiability: 500,
    });
    expect(r.notes.some((n) => n.toLowerCase().includes("rental"))).toBe(true);
  });

  it("pool without teen driver gets pool-fencing note", () => {
    const r = computePersonalUmbrellaSizer({
      netWorth: 600_000,
      annualIncome: 150_000,
      dependents: 1,
      hasPool: true,
      currentAutoBIPerAccident: 500,
      currentAutoPD: 250,
      currentHomeownersLiability: 500,
    });
    expect(r.notes.some((n) => n.includes("fencing"))).toBe(true);
  });

  it("prerequisite gap surfaced in notes", () => {
    const r = computePersonalUmbrellaSizer({
      netWorth: 600_000,
      annualIncome: 150_000,
      dependents: 1,
      currentAutoBIPerAccident: 100,
      currentAutoPD: 50,
      currentHomeownersLiability: 200,
    });
    expect(r.prerequisitesMet).toBe(false);
    expect(r.notes.some((n) => n.includes("prerequisites"))).toBe(true);
  });
});

describe("computePersonalUmbrellaSizer — input validation", () => {
  const valid = {
    netWorth: 500_000,
    annualIncome: 100_000,
    dependents: 1,
    currentAutoBIPerAccident: 500,
    currentAutoPD: 250,
    currentHomeownersLiability: 500,
  };

  it("throws on negative net worth", () => {
    expect(() =>
      computePersonalUmbrellaSizer({ ...valid, netWorth: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on non-integer dependents", () => {
    expect(() =>
      computePersonalUmbrellaSizer({ ...valid, dependents: 1.5 }),
    ).toThrow(RangeError);
  });

  it("throws on NaN income", () => {
    expect(() =>
      computePersonalUmbrellaSizer({ ...valid, annualIncome: NaN }),
    ).toThrow(TypeError);
  });
});
