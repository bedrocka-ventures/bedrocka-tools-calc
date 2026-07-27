import { describe, expect, it } from "vitest";

import { computeGrantCostShare } from "./grant-cost-share";

/**
 * Hand-verified reference scenario — a $100,000 project at a 75% federal share:
 *
 *   federalAmount     = 100,000 × 0.75 = 75,000.00
 *   requiredMatch     = 100,000 − 75,000 = 25,000.00
 *   matchRatioText    = 75,000 / 25,000 = 3 → "3:1"
 *   effectiveMatchPct = 100 − 75 = 25.00
 *
 * With cash 15,000 + in-kind 12,000 = 27,000 committed:
 *   matchProvided = 27,000.00
 *   matchGap      = 25,000 − 27,000 = −2,000.00   (negative = surplus)
 *   matchMet      = 27,000 >= 25,000 = true
 */

describe("computeGrantCostShare — reference scenario ($100k, 75% federal)", () => {
  const r = computeGrantCostShare({
    totalProjectCost: 100_000,
    federalSharePct: 75,
    cashMatchAvailable: 15_000,
    inKindMatchAvailable: 12_000,
  });

  it("federal amount is the federal share of the total project", () => {
    expect(r.federalAmount).toBe(75_000);
  });

  it("required match is the non-federal share", () => {
    expect(r.requiredMatch).toBe(25_000);
  });

  it("match provided is cash + in-kind", () => {
    expect(r.matchProvided).toBe(27_000);
  });

  it("match ratio reduces to 3:1 (federal:non-federal)", () => {
    expect(r.matchRatioText).toBe("3:1");
  });

  it("effective match percent is the complement of the federal share", () => {
    expect(r.effectiveMatchPct).toBe(25);
  });

  it("committed match exceeds the requirement (met, gap is the −$2,000 surplus)", () => {
    expect(r.matchMet).toBe(true);
    expect(r.matchGap).toBe(-2_000);
  });
});

describe("computeGrantCostShare — match-met vs match-short", () => {
  it("match met: cash 15k + in-kind 12k = 27k >= 25k required (gap −$2,000)", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
      cashMatchAvailable: 15_000,
      inKindMatchAvailable: 12_000,
    });
    expect(r.matchMet).toBe(true);
    expect(r.matchGap).toBe(-2_000);
  });

  it("match short: cash 10k only → provided 10k vs 25k required (gap $15,000, not met)", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
      cashMatchAvailable: 10_000,
    });
    expect(r.matchProvided).toBe(10_000);
    expect(r.requiredMatch).toBe(25_000);
    expect(r.matchGap).toBe(15_000);
    expect(r.matchMet).toBe(false);
  });

  it("exactly met: provided equals required → gap 0, met true", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
      cashMatchAvailable: 25_000,
    });
    expect(r.matchGap).toBe(0);
    expect(r.matchMet).toBe(true);
  });

  it("no match supplied at all → full required match is the gap", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
    });
    expect(r.matchProvided).toBe(0);
    expect(r.matchGap).toBe(25_000);
    expect(r.matchMet).toBe(false);
  });
});

describe("computeGrantCostShare — share boundaries + ratios", () => {
  it("100% federal: no required match, ratio is n/a, always met", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 100,
      cashMatchAvailable: 0,
    });
    expect(r.federalAmount).toBe(100_000);
    expect(r.requiredMatch).toBe(0);
    expect(r.matchRatioText).toBe("n/a");
    expect(r.effectiveMatchPct).toBe(0);
    expect(r.matchMet).toBe(true);
  });

  it("50% federal: 1:1 match, effective match 50%", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 80_000,
      federalSharePct: 50,
      cashMatchAvailable: 40_000,
    });
    expect(r.federalAmount).toBe(40_000);
    expect(r.requiredMatch).toBe(40_000);
    expect(r.matchRatioText).toBe("1:1");
    expect(r.effectiveMatchPct).toBe(50);
    expect(r.matchMet).toBe(true);
  });

  it("80% federal: 4:1 match, effective match 20%", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 80,
    });
    expect(r.requiredMatch).toBe(20_000);
    expect(r.matchRatioText).toBe("4:1");
    expect(r.effectiveMatchPct).toBe(20);
  });

  it("0% federal: nothing from the grant, effective match 100%, ratio 0:1", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 50_000,
      federalSharePct: 0,
    });
    expect(r.federalAmount).toBe(0);
    expect(r.requiredMatch).toBe(50_000);
    expect(r.effectiveMatchPct).toBe(100);
    expect(r.matchRatioText).toBe("0:1");
  });
});

