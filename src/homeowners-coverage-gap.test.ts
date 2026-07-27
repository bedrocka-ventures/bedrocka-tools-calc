import { describe, expect, it } from "vitest";

import {
  computeHomeownersCoverageGap,
  ISO_HO00_03_SUBLIMITS,
} from "./homeowners-coverage-gap";

describe("computeHomeownersCoverageGap — Coverage A scenarios", () => {
  const baseInputs = {
    currentCoverageC: 250_000,
    currentCoverageE: 500_000,
    personalPropertyValue: 200_000,
    netWorth: 800_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240, // $600K replacement cost
  };

  it("Coverage A at 100%+ of RC → green", () => {
    const r = computeHomeownersCoverageGap({
      ...baseInputs,
      currentCoverageA: 600_000,
    });
    expect(r.coverageA.status).toBe("green");
    expect(r.coverageA.coinsurancePenaltyApplies).toBe(false);
  });

  it("Coverage A at 90% (between 80–100%) → yellow, no co-insurance penalty", () => {
    const r = computeHomeownersCoverageGap({
      ...baseInputs,
      currentCoverageA: 540_000,
    });
    expect(r.coverageA.status).toBe("yellow");
    expect(r.coverageA.coinsurancePenaltyApplies).toBe(false);
  });

  it("Coverage A at 75% (below 80%) → red, co-insurance penalty applies", () => {
    const r = computeHomeownersCoverageGap({
      ...baseInputs,
      currentCoverageA: 450_000,
    });
    expect(r.coverageA.status).toBe("red");
    expect(r.coverageA.coinsurancePenaltyApplies).toBe(true);
    expect(r.coverageA.shortfall).toBe(150_000);
  });

  it("dwellingReplacementCost passed directly takes precedence over sqFt math", () => {
    const r = computeHomeownersCoverageGap({
      ...baseInputs,
      currentCoverageA: 500_000,
      dwellingReplacementCost: 750_000, // overrides 2500 × $240 = $600K
    });
    expect(r.coverageA.replacementCost).toBe(750_000);
    expect(r.coverageA.status).toBe("red"); // 500/750 = 66.7% < 80%
  });

  it("throws when neither dwellingReplacementCost nor (sqFt + rate) provided", () => {
    expect(() =>
      computeHomeownersCoverageGap({
        currentCoverageA: 500_000,
        currentCoverageC: 250_000,
        currentCoverageE: 500_000,
        personalPropertyValue: 100_000,
        netWorth: 500_000,
      }),
    ).toThrow(RangeError);
  });
});

describe("computeHomeownersCoverageGap — liability tiering with umbrella", () => {
  const base = {
    currentCoverageA: 600_000,
    currentCoverageC: 300_000,
    personalPropertyValue: 200_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240,
  };

  it("net worth $200K, $300K liability, no umbrella → green (minimum tier)", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      currentCoverageE: 300_000,
      umbrellaLimit: 0,
      netWorth: 200_000,
    });
    expect(r.liability.status).toBe("green");
    expect(r.liability.recommendedTier).toBe("minimum");
  });

  it("net worth $2M, $500K liability, no umbrella → red (high tier needs ≥$2M)", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      currentCoverageE: 500_000,
      umbrellaLimit: 0,
      netWorth: 2_000_000,
    });
    expect(r.liability.recommendedTier).toBe("high");
    expect(r.liability.status).toBe("red");
  });

  it("net worth $2M, $500K + $2M umbrella → green ($2.5M total ≥ $2M)", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      currentCoverageE: 500_000,
      umbrellaLimit: 2_000_000,
      netWorth: 2_000_000,
    });
    expect(r.liability.status).toBe("green");
    expect(r.liability.effectiveTotal).toBe(2_500_000);
  });

  it("net worth $10M, $500K + $1M umbrella → red (very-high tier needs $5M+)", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      currentCoverageE: 500_000,
      umbrellaLimit: 1_000_000,
      netWorth: 10_000_000,
    });
    expect(r.liability.recommendedTier).toBe("veryHigh");
    expect(r.liability.status).toBe("red");
    expect(r.liability.recommendedTotal).toBeGreaterThanOrEqual(10_000_000);
  });
});

