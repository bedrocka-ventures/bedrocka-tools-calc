import { describe, expect, it } from "vitest";

import {
  computeRentersInsuranceCoverage,
  ISO_HO00_04_SUBLIMITS,
} from "./renters-insurance-coverage";

describe("computeRentersInsuranceCoverage — happy path (modest household)", () => {
  // $25K of contents, $150K net worth, $2K rent in a market where $200/night
  // hotel is the local cost. No high-value items needing scheduling.
  const result = computeRentersInsuranceCoverage({
    inventory: {
      furniture: 8_000,
      electronics: 5_000,
      clothing: 4_000,
      kitchenware: 2_000,
      other: 6_000,
    },
    netWorth: 150_000,
    monthlyRent: 2_000,
    localHotelRatePerNight: 200,
  });

  it("Coverage C rounded up to nearest $5K (≥ $25K)", () => {
    expect(result.coverageC).toBe(25_000);
  });

  it("Coverage E = $300K (minimum tier)", () => {
    expect(result.coverageE).toBe(300_000);
    expect(result.liabilityTier).toBe("minimum");
  });

  it("Coverage F = $5K (flat default)", () => {
    expect(result.coverageF).toBe(5_000);
  });

  it("Coverage D meets the 30%-of-C floor", () => {
    expect(result.coverageD).toBeGreaterThanOrEqual(7_500);
  });

  it("no scheduled items required", () => {
    const flagged = result.scheduledItems.filter((s) => s.recommendation === "schedule");
    expect(flagged).toHaveLength(0);
    expect(result.totalScheduledRiderCostAnnual).toBe(0);
  });

  it("estimated annual premium is in a defensible $100–$400 range", () => {
    expect(result.estimatedAnnualPremium.low).toBeGreaterThanOrEqual(100);
    expect(result.estimatedAnnualPremium.high).toBeLessThan(450);
  });
});

describe("computeRentersInsuranceCoverage — high-value scheduling", () => {
  // $5K engagement ring, $4K bicycle, $3K firearms, $2K musical instruments.
  // Each exceeds its sub-limit; the calculator should flag all four.
  const result = computeRentersInsuranceCoverage({
    inventory: {
      furniture: 8_000,
      electronics: 5_000,
      clothing: 4_000,
      kitchenware: 2_000,
      other: 6_000,
      jewelry: 5_000,
      firearms: 3_000,
      musicalInstruments: 2_000,
      bicycles: 4_000,
    },
    netWorth: 500_000,
    monthlyRent: 2_500,
    localHotelRatePerNight: 250,
  });

  it("flags jewelry above $1,500 sub-limit", () => {
    const j = result.scheduledItems.find((s) => s.category === "jewelry");
    expect(j?.recommendation).toBe("schedule");
    expect(j?.subLimit).toBe(ISO_HO00_04_SUBLIMITS.jewelry);
  });

  it("flags firearms above $2,500 sub-limit", () => {
    const f = result.scheduledItems.find((s) => s.category === "firearms");
    expect(f?.recommendation).toBe("schedule");
  });

  it("flags musical instruments and bicycles above $1,500 catch-all", () => {
    const m = result.scheduledItems.find((s) => s.category === "musicalInstruments");
    const b = result.scheduledItems.find((s) => s.category === "bicycles");
    expect(m?.recommendation).toBe("schedule");
    expect(b?.recommendation).toBe("schedule");
  });

  it("totalScheduledRiderCostAnnual reflects ~1.5% of total scheduled value", () => {
    // $5K + $3K + $2K + $4K = $14K → ~$210
    expect(result.totalScheduledRiderCostAnnual).toBeGreaterThan(190);
    expect(result.totalScheduledRiderCostAnnual).toBeLessThan(230);
  });
});

describe("computeRentersInsuranceCoverage — high-cost-market loss-of-use", () => {
  // SF / NYC scenario: $4K rent, $400/night hotel.
  // Monthly hotel cost ≈ $12K. Incremental ≈ $8K. With 25% buffer ≈ $10K/month.
  // 90-day requirement ≈ $30K. 30%-of-C floor on $25K = $7.5K — insufficient.
  const result = computeRentersInsuranceCoverage({
    inventory: {
      furniture: 6_000,
      electronics: 8_000,
      clothing: 5_000,
      kitchenware: 2_000,
      other: 4_000,
    },
    netWorth: 200_000,
    monthlyRent: 4_000,
    localHotelRatePerNight: 400,
  });

  it("Coverage D is bumped above the 30%-of-C floor to meet 90-day stress test", () => {
    expect(result.coverageD).toBeGreaterThan(result.coverageC * 0.30);
    expect(result.lossOfUseStressTest.sufficient).toBe(true);
  });

  it("notes flag the loss-of-use bump", () => {
    expect(result.notes.some((n) => n.includes("loss-of-use"))).toBe(true);
  });
});

