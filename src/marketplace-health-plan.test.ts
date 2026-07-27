import { describe, expect, it } from "vitest";

import {
  computeMarketplaceComparator,
  computePlanOOP,
  computePlanTotalAnnual,
  solveCrossover,
  type MarketplacePlanInput,
} from "./marketplace-health-plan";

// ---------------------------------------------------------------------------
// Canonical comparison fixture (hand-verified throughout).
//
//   Plan A — low premium / high deductible (the "I'm healthy" bet):
//     premium $200/mo → $2,400/yr; deductible $6,000; coinsurance 30%;
//     OOP max $9,000; routine copays $300/yr; HSA-eligible.
//
//   Plan B — high premium / low deductible (the "I use care" bet):
//     premium $450/mo → $5,400/yr; deductible $1,500; coinsurance 20%;
//     OOP max $5,500; routine copays $400/yr; not HSA-eligible.
// ---------------------------------------------------------------------------
const PLAN_A: MarketplacePlanInput = {
  label: "Plan A",
  monthlyNetPremium: 200,
  deductible: 6_000,
  coinsuranceRate: 0.3,
  oopMax: 9_000,
  annualRoutineCopays: 300,
  isHSAEligible: true,
};

const PLAN_B: MarketplacePlanInput = {
  label: "Plan B",
  monthlyNetPremium: 450,
  deductible: 1_500,
  coinsuranceRate: 0.2,
  oopMax: 5_500,
  annualRoutineCopays: 400,
  isHSAEligible: false,
};

describe("computePlanOOP — out-of-pocket stack", () => {
  it("claims under the deductible → OOP = claims + routine copays (capped at OOP max)", () => {
    // Plan A, claims $2,000 ≤ deductible $6,000 → costShare = 2,000.
    // OOP = min(9,000, 2,000 + 300) = 2,300.
    expect(computePlanOOP(PLAN_A, 2_000)).toBe(2_300);
  });

  it("claims above the deductible → OOP = deductible + coinsurance × (claims − deductible) + copays", () => {
    // Plan A, claims $10,000 > deductible $6,000.
    // costShare = 6,000 + 0.3 × (10,000 − 6,000) = 6,000 + 1,200 = 7,200.
    // OOP = min(9,000, 7,200 + 300) = 7,500.
    expect(computePlanOOP(PLAN_A, 10_000)).toBe(7_500);
  });

  it("OOP is capped at the out-of-pocket maximum on very high claims", () => {
    // Plan A, claims $40,000.
    // costShare = 6,000 + 0.3 × 34,000 = 16,200; + 300 = 16,500 → capped at 9,000.
    expect(computePlanOOP(PLAN_A, 40_000)).toBe(9_000);
  });

  it("routine copays count toward the OOP max (do not push OOP past the cap)", () => {
    // Plan B, claims $30,000.
    // costShare = 1,500 + 0.2 × 28,500 = 7,200; + 400 = 7,600 → capped at 5,500.
    // Without the cap-with-copays rule a naive add would have returned 7,600.
    expect(computePlanOOP(PLAN_B, 30_000)).toBe(5_500);
  });

  it("exactly at the deductible → still member pays the claims amount", () => {
    // Plan B, claims = deductible $1,500 → costShare = 1,500.
    // OOP = min(5,500, 1,500 + 400) = 1,900.
    expect(computePlanOOP(PLAN_B, 1_500)).toBe(1_900);
  });
});

describe("computePlanTotalAnnual — premium + OOP", () => {
  it("adds 12× monthly net premium to OOP", () => {
    // Plan A at claims $2,000: premium 2,400 + OOP 2,300 = 4,700.
    expect(computePlanTotalAnnual(PLAN_A, 2_000)).toBe(4_700);
    // Plan B at claims $2,000: premium 5,400 + OOP min(5,500, 1,600+400)=2,000 → 7,400.
    expect(computePlanTotalAnnual(PLAN_B, 2_000)).toBe(7_400);
  });
});

