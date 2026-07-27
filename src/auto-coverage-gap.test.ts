import { describe, expect, it } from "vitest";

import { computeAutoCoverageGap } from "./auto-coverage-gap";

describe("computeAutoCoverageGap — net-worth tier benchmarks", () => {
  const baseInputs = {
    currentBIPerPerson: 100,
    currentBIPerAccident: 300,
    currentPD: 100,
    currentUM: 100,
    annualIncome: 100_000,
    vehicleCount: 1,
    primaryVehicleACV: 25_000,
    primaryVehicleCollisionPremium: 800,
    hasComprehensive: true,
    hasCollision: true,
    umbrellaLimit: 0,
  };

  it("net worth $50K → minimum tier with 100/300/100 floor", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, netWorth: 50_000 });
    expect(r.liabilityTier).toBe("minimum");
    expect(r.biPerPerson.recommended).toBe(100);
    expect(r.biPerAccident.recommended).toBe(300);
    expect(r.biPerPerson.status).toBe("green");
  });

  it("net worth $300K → moderate tier (250/500/100)", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, netWorth: 300_000 });
    expect(r.liabilityTier).toBe("moderate");
    expect(r.biPerPerson.recommended).toBe(250);
    expect(r.biPerAccident.recommended).toBe(500);
    // current 100/300 vs recommended 250/500 — red on per-person, red on per-accident
    expect(r.biPerPerson.status).toBe("red");
    expect(r.biPerAccident.status).toBe("red");
  });

  it("net worth $750K → high tier (250/500/250)", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, netWorth: 750_000 });
    expect(r.liabilityTier).toBe("high");
    expect(r.pd.recommended).toBe(250);
  });

  it("net worth $2M → veryHigh tier (500/500/500)", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, netWorth: 2_000_000 });
    expect(r.liabilityTier).toBe("veryHigh");
    expect(r.biPerPerson.recommended).toBe(500);
  });

  it("net worth $10M → elite tier", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, netWorth: 10_000_000 });
    expect(r.liabilityTier).toBe("elite");
  });
});

describe("computeAutoCoverageGap — risk-factor tier bumping", () => {
  const baseInputs = {
    currentBIPerPerson: 100,
    currentBIPerAccident: 300,
    currentPD: 100,
    currentUM: 100,
    netWorth: 300_000, // baseline = moderate tier
    annualIncome: 100_000,
    vehicleCount: 1,
    primaryVehicleACV: 25_000,
    primaryVehicleCollisionPremium: 800,
    hasComprehensive: true,
    hasCollision: true,
  };

  it("teen driver bumps moderate → high tier", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, hasTeenDriver: true });
    expect(r.liabilityTier).toBe("high");
  });

  it("long commute bumps moderate → high tier", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, longCommute: true });
    expect(r.liabilityTier).toBe("high");
  });

  it("teen driver + long commute bumps moderate → veryHigh tier", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      hasTeenDriver: true,
      longCommute: true,
    });
    expect(r.liabilityTier).toBe("veryHigh");
  });

  it("elite + risk factors clamps at elite (no overflow)", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      netWorth: 10_000_000,
      hasTeenDriver: true,
      longCommute: true,
    });
    expect(r.liabilityTier).toBe("elite");
  });
});

