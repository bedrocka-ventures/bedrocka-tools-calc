import { describe, expect, it } from "vitest";

import {
  DEFAULT_HYSA_APY_PCT,
  DEFAULT_INSURANCE_COVERAGE_FACTOR,
  PERCENTILE_FACTORS,
  computePetEmergencyFund,
} from "./pet-emergency-fund";

/**
 * Hand-verified reference scenario — $5,000 major bill, 90th-percentile
 * coverage, $2,000 already saved, $300/mo, 33% annual claim probability, the
 * default 4.5% HYSA APY, no insurance:
 *
 *   percentileFactor          = 1.4                       (90th)
 *   recommendedFund           = 5,000 × 1.4 = 7,000.00
 *   gap                       = 7,000 − 2,000 = 5,000.00
 *   monthsToTarget            = ceil(5,000 / 300) = ceil(16.66…) = 17
 *   expectedAnnualClaimCost   = 0.33 × 5,000 = 1,650.00
 *   annualHysaInterest        = 7,000 × 0.045 = 315.00
 *   monthlyRateToFundIn12Mo   = 5,000 / 12 = 416.67
 *   selfInsuranceCheaper?     = 416.67 <= 0 → false       (no premium given)
 */

describe("computePetEmergencyFund — reference scenario ($5k bill, 90th, $2k saved, $300/mo)", () => {
  const r = computePetEmergencyFund({
    targetMajorBillCost: 5_000,
    coveragePercentile: 90,
    currentBalance: 2_000,
    monthlySavings: 300,
    annualClaimProbabilityPct: 33,
  });

  it("sizes the fund to the 90th-percentile factor (1.4 → $7,000)", () => {
    expect(r.percentileFactor).toBe(1.4);
    expect(r.recommendedFund).toBe(7_000);
  });

  it("computes the gap to the target ($7,000 − $2,000 = $5,000)", () => {
    expect(r.gap).toBe(5_000);
  });

  it("rounds months-to-target UP (ceil(5,000 / 300) = 17)", () => {
    expect(r.monthsToTarget).toBe(17);
  });

  it("computes the expected annual claim cost (33% × $5,000 = $1,650)", () => {
    expect(r.expectedAnnualClaimCost).toBe(1_650);
  });

  it("computes HYSA interest on a fully-funded balance (4.5% × $7,000 = $315)", () => {
    expect(r.annualHysaInterest).toBe(315);
  });

  it("computes the 12-month funding rate ($5,000 / 12 = $416.67)", () => {
    expect(r.monthlyRateToFundIn12Months).toBe(416.67);
  });

  it("with no premium given, self-insurance is not flagged cheaper", () => {
    expect(r.selfInsuranceCheaperThanPremium).toBe(false);
  });
});

describe("computePetEmergencyFund — percentile factors", () => {
  const base = {
    targetMajorBillCost: 5_000,
    currentBalance: 0,
    monthlySavings: 100,
    annualClaimProbabilityPct: 20,
  };

  it("75th percentile uses a 1.0× factor ($5,000)", () => {
    const r = computePetEmergencyFund({ ...base, coveragePercentile: 75 });
    expect(r.percentileFactor).toBe(1.0);
    expect(r.recommendedFund).toBe(5_000);
  });

  it("90th percentile uses a 1.4× factor ($7,000)", () => {
    const r = computePetEmergencyFund({ ...base, coveragePercentile: 90 });
    expect(r.percentileFactor).toBe(1.4);
    expect(r.recommendedFund).toBe(7_000);
  });

  it("95th percentile uses a 1.8× factor ($9,000)", () => {
    const r = computePetEmergencyFund({ ...base, coveragePercentile: 95 });
    expect(r.percentileFactor).toBe(1.8);
    expect(r.recommendedFund).toBe(9_000);
  });

  it("the exported PERCENTILE_FACTORS map matches the documented heuristics", () => {
    expect(PERCENTILE_FACTORS).toEqual({ 75: 1.0, 90: 1.4, 95: 1.8 });
  });
});

describe("computePetEmergencyFund — insurance reduces the self-funded portion", () => {
  it("default 80% reimbursement leaves only the 20% out-of-pocket share to fund", () => {
    // baseFund = 5,000 × 1.4 = 7,000; insured → 7,000 × (1 − 0.8) = 1,400.
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 0,
      monthlySavings: 100,
      annualClaimProbabilityPct: 33,
      hasInsurance: true,
    });
    expect(r.recommendedFund).toBe(1_400);
    expect(r.gap).toBe(1_400);
    // HYSA interest follows the reduced fund: 1,400 × 0.045 = 63.
    expect(r.annualHysaInterest).toBe(63);
    expect(DEFAULT_INSURANCE_COVERAGE_FACTOR).toBe(0.8);
  });

  it("a custom 50% reimbursement halves the self-funded portion", () => {
    // baseFund = 5,000 × 1.0 = 5,000; insured 50% → 2,500.
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 75,
      currentBalance: 0,
      monthlySavings: 100,
      annualClaimProbabilityPct: 33,
      hasInsurance: true,
      insuranceCoverageFactor: 0.5,
    });
    expect(r.recommendedFund).toBe(2_500);
  });

  it("hasInsurance=false ignores the coverage factor entirely", () => {
    const insuredOff = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 0,
      monthlySavings: 100,
      annualClaimProbabilityPct: 33,
      hasInsurance: false,
      insuranceCoverageFactor: 0.8,
    });
    expect(insuredOff.recommendedFund).toBe(7_000); // full base fund
  });
});