describe("computeMarketplaceComparator — low/typical/high winners (crossover behavior)", () => {
  const r = computeMarketplaceComparator({
    planA: PLAN_A,
    planB: PLAN_B,
    lowAnnualClaims: 2_000,
    typicalAnnualClaims: 8_000,
    highAnnualClaims: 30_000,
  });

  it("annual premiums are 12× monthly net premium", () => {
    expect(r.planA.annualPremium).toBe(2_400);
    expect(r.planB.annualPremium).toBe(5_400);
  });

  it("low usage → low-premium Plan A wins", () => {
    // A: 2,400 + 2,300 = 4,700.  B: 5,400 + 2,000 = 7,400.  A cheaper.
    expect(r.planA.low.totalAnnualCost).toBe(4_700);
    expect(r.planB.low.totalAnnualCost).toBe(7_400);
    expect(r.cheaperPlanByScenario.low).toBe("A");
  });

  it("typical usage → low-deductible Plan B wins", () => {
    // A(8,000) = 6,900 + 0.3×8,000 = 9,300.  B(8,000) = 7,000 + 0.2×8,000 = 8,600.
    expect(r.planA.typical.totalAnnualCost).toBe(9_300);
    expect(r.planB.typical.totalAnnualCost).toBe(8_600);
    expect(r.cheaperPlanByScenario.typical).toBe("B");
  });

  it("high usage → Plan B wins (lower OOP cap → lower total at the ceiling)", () => {
    // A(30,000) capped: 2,400 + 9,000 = 11,400.
    // B(30,000) capped: 5,400 + 5,500 = 10,900.
    expect(r.planA.high.totalAnnualCost).toBe(11_400);
    expect(r.planB.high.totalAnnualCost).toBe(10_900);
    expect(r.cheaperPlanByScenario.high).toBe("B");
  });

  it("HSA-eligibility tags pass through unchanged", () => {
    expect(r.planA.isHSAEligible).toBe(true);
    expect(r.planB.isHSAEligible).toBe(false);
  });

  it("recommendation names the typical-usage winner and defers selection to a broker", () => {
    expect(r.recommendation).toContain("Plan B");
    expect(r.recommendation.toLowerCase()).toContain("broker");
    // Must NOT make a qualification/approval claim or a buy recommendation.
    expect(r.recommendation.toLowerCase()).not.toContain("you qualify");
    expect(r.recommendation.toLowerCase()).not.toContain("approved");
  });
});

describe("solveCrossover — break-even claims level", () => {
  it("finds the claims level where the two plans' total cost is equal", () => {
    // On [1,500, 6,000]: A still inside deductible → A(C) = 2,700 + C;
    // B in coinsurance → B(C) = 7,000 + 0.2C.
    // 2,700 + C = 7,000 + 0.2C → 0.8C = 4,300 → C = 5,375.
    expect(solveCrossover(PLAN_A, PLAN_B)).toBe(5_375);
  });

  it("crossover point produces equal totals on both plans (consistency check)", () => {
    const c = solveCrossover(PLAN_A, PLAN_B);
    expect(c).not.toBeNull();
    const ta = computePlanTotalAnnual(PLAN_A, c as number);
    const tb = computePlanTotalAnnual(PLAN_B, c as number);
    // 2,700 + 5,375 = 8,075; 7,000 + 0.2×5,375 = 8,075.
    expect(ta).toBe(8_075);
    expect(tb).toBe(8_075);
  });

  it("crossover surfaces on the comparator result", () => {
    const r = computeMarketplaceComparator({
      planA: PLAN_A,
      planB: PLAN_B,
      lowAnnualClaims: 2_000,
      typicalAnnualClaims: 8_000,
      highAnnualClaims: 30_000,
    });
    expect(r.crossoverClaims).toBe(5_375);
  });

  it("returns null when the cheaper plan dominates at every claims level (no crossover)", () => {
    // Plan C strictly dominates Plan D: lower premium, lower deductible,
    // lower coinsurance, lower OOP max, lower copays → cheaper everywhere.
    const planC: MarketplacePlanInput = {
      label: "Plan C",
      monthlyNetPremium: 100,
      deductible: 1_000,
      coinsuranceRate: 0.1,
      oopMax: 3_000,
      annualRoutineCopays: 100,
      isHSAEligible: false,
    };
    const planD: MarketplacePlanInput = {
      label: "Plan D",
      monthlyNetPremium: 500,
      deductible: 5_000,
      coinsuranceRate: 0.5,
      oopMax: 8_000,
      annualRoutineCopays: 600,
      isHSAEligible: false,
    };
    expect(solveCrossover(planC, planD)).toBeNull();
  });
});

describe("computeMarketplaceComparator — tie + subsidy note", () => {
  it("reports a tie when two identical plans are compared", () => {
    const r = computeMarketplaceComparator({
      planA: { ...PLAN_A, label: "Plan A" },
      planB: { ...PLAN_A, label: "Plan B" },
      lowAnnualClaims: 1_000,
      typicalAnnualClaims: 5_000,
      highAnnualClaims: 20_000,
    });
    expect(r.cheaperPlanByScenario.low).toBe("tie");
    expect(r.cheaperPlanByScenario.typical).toBe("tie");
    expect(r.cheaperPlanByScenario.high).toBe("tie");
    // Identical plans never cross uniquely → null.
    expect(r.crossoverClaims).toBeNull();
  });

  it("subsidyNote appears only when monthlyPTC is provided (informational, not added to premium)", () => {
    const withPtc = computeMarketplaceComparator({
      planA: PLAN_A,
      planB: PLAN_B,
      lowAnnualClaims: 2_000,
      typicalAnnualClaims: 8_000,
      highAnnualClaims: 30_000,
      monthlyPTC: 350,
    });
    // 350 × 12 = 4,200 annual subsidy value surfaced in the note.
    expect(withPtc.subsidyNote).toBeDefined();
    expect(withPtc.subsidyNote).toContain("$4,200");
    // Net premium must be UNCHANGED — PTC is informational, never re-applied.
    expect(withPtc.planA.annualPremium).toBe(2_400);

    const withoutPtc = computeMarketplaceComparator({
      planA: PLAN_A,
      planB: PLAN_B,
      lowAnnualClaims: 2_000,
      typicalAnnualClaims: 8_000,
      highAnnualClaims: 30_000,
    });
    expect(withoutPtc.subsidyNote).toBeUndefined();
  });
});