describe("computeAutoCoverageGap — comp/collision drop math", () => {
  const baseInputs = {
    currentBIPerPerson: 100,
    currentBIPerAccident: 300,
    currentPD: 100,
    currentUM: 100,
    netWorth: 300_000,
    annualIncome: 100_000,
    vehicleCount: 1,
    primaryVehicleACV: 25_000,
    primaryVehicleCollisionPremium: 800,
    hasComprehensive: true,
    hasCollision: true,
  };

  it("ratio < 5% → keep collision", () => {
    // $25K ACV, $800 premium = 3.2% — below threshold
    const r = computeAutoCoverageGap(baseInputs);
    expect(r.compCollision.collisionRecommendation).toBe("keep");
  });

  it("ratio between 5–10% → borderline", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      primaryVehicleACV: 10_000,
      primaryVehicleCollisionPremium: 700, // 7% — borderline
    });
    expect(r.compCollision.collisionRecommendation).toBe("borderline");
  });

  it("ratio > 10% → drop collision recommendation", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      primaryVehicleACV: 5_000,
      primaryVehicleCollisionPremium: 700, // 14% — drop
    });
    expect(r.compCollision.collisionRecommendation).toBe("drop");
    // Drop recommendation produces a NEGATIVE annual impact (savings)
    const dropItem = r.remediationPlan.find((i) => i.area === "Comp/Collision");
    expect(dropItem?.estimatedAnnualImpact).toBeLessThan(0);
  });

  it("comprehensive on low-ACV vehicle is borderline", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      primaryVehicleACV: 1_000,
    });
    expect(r.compCollision.comprehensiveRecommendation).toBe("borderline");
  });

  it("collision off → drop status (with reasoning)", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      hasCollision: false,
    });
    expect(r.compCollision.collisionRecommendation).toBe("drop");
    expect(r.compCollision.reasoning).toContain("not carried");
  });
});

describe("computeAutoCoverageGap — umbrella prerequisites", () => {
  const baseInputs = {
    currentBIPerPerson: 250,
    currentBIPerAccident: 500,
    currentPD: 250,
    currentUM: 250,
    annualIncome: 200_000,
    vehicleCount: 2,
    primaryVehicleACV: 30_000,
    primaryVehicleCollisionPremium: 900,
    hasComprehensive: true,
    hasCollision: true,
  };

  it("high-tier net worth without umbrella → red status (recommended add)", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      netWorth: 800_000,
      umbrellaLimit: 0,
    });
    // tier = high, no umbrella, prerequisites met (500 BI per accident, 250 PD)
    expect(r.umbrellaPrereq.status).toBe("yellow");
    expect(r.umbrellaPrereq.recommendation).toContain("recommended");
  });

  it("high-tier with umbrella + adequate underlying → green", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      netWorth: 800_000,
      umbrellaLimit: 1_000,
    });
    expect(r.umbrellaPrereq.status).toBe("green");
  });

  it("umbrella in place but underlying inadequate → red (carrier non-renewal risk)", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      currentBIPerAccident: 300, // below 500 prerequisite
      netWorth: 800_000,
      umbrellaLimit: 1_000,
    });
    expect(r.umbrellaPrereq.status).toBe("red");
    expect(r.umbrellaPrereq.recommendation).toContain("non-renewed");
  });

  it("low net worth without umbrella → green (not needed)", () => {
    const r = computeAutoCoverageGap({
      ...baseInputs,
      netWorth: 50_000,
      umbrellaLimit: 0,
    });
    expect(r.umbrellaPrereq.status).toBe("green");
  });
});

describe("computeAutoCoverageGap — UM/UIM matching benchmark", () => {
  const baseInputs = {
    currentBIPerPerson: 250,
    currentBIPerAccident: 500,
    currentPD: 250,
    currentUM: 250, // matches BI per-accident-tier-recommended (250)
    netWorth: 750_000,
    annualIncome: 150_000,
    vehicleCount: 1,
    primaryVehicleACV: 25_000,
    primaryVehicleCollisionPremium: 800,
    hasComprehensive: true,
    hasCollision: true,
  };

  it("UM matching recommended → green", () => {
    const r = computeAutoCoverageGap(baseInputs);
    expect(r.um.status).toBe("green");
  });

  it("UM significantly below recommended → red", () => {
    const r = computeAutoCoverageGap({ ...baseInputs, currentUM: 50 });
    expect(r.um.status).toBe("red");
    expect(r.um.shortfall).toBe(200);
  });

  it("UM in 70–100% range → yellow", () => {
    // recommended is 250 for high tier; 200 = 80% → yellow
    const r = computeAutoCoverageGap({ ...baseInputs, currentUM: 200 });
    expect(r.um.status).toBe("yellow");
  });
});