describe("computeRentersInsuranceCoverage — net-worth tiers", () => {
  const baseInventory = {
    furniture: 8_000,
    electronics: 5_000,
    clothing: 4_000,
    kitchenware: 2_000,
    other: 6_000,
  };
  const baseNonNetworth = {
    inventory: baseInventory,
    monthlyRent: 2_000,
    localHotelRatePerNight: 200,
  };

  it("netWorth $100K → minimum tier ($300K)", () => {
    const r = computeRentersInsuranceCoverage({ ...baseNonNetworth, netWorth: 100_000 });
    expect(r.liabilityTier).toBe("minimum");
    expect(r.coverageE).toBe(300_000);
  });

  it("netWorth $500K → moderate tier ($500K) with umbrella suggestion", () => {
    const r = computeRentersInsuranceCoverage({ ...baseNonNetworth, netWorth: 500_000 });
    expect(r.liabilityTier).toBe("moderate");
    expect(r.coverageE).toBe(500_000);
    expect(r.liabilityRecommendation).toContain("umbrella");
  });

  it("netWorth $2M → high tier", () => {
    const r = computeRentersInsuranceCoverage({ ...baseNonNetworth, netWorth: 2_000_000 });
    expect(r.liabilityTier).toBe("high");
  });

  it("netWorth $10M → veryHigh tier with attorney guidance", () => {
    const r = computeRentersInsuranceCoverage({ ...baseNonNetworth, netWorth: 10_000_000 });
    expect(r.liabilityTier).toBe("veryHigh");
    expect(r.liabilityRecommendation).toContain("attorney");
  });
});

describe("computeRentersInsuranceCoverage — roommate guidance", () => {
  const result = computeRentersInsuranceCoverage({
    inventory: { furniture: 5_000, other: 5_000 },
    netWorth: 100_000,
    monthlyRent: 1_500,
    localHotelRatePerNight: 150,
    hasRoommate: true,
  });

  it("emits a roommate note", () => {
    expect(result.notes.some((n) => n.toLowerCase().includes("roommate"))).toBe(true);
  });
});

describe("computeRentersInsuranceCoverage — ACV warning", () => {
  const result = computeRentersInsuranceCoverage({
    inventory: { furniture: 5_000, other: 5_000 },
    netWorth: 100_000,
    monthlyRent: 1_500,
    localHotelRatePerNight: 150,
    replacementCost: false,
  });

  it("emits an ACV note recommending the RC endorsement", () => {
    expect(result.notes.some((n) => n.includes("RC endorsement"))).toBe(true);
  });
});

describe("computeRentersInsuranceCoverage — input validation", () => {
  const valid = {
    inventory: { furniture: 5_000 },
    netWorth: 100_000,
    monthlyRent: 1_500,
    localHotelRatePerNight: 150,
  };

  it("throws on negative inventory", () => {
    expect(() =>
      computeRentersInsuranceCoverage({
        ...valid,
        inventory: { furniture: -1 },
      }),
    ).toThrow(RangeError);
  });

  it("throws on negative net worth", () => {
    expect(() =>
      computeRentersInsuranceCoverage({ ...valid, netWorth: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on NaN rent", () => {
    expect(() =>
      computeRentersInsuranceCoverage({ ...valid, monthlyRent: NaN }),
    ).toThrow(TypeError);
  });
});

describe("computeRentersInsuranceCoverage — minimum Coverage C floor", () => {
  // Tiny inventory should still produce a $15K Coverage C floor — that's the
  // operator-grade minimum for a meaningful policy.
  const result = computeRentersInsuranceCoverage({
    inventory: { other: 2_000 },
    netWorth: 50_000,
    monthlyRent: 1_000,
    localHotelRatePerNight: 100,
  });

  it("Coverage C floored at $15K", () => {
    expect(result.coverageC).toBe(15_000);
  });
});