describe("computeGrantCostShare — in-kind, indirect, rounding", () => {
  it("in-kind match counts toward matchProvided alongside cash", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 200_000,
      federalSharePct: 75,
      cashMatchAvailable: 30_000,
      inKindMatchAvailable: 20_000,
    });
    // required match = 200,000 − 150,000 = 50,000; provided = 50,000 → met
    expect(r.requiredMatch).toBe(50_000);
    expect(r.matchProvided).toBe(50_000);
    expect(r.matchMet).toBe(true);
    expect(r.matchGap).toBe(0);
  });

  it("indirect cost rate is echoed for context but never enters the math", () => {
    const withIndirect = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
      cashMatchAvailable: 15_000,
      inKindMatchAvailable: 12_000,
      indirectCostRatePct: 30,
    });
    const without = computeGrantCostShare({
      totalProjectCost: 100_000,
      federalSharePct: 75,
      cashMatchAvailable: 15_000,
      inKindMatchAvailable: 12_000,
    });
    expect(withIndirect.indirectCostRatePct).toBe(30);
    expect(without.indirectCostRatePct).toBe(0);
    // The two results are identical apart from the echoed indirect rate.
    expect({ ...withIndirect, indirectCostRatePct: 0 }).toEqual(without);
  });

  it("rounds money to cents and the ratio to one decimal (66.67% federal → 2:1)", () => {
    const r = computeGrantCostShare({
      totalProjectCost: 90_000,
      federalSharePct: 66.67,
    });
    // federal = 90,000 × 0.6667 = 60,003.00; match = 29,997.00; ratio ≈ 2.0
    expect(r.federalAmount).toBe(60_003);
    expect(r.requiredMatch).toBe(29_997);
    expect(r.matchRatioText).toBe("2:1");
  });
});

describe("computeGrantCostShare — validation", () => {
  it("throws RangeError on a non-positive total project cost", () => {
    expect(() => computeGrantCostShare({ totalProjectCost: 0, federalSharePct: 75 })).toThrow(
      RangeError,
    );
    expect(() => computeGrantCostShare({ totalProjectCost: -100, federalSharePct: 75 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when federalSharePct is outside 0–100", () => {
    expect(() =>
      computeGrantCostShare({ totalProjectCost: 100_000, federalSharePct: 101 }),
    ).toThrow(RangeError);
    expect(() => computeGrantCostShare({ totalProjectCost: 100_000, federalSharePct: -1 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on negative cash or in-kind match", () => {
    expect(() =>
      computeGrantCostShare({
        totalProjectCost: 100_000,
        federalSharePct: 75,
        cashMatchAvailable: -1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeGrantCostShare({
        totalProjectCost: 100_000,
        federalSharePct: 75,
        inKindMatchAvailable: -5_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when indirectCostRatePct is outside 0–100", () => {
    expect(() =>
      computeGrantCostShare({
        totalProjectCost: 100_000,
        federalSharePct: 75,
        indirectCostRatePct: 150,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeGrantCostShare({ totalProjectCost: Number.NaN, federalSharePct: 75 }),
    ).toThrow(TypeError);
    expect(() =>
      computeGrantCostShare({
        totalProjectCost: 100_000,
        federalSharePct: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(TypeError);
  });
});
