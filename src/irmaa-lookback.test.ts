import { describe, expect, it } from "vitest";

import {
  IRMAA_TIERS_2026_MFJ,
  IRMAA_TIERS_2026_SINGLE,
  computeIrmaaLookback,
} from "./irmaa-lookback";

/**
 * Hand-verified reference figures for the documented 2026 schedules.
 *
 * Annual surcharge per tier = (partBMonthly + partDMonthly) × 12:
 *   tier 0: (0      + 0    ) × 12 = 0.00       (no surcharge)
 *   tier 1: (74.0   + 13.7 ) × 12 = 1,052.40   (87.70 / mo)
 *   tier 2: (185.0  + 35.3 ) × 12 = 2,643.60   (220.30 / mo)
 *   tier 3: (295.9  + 57.0 ) × 12 = 4,234.80   (352.90 / mo)
 *   tier 4: (406.9  + 78.6 ) × 12 = 5,826.00   (485.50 / mo)
 *   tier 5: (443.9  + 85.8 ) × 12 = 6,356.40   (529.70 / mo)
 *
 * SINGLE floors: 0 · 106,000 · 133,000 · 167,000 · 200,000 · 500,000
 * MFJ    floors: 0 · 212,000 · 266,000 · 334,000 · 400,000 · 750,000
 */

const TIER1_ANNUAL = 1_052.4;
const TIER2_ANNUAL = 2_643.6;
const TIER4_ANNUAL = 5_826.0;
const TIER5_ANNUAL = 6_356.4;