describe("computeMarketplaceComparator — input validation", () => {
  const valid = {
    planA: PLAN_A,
    planB: PLAN_B,
    lowAnnualClaims: 2_000,
    typicalAnnualClaims: 8_000,
    highAnnualClaims: 30_000,
  };

  it("throws RangeError when oopMax ≤ 0", () => {
    expect(() =>
      computeMarketplaceComparator({ ...valid, planA: { ...PLAN_A, oopMax: 0 } }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when coinsuranceRate is outside [0, 1]", () => {
    expect(() =>
      computeMarketplaceComparator({ ...valid, planB: { ...PLAN_B, coinsuranceRate: 1.5 } }),
    ).toThrow(RangeError);
    expect(() =>
      computeMarketplaceComparator({ ...valid, planB: { ...PLAN_B, coinsuranceRate: -0.1 } }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on negative premium / deductible / claims / copays", () => {
    expect(() =>
      computeMarketplaceComparator({ ...valid, planA: { ...PLAN_A, monthlyNetPremium: -1 } }),
    ).toThrow(RangeError);
    expect(() =>
      computeMarketplaceComparator({ ...valid, planA: { ...PLAN_A, deductible: -1 } }),
    ).toThrow(RangeError);
    expect(() =>
      computeMarketplaceComparator({ ...valid, planB: { ...PLAN_B, annualRoutineCopays: -1 } }),
    ).toThrow(RangeError);
    expect(() => computeMarketplaceComparator({ ...valid, lowAnnualClaims: -1 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on NaN coinsurance rate", () => {
    expect(() =>
      computeMarketplaceComparator({ ...valid, planA: { ...PLAN_A, coinsuranceRate: NaN } }),
    ).toThrow(TypeError);
  });

  it("throws on negative monthlyPTC when provided", () => {
    expect(() => computeMarketplaceComparator({ ...valid, monthlyPTC: -10 })).toThrow(RangeError);
  });
});

describe("marketplace health plan additional edge cases", () => {
  it("OOP is capped inside the deductible when copays + claims exceed oopMax", () => {
    const planC: MarketplacePlanInput = {
      label: "Plan C",
      monthlyNetPremium: 200,
      deductible: 5_000,
      coinsuranceRate: 0.3,
      oopMax: 4_000,
      annualRoutineCopays: 2_000,
      isHSAEligible: false,
    };
    // costShare = C (since claims 2,500 <= deductible 5,000)
    // costShare + copays = 2,500 + 2,000 = 4,500 -> capped at 4,000
    expect(computePlanOOP(planC, 2_500)).toBe(4_000);
  });

  it("finds correct crossover when OOP max is reached inside the deductible", () => {
    const planA: MarketplacePlanInput = {
      label: "Plan A",
      monthlyNetPremium: 200,
      deductible: 5_000,
      coinsuranceRate: 0.3,
      oopMax: 4_000,
      annualRoutineCopays: 2_000,
      isHSAEligible: false,
    };
    const planB: MarketplacePlanInput = {
      label: "Plan B",
      monthlyNetPremium: 300,
      deductible: 2_000,
      coinsuranceRate: 0.1,
      oopMax: 8_000,
      annualRoutineCopays: 1_000,
      isHSAEligible: false,
    };
    expect(solveCrossover(planA, planB)).toBeNull();
  });

  it("finds the correct crossover when it occurs above the incorrect old capClaims breakpoint", () => {
    const planA: MarketplacePlanInput = {
      label: "Plan A",
      monthlyNetPremium: 100,
      deductible: 5_000,
      coinsuranceRate: 0.3,
      oopMax: 4_500,
      annualRoutineCopays: 1_500,
      isHSAEligible: false,
    };
    const planB: MarketplacePlanInput = {
      label: "Plan B",
      monthlyNetPremium: 300,
      deductible: 4_000,
      coinsuranceRate: 0.2,
      oopMax: 2_000,
      annualRoutineCopays: 0,
      isHSAEligible: false,
    };
    expect(solveCrossover(planA, planB)).toBe(2_900);
  });
});