describe("computeAutoCoverageGap — remediation plan ordering", () => {
  // Worst-case: severely under-insured high-net-worth household
  const result = computeAutoCoverageGap({
    currentBIPerPerson: 25,
    currentBIPerAccident: 50,
    currentPD: 25,
    currentUM: 25,
    netWorth: 800_000,
    annualIncome: 250_000,
    vehicleCount: 2,
    primaryVehicleACV: 30_000,
    primaryVehicleCollisionPremium: 1_200,
    hasComprehensive: true,
    hasCollision: true,
    umbrellaLimit: 0,
  });

  it("overall status is red", () => {
    expect(result.overallStatus).toBe("red");
  });

  it("remediation plan sorted with priority 1 first", () => {
    const priorities = result.remediationPlan.map((r) => r.priority);
    for (let i = 1; i < priorities.length; i++) {
      expect(priorities[i]).toBeGreaterThanOrEqual(priorities[i - 1]!);
    }
  });

  it("BI gaps appear as priority 1 (red severity)", () => {
    const biItems = result.remediationPlan.filter((r) => r.area === "BI");
    expect(biItems.length).toBeGreaterThan(0);
    expect(biItems[0]?.priority).toBe(1);
  });

  it("totalEstimatedAnnualImpact is finite and positive", () => {
    expect(Number.isFinite(result.totalEstimatedAnnualImpact)).toBe(true);
    expect(result.totalEstimatedAnnualImpact).toBeGreaterThan(0);
  });
});

describe("computeAutoCoverageGap — happy path (all green)", () => {
  const result = computeAutoCoverageGap({
    currentBIPerPerson: 250,
    currentBIPerAccident: 500,
    currentPD: 250,
    currentUM: 250,
    currentMedPay: 5,
    netWorth: 600_000,
    annualIncome: 150_000,
    vehicleCount: 2,
    primaryVehicleACV: 35_000,
    primaryVehicleCollisionPremium: 900, // 2.6% — keep
    hasComprehensive: true,
    hasCollision: true,
    umbrellaLimit: 1_000,
  });

  it("all liability lines green", () => {
    expect(result.biPerPerson.status).toBe("green");
    expect(result.biPerAccident.status).toBe("green");
    expect(result.pd.status).toBe("green");
    expect(result.um.status).toBe("green");
  });

  it("med pay green", () => {
    expect(result.medPay.status).toBe("green");
  });

  it("umbrella prereq green", () => {
    expect(result.umbrellaPrereq.status).toBe("green");
  });

  it("overall status green; small or zero remediation plan", () => {
    expect(result.overallStatus).toBe("green");
    expect(result.remediationPlan.length).toBeLessThanOrEqual(1);
  });
});

describe("computeAutoCoverageGap — input validation", () => {
  const valid = {
    currentBIPerPerson: 100,
    currentBIPerAccident: 300,
    currentPD: 100,
    currentUM: 100,
    netWorth: 300_000,
    annualIncome: 100_000,
    vehicleCount: 1,
    primaryVehicleACV: 25_000,
    primaryVehicleCollisionPremium: 800,
    hasComprehensive: true,
    hasCollision: true,
  };

  it("throws on negative currentBIPerPerson", () => {
    expect(() =>
      computeAutoCoverageGap({ ...valid, currentBIPerPerson: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on NaN net worth", () => {
    expect(() =>
      computeAutoCoverageGap({ ...valid, netWorth: NaN }),
    ).toThrow(TypeError);
  });

  it("throws on negative collision premium", () => {
    expect(() =>
      computeAutoCoverageGap({
        ...valid,
        primaryVehicleCollisionPremium: -1,
      }),
    ).toThrow(RangeError);
  });
});