describe("computeIrmaaLookback — tier lookup at boundary values (single)", () => {
  it("MAGI just below a floor stays in the lower tier", () => {
    // 132,999 < 133,000 floor → still tier 1
    const r = computeIrmaaLookback({ magi: 132_999, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(1);
    expect(r.baseAnnualSurcharge).toBe(TIER1_ANNUAL);
  });

  it("MAGI exactly at a floor is in that tier (floor is inclusive)", () => {
    const r = computeIrmaaLookback({ magi: 133_000, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(2);
    expect(r.baseAnnualSurcharge).toBe(TIER2_ANNUAL);
  });

  it("MAGI just above a floor is in the higher tier", () => {
    const r = computeIrmaaLookback({ magi: 133_001, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(2);
    expect(r.baseAnnualSurcharge).toBe(TIER2_ANNUAL);
  });

  it("the first surcharge floor (106,000) starts tier 1", () => {
    expect(computeIrmaaLookback({ magi: 105_999, filingStatus: "single" }).baseTierIndex).toBe(0);
    expect(computeIrmaaLookback({ magi: 106_000, filingStatus: "single" }).baseTierIndex).toBe(1);
  });
});

describe("computeIrmaaLookback — no-surcharge tier", () => {
  it("MAGI below tier 1 lands in tier index 0 with a $0 surcharge", () => {
    const r = computeIrmaaLookback({ magi: 80_000, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(0);
    expect(r.baseAnnualSurcharge).toBe(0);
    expect(r.postConversionTierIndex).toBe(0);
    expect(r.surchargeIncrease).toBe(0);
    expect(r.crossesTier).toBe(false);
  });

  it("MAGI of 0 is tier 0", () => {
    const r = computeIrmaaLookback({ magi: 0, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(0);
    expect(r.baseAnnualSurcharge).toBe(0);
  });
});

describe("computeIrmaaLookback — conversion crosses a tier", () => {
  it("a conversion that pushes MAGI up a tier reports the increase and crossesTier", () => {
    // base 100,000 (tier 0, $0) + 40,000 conversion → 140,000 (tier 2, 2,643.60)
    const r = computeIrmaaLookback({
      magi: 100_000,
      filingStatus: "single",
      conversionAmount: 40_000,
    });
    expect(r.baseTierIndex).toBe(0);
    expect(r.baseAnnualSurcharge).toBe(0);
    expect(r.postConversionMagi).toBe(140_000);
    expect(r.postConversionTierIndex).toBe(2);
    expect(r.postConversionAnnualSurcharge).toBe(TIER2_ANNUAL);
    expect(r.surchargeIncrease).toBe(TIER2_ANNUAL); // 2,643.60 − 0
    expect(r.crossesTier).toBe(true);
  });

  it("the $1 cliff: 132,999 base + $2 conversion jumps tier 1 → tier 2", () => {
    const r = computeIrmaaLookback({
      magi: 132_999,
      filingStatus: "single",
      conversionAmount: 2,
    });
    expect(r.baseTierIndex).toBe(1);
    expect(r.postConversionTierIndex).toBe(2);
    expect(r.crossesTier).toBe(true);
    // The whole-tier jump: 2,643.60 − 1,052.40 = 1,591.20 for $2 of income.
    expect(r.surchargeIncrease).toBe(1_591.2);
  });
});

describe("computeIrmaaLookback — conversion stays within a tier", () => {
  it("a conversion that does not cross a boundary reports zero increase", () => {
    // base 110,000 (tier 1) + 10,000 → 120,000, still tier 1 (< 133,000)
    const r = computeIrmaaLookback({
      magi: 110_000,
      filingStatus: "single",
      conversionAmount: 10_000,
    });
    expect(r.baseTierIndex).toBe(1);
    expect(r.postConversionTierIndex).toBe(1);
    expect(r.surchargeIncrease).toBe(0);
    expect(r.crossesTier).toBe(false);
  });

  it("no conversion (default 0) leaves post = base", () => {
    const r = computeIrmaaLookback({ magi: 175_000, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(3);
    expect(r.postConversionTierIndex).toBe(3);
    expect(r.postConversionMagi).toBe(175_000);
    expect(r.surchargeIncrease).toBe(0);
    expect(r.crossesTier).toBe(false);
  });
});

describe("computeIrmaaLookback — affected premium year (2-year lookback)", () => {
  it("affectedPremiumYear is conversionYear + 2", () => {
    expect(
      computeIrmaaLookback({ magi: 100_000, filingStatus: "single", conversionYear: 2025 })
        .affectedPremiumYear,
    ).toBe(2027);
    expect(
      computeIrmaaLookback({ magi: 100_000, filingStatus: "single", conversionYear: 2030 })
        .affectedPremiumYear,
    ).toBe(2032);
  });

  it("defaults conversionYear to 2025 → affected year 2027", () => {
    expect(computeIrmaaLookback({ magi: 100_000, filingStatus: "single" }).affectedPremiumYear).toBe(
      2027,
    );
  });
});

describe("computeIrmaaLookback — headroom to next tier", () => {
  it("headroom is nextTierFloor − magi within a tier", () => {
    // 120,000 is tier 1; next floor is 133,000 → headroom 13,000
    const r = computeIrmaaLookback({ magi: 120_000, filingStatus: "single" });
    expect(r.headroomToNextTier).toBe(13_000);
  });

  it("headroom from tier 0 is the distance to the first surcharge floor", () => {
    // 90,000 is tier 0; next floor 106,000 → headroom 16,000
    const r = computeIrmaaLookback({ magi: 90_000, filingStatus: "single" });
    expect(r.headroomToNextTier).toBe(16_000);
  });
});

describe("computeIrmaaLookback — MFJ vs single thresholds differ", () => {
  it("160,000 MAGI is tier 2 for single but tier 0 (no surcharge) for MFJ", () => {
    const single = computeIrmaaLookback({ magi: 160_000, filingStatus: "single" });
    const mfj = computeIrmaaLookback({ magi: 160_000, filingStatus: "mfj" });
    expect(single.baseTierIndex).toBe(2);
    expect(single.baseAnnualSurcharge).toBe(TIER2_ANNUAL);
    expect(mfj.baseTierIndex).toBe(0);
    expect(mfj.baseAnnualSurcharge).toBe(0);
  });

  it("MFJ tier 1 starts at the documented 212,000 floor", () => {
    expect(computeIrmaaLookback({ magi: 211_999, filingStatus: "mfj" }).baseTierIndex).toBe(0);
    expect(computeIrmaaLookback({ magi: 212_000, filingStatus: "mfj" }).baseTierIndex).toBe(1);
    expect(computeIrmaaLookback({ magi: 212_000, filingStatus: "mfj" }).baseAnnualSurcharge).toBe(
      TIER1_ANNUAL,
    );
  });
});

describe("computeIrmaaLookback — top tier (no headroom)", () => {
  it("single MAGI above 500,000 is the top tier with zero headroom", () => {
    const r = computeIrmaaLookback({ magi: 600_000, filingStatus: "single" });
    expect(r.baseTierIndex).toBe(5);
    expect(r.baseAnnualSurcharge).toBe(TIER5_ANNUAL);
    expect(r.headroomToNextTier).toBe(0);
  });

  it("a conversion at the top tier cannot cross higher (increase 0)", () => {
    const r = computeIrmaaLookback({
      magi: 520_000,
      filingStatus: "single",
      conversionAmount: 100_000,
    });
    expect(r.baseTierIndex).toBe(5);
    expect(r.postConversionTierIndex).toBe(5);
    expect(r.surchargeIncrease).toBe(0);
    expect(r.crossesTier).toBe(false);
    expect(r.headroomToNextTier).toBe(0);
  });
});

describe("computeIrmaaLookback — multi-tier jump + custom tiers", () => {
  it("a large conversion can jump several tiers (tier 0 → tier 4)", () => {
    // base 95,000 (tier 0) + 110,000 → 205,000 (tier 4)
    const r = computeIrmaaLookback({
      magi: 95_000,
      filingStatus: "single",
      conversionAmount: 110_000,
    });
    expect(r.baseTierIndex).toBe(0);
    expect(r.postConversionTierIndex).toBe(4);
    expect(r.surchargeIncrease).toBe(TIER4_ANNUAL); // 5,826.00 − 0
    expect(r.crossesTier).toBe(true);
  });

  it("honors a user-supplied tier schedule", () => {
    const tiers = [
      { floor: 0, partBMonthly: 0, partDMonthly: 0 },
      { floor: 50_000, partBMonthly: 100, partDMonthly: 20 },
    ];
    const r = computeIrmaaLookback({ magi: 60_000, filingStatus: "single", tiers });
    expect(r.baseTierIndex).toBe(1);
    expect(r.baseAnnualSurcharge).toBe(1_440); // (100 + 20) × 12
    expect(r.headroomToNextTier).toBe(0); // already at top of this 2-tier schedule
  });

  it("default schedules expose the documented 2026 floors", () => {
    expect(IRMAA_TIERS_2026_SINGLE[1]!.floor).toBe(106_000);
    expect(IRMAA_TIERS_2026_SINGLE[5]!.floor).toBe(500_000);
    expect(IRMAA_TIERS_2026_MFJ[1]!.floor).toBe(212_000);
    expect(IRMAA_TIERS_2026_MFJ[5]!.floor).toBe(750_000);
  });
});

describe("computeIrmaaLookback — validation", () => {
  it("throws RangeError on negative MAGI or conversion", () => {
    expect(() => computeIrmaaLookback({ magi: -1, filingStatus: "single" })).toThrow(RangeError);
    expect(() =>
      computeIrmaaLookback({ magi: 100_000, filingStatus: "single", conversionAmount: -5 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeIrmaaLookback({ magi: Number.NaN, filingStatus: "single" })).toThrow(
      TypeError,
    );
    expect(() =>
      computeIrmaaLookback({
        magi: 100_000,
        filingStatus: "single",
        conversionAmount: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(TypeError);
  });

  it("throws RangeError on an invalid filing status", () => {
    expect(() =>
      // @ts-expect-error — testing runtime guard against a bad status
      computeIrmaaLookback({ magi: 100_000, filingStatus: "hoh" }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an out-of-range or non-integer conversion year", () => {
    expect(() =>
      computeIrmaaLookback({ magi: 100_000, filingStatus: "single", conversionYear: 1800 }),
    ).toThrow(RangeError);
    expect(() =>
      computeIrmaaLookback({ magi: 100_000, filingStatus: "single", conversionYear: 2025.5 }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an empty or unsorted tier schedule", () => {
    expect(() => computeIrmaaLookback({ magi: 100_000, filingStatus: "single", tiers: [] })).toThrow(
      RangeError,
    );
    expect(() =>
      computeIrmaaLookback({
        magi: 100_000,
        filingStatus: "single",
        tiers: [
          { floor: 0, partBMonthly: 0, partDMonthly: 0 },
          { floor: 0, partBMonthly: 10, partDMonthly: 5 },
        ],
      }),
    ).toThrow(RangeError);
  });
});