describe("computeHomeownersCoverageGap — flood zones", () => {
  const base = {
    currentCoverageA: 600_000,
    currentCoverageC: 300_000,
    currentCoverageE: 500_000,
    personalPropertyValue: 200_000,
    netWorth: 500_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240,
  };

  it("zone VE → red (Special Flood Hazard Area)", () => {
    const r = computeHomeownersCoverageGap({ ...base, floodZone: "VE" });
    expect(r.flood.status).toBe("red");
    expect(r.flood.recommendation).toContain("NFIP");
  });

  it("zone AE → red", () => {
    const r = computeHomeownersCoverageGap({ ...base, floodZone: "AE" });
    expect(r.flood.status).toBe("red");
  });

  it("zone B → yellow", () => {
    const r = computeHomeownersCoverageGap({ ...base, floodZone: "B" });
    expect(r.flood.status).toBe("yellow");
  });

  it("zone X → green", () => {
    const r = computeHomeownersCoverageGap({ ...base, floodZone: "X" });
    expect(r.flood.status).toBe("green");
  });

  it("unknown zone → yellow with floodsmart.gov pointer", () => {
    const r = computeHomeownersCoverageGap({ ...base });
    expect(r.flood.status).toBe("yellow");
    expect(r.flood.recommendation).toContain("floodsmart.gov");
  });
});

describe("computeHomeownersCoverageGap — earthquake risk", () => {
  const base = {
    currentCoverageA: 600_000,
    currentCoverageC: 300_000,
    currentCoverageE: 500_000,
    personalPropertyValue: 200_000,
    netWorth: 500_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240,
  };

  it("low risk → green", () => {
    const r = computeHomeownersCoverageGap({ ...base, earthquakeRisk: "low" });
    expect(r.earthquake.status).toBe("green");
  });

  it("moderate risk → yellow", () => {
    const r = computeHomeownersCoverageGap({ ...base, earthquakeRisk: "moderate" });
    expect(r.earthquake.status).toBe("yellow");
  });

  it("high risk → red with deductible warning", () => {
    const r = computeHomeownersCoverageGap({ ...base, earthquakeRisk: "high" });
    expect(r.earthquake.status).toBe("red");
    expect(r.earthquake.recommendation).toContain("10–25%");
  });
});

describe("computeHomeownersCoverageGap — scheduled items", () => {
  const base = {
    currentCoverageA: 600_000,
    currentCoverageC: 300_000,
    currentCoverageE: 500_000,
    personalPropertyValue: 200_000,
    netWorth: 500_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240,
  };

  it("flags jewelry above $1,500 sub-limit", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      scheduledInventory: { jewelry: 8_000 },
    });
    const j = r.scheduledItems.find((s) => s.category === "jewelry");
    expect(j?.status).toBe("yellow");
    expect(j?.subLimit).toBe(ISO_HO00_03_SUBLIMITS.jewelry);
    expect(j?.estimatedAnnualRiderCost).toBe(120);
  });

  it("does not flag jewelry within sub-limit", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      scheduledInventory: { jewelry: 1_000 },
    });
    const j = r.scheduledItems.find((s) => s.category === "jewelry");
    expect(j?.status).toBe("green");
    expect(j?.estimatedAnnualRiderCost).toBe(0);
  });

  it("flags bicycles above $1,500 catch-all", () => {
    const r = computeHomeownersCoverageGap({
      ...base,
      scheduledInventory: { bicycles: 4_000 },
    });
    const b = r.scheduledItems.find((s) => s.category === "bicycles");
    expect(b?.status).toBe("yellow");
  });
});