describe("computePetEmergencyFund — gap, months, and sentinels", () => {
  it("gap floors at 0 when the balance already exceeds the recommended fund", () => {
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 75, // fund 5,000
      currentBalance: 8_000, // over-funded
      monthlySavings: 300,
      annualClaimProbabilityPct: 33,
    });
    expect(r.recommendedFund).toBe(5_000);
    expect(r.gap).toBe(0);
  });

  it("monthsToTarget is 0 when the fund is already fully funded", () => {
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 75,
      currentBalance: 5_000,
      monthlySavings: 0,
      annualClaimProbabilityPct: 33,
    });
    expect(r.gap).toBe(0);
    expect(r.monthsToTarget).toBe(0);
  });

  it("monthsToTarget is the −1 sentinel when there is a gap but $0/mo saved", () => {
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90, // fund 7,000
      currentBalance: 1_000,
      monthlySavings: 0,
      annualClaimProbabilityPct: 33,
    });
    expect(r.gap).toBe(6_000);
    expect(r.monthsToTarget).toBe(-1);
  });
});

describe("computePetEmergencyFund — self-insure vs premium verdict", () => {
  it("flags self-insurance cheaper when the 12-month rate is <= the premium", () => {
    // gap 5,000 → 12-month rate 416.67; premium 500 → 416.67 <= 500 → true.
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 2_000,
      monthlySavings: 300,
      annualClaimProbabilityPct: 33,
      comparisonMonthlyPremium: 500,
    });
    expect(r.monthlyRateToFundIn12Months).toBe(416.67);
    expect(r.selfInsuranceCheaperThanPremium).toBe(true);
  });

  it("flags premium cheaper when the 12-month rate exceeds the premium", () => {
    // Same gap / 12-month rate 416.67; premium 55 → 416.67 > 55 → false.
    const r = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 2_000,
      monthlySavings: 300,
      annualClaimProbabilityPct: 33,
      comparisonMonthlyPremium: 55,
    });
    expect(r.selfInsuranceCheaperThanPremium).toBe(false);
  });
});

describe("computePetEmergencyFund — defaults", () => {
  it("omitting hysaApyPct uses the documented 4.5% default", () => {
    const withDefault = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 2_000,
      monthlySavings: 300,
      annualClaimProbabilityPct: 33,
    });
    const explicit = computePetEmergencyFund({
      targetMajorBillCost: 5_000,
      coveragePercentile: 90,
      currentBalance: 2_000,
      monthlySavings: 300,
      annualClaimProbabilityPct: 33,
      hysaApyPct: DEFAULT_HYSA_APY_PCT,
    });
    expect(withDefault).toEqual(explicit);
    expect(DEFAULT_HYSA_APY_PCT).toBe(4.5);
  });
});

describe("computePetEmergencyFund — validation", () => {
  const ok = {
    targetMajorBillCost: 5_000,
    coveragePercentile: 90 as const,
    currentBalance: 2_000,
    monthlySavings: 300,
    annualClaimProbabilityPct: 33,
  };

  it("throws RangeError on a non-positive major-bill cost", () => {
    expect(() => computePetEmergencyFund({ ...ok, targetMajorBillCost: 0 })).toThrow(RangeError);
    expect(() => computePetEmergencyFund({ ...ok, targetMajorBillCost: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on an invalid coverage percentile", () => {
    expect(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      computePetEmergencyFund({ ...ok, coveragePercentile: 80 as any }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative balance or negative savings", () => {
    expect(() => computePetEmergencyFund({ ...ok, currentBalance: -1 })).toThrow(RangeError);
    expect(() => computePetEmergencyFund({ ...ok, monthlySavings: -50 })).toThrow(RangeError);
  });

  it("throws RangeError when annualClaimProbabilityPct is outside 0–100", () => {
    expect(() => computePetEmergencyFund({ ...ok, annualClaimProbabilityPct: -1 })).toThrow(
      RangeError,
    );
    expect(() => computePetEmergencyFund({ ...ok, annualClaimProbabilityPct: 101 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when hysaApyPct is outside 0–20", () => {
    expect(() => computePetEmergencyFund({ ...ok, hysaApyPct: -0.5 })).toThrow(RangeError);
    expect(() => computePetEmergencyFund({ ...ok, hysaApyPct: 25 })).toThrow(RangeError);
  });

  it("throws RangeError when insuranceCoverageFactor is outside 0–1", () => {
    expect(() => computePetEmergencyFund({ ...ok, insuranceCoverageFactor: -0.1 })).toThrow(
      RangeError,
    );
    expect(() => computePetEmergencyFund({ ...ok, insuranceCoverageFactor: 1.5 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a negative comparison premium", () => {
    expect(() => computePetEmergencyFund({ ...ok, comparisonMonthlyPremium: -10 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computePetEmergencyFund({ ...ok, targetMajorBillCost: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() =>
      computePetEmergencyFund({ ...ok, annualClaimProbabilityPct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