describe("computeHomeownersCoverageGap — remediation plan + overall status", () => {
  // Worst-case scenario: under-insured dwelling, under-insured liability
  // with no umbrella, in a flood zone, with high seismic risk, and
  // unscheduled high-value jewelry.
  const result = computeHomeownersCoverageGap({
    currentCoverageA: 350_000, // 58% of $600K RC → red
    currentCoverageC: 100_000, // significantly below estimated need → red
    currentCoverageE: 100_000, // way below moderate-tier benchmark → red
    umbrellaLimit: 0,
    personalPropertyValue: 250_000,
    netWorth: 750_000,
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240,
    floodZone: "AE",
    earthquakeRisk: "high",
    scheduledInventory: { jewelry: 12_000, fineArt: 25_000 },
  });

  it("overall status is red", () => {
    expect(result.overallStatus).toBe("red");
  });

  it("remediation plan is sorted with priority 1 items first", () => {
    expect(result.remediationPlan[0]?.priority).toBe(1);
    const priorities = result.remediationPlan.map((r) => r.priority);
    for (let i = 1; i < priorities.length; i++) {
      expect(priorities[i]).toBeGreaterThanOrEqual(priorities[i - 1]!);
    }
  });

  it("Coverage A remediation appears as priority 1", () => {
    const a = result.remediationPlan.find((r) => r.area === "Coverage A");
    expect(a?.priority).toBe(1);
  });

  it("Liability remediation appears as priority 1", () => {
    const l = result.remediationPlan.find((r) => r.area === "Liability");
    expect(l?.priority).toBe(1);
  });

  it("Flood remediation appears as priority 1 (SFHA)", () => {
    const f = result.remediationPlan.find((r) => r.area === "Flood");
    expect(f?.priority).toBe(1);
  });

  it("totalEstimatedAnnualImpact is positive and finite", () => {
    expect(result.totalEstimatedAnnualImpact).toBeGreaterThan(0);
    expect(Number.isFinite(result.totalEstimatedAnnualImpact)).toBe(true);
  });
});

describe("computeHomeownersCoverageGap — happy path (all green)", () => {
  const result = computeHomeownersCoverageGap({
    currentCoverageA: 700_000,
    currentCoverageC: 350_000,
    currentCoverageE: 500_000,
    umbrellaLimit: 1_000_000,
    personalPropertyValue: 250_000,
    netWorth: 600_000, // moderate tier; needs $1M total → 500K + 1M = $1.5M ✓
    sqFt: 2_500,
    localRebuildCostPerSqFt: 240, // $600K RC; 700K coverage = 116.7% → green
    floodZone: "X",
    earthquakeRisk: "low",
  });

  it("all categories green", () => {
    expect(result.coverageA.status).toBe("green");
    expect(result.coverageC.status).toBe("green");
    expect(result.liability.status).toBe("green");
    expect(result.flood.status).toBe("green");
    expect(result.earthquake.status).toBe("green");
    expect(result.overallStatus).toBe("green");
  });

  it("remediation plan is empty", () => {
    expect(result.remediationPlan).toHaveLength(0);
    expect(result.totalEstimatedAnnualImpact).toBe(0);
  });
});

describe("computeHomeownersCoverageGap — input validation", () => {
  const valid = {
    currentCoverageA: 500_000,
    currentCoverageC: 250_000,
    currentCoverageE: 500_000,
    personalPropertyValue: 200_000,
    netWorth: 500_000,
    dwellingReplacementCost: 600_000,
  };

  it("throws on negative currentCoverageA", () => {
    expect(() =>
      computeHomeownersCoverageGap({ ...valid, currentCoverageA: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on NaN net worth", () => {
    expect(() =>
      computeHomeownersCoverageGap({ ...valid, netWorth: NaN }),
    ).toThrow(TypeError);
  });

  it("throws on negative scheduled inventory", () => {
    expect(() =>
      computeHomeownersCoverageGap({
        ...valid,
        scheduledInventory: { jewelry: -1 },
      }),
    ).toThrow(RangeError);
  });
});
