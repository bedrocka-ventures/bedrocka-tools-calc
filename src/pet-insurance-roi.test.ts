import { describe, expect, it } from "vitest";

import {
  DEFAULT_PET_INSURANCE_YEARS,
  computePetInsuranceROI,
  type PetInsuranceROIInputs,
} from "./pet-insurance-roi";

/**
 * Reference scenario — the worked example baked into the page FAQ #1:
 *
 *   annualPremium       = $600
 *   claimProbabilityPct = 20%
 *   averageClaimCost    = $3,500
 *   deductible          = $500
 *   reimbursementPct    = 80%
 *   annualCoverageLimit = $15,000 (does not bind here)
 *
 *   payoutPerClaim       = min(15,000, (3,500 − 500) × 0.80) = min(15,000, 2,400) = 2,400
 *   expectedAnnualPayout = 0.20 × 2,400 = 480
 *   annualEV             = 480 − 600 = −120   → unfavorable
 */
const FAQ_INPUTS: PetInsuranceROIInputs = {
  annualPremium: 600,
  claimProbabilityPct: 20,
  averageClaimCost: 3_500,
  deductible: 500,
  reimbursementPct: 80,
  annualCoverageLimit: 15_000,
};

describe("computePetInsuranceROI — FAQ reference example", () => {
  const r = computePetInsuranceROI(FAQ_INPUTS);

  it("reproduces the documented payout, expected payout, and −$120 annual EV exactly", () => {
    expect(r.payoutPerClaim).toBe(2_400);
    expect(r.expectedAnnualPayout).toBe(480);
    expect(r.annualEV).toBe(-120);
  });

  it("flags the FAQ example as unfavorable (negative EV)", () => {
    expect(r.favorable).toBe(false);
  });

  it("defaults to a 10-year horizon", () => {
    expect(r.schedule).toHaveLength(DEFAULT_PET_INSURANCE_YEARS);
    expect(DEFAULT_PET_INSURANCE_YEARS).toBe(10);
  });

  it("with a flat premium, every year's EV is the constant −$120", () => {
    for (const row of r.schedule) {
      expect(row.premium).toBe(600);
      expect(row.expectedPayout).toBe(480);
      expect(row.ev).toBe(-120);
    }
    // 10 years × −120 = −1,200 cumulative.
    expect(r.cumulativeEV).toBe(-1_200);
  });
});

describe("computePetInsuranceROI — payout mechanics", () => {
  it("caps payoutPerClaim at the annual coverage limit", () => {
    // (20,000 − 500) × 0.90 = 17,550 reimbursable, but the limit is 10,000.
    const r = computePetInsuranceROI({
      annualPremium: 1_000,
      claimProbabilityPct: 50,
      averageClaimCost: 20_000,
      deductible: 500,
      reimbursementPct: 90,
      annualCoverageLimit: 10_000,
    });
    expect(r.payoutPerClaim).toBe(10_000); // limit binds
    expect(r.expectedAnnualPayout).toBe(5_000); // 0.50 × 10,000
  });

  it("floors payoutPerClaim at 0 when the deductible meets or exceeds the bill", () => {
    const r = computePetInsuranceROI({
      annualPremium: 400,
      claimProbabilityPct: 30,
      averageClaimCost: 500, // bill at the deductible
      deductible: 500,
      reimbursementPct: 80,
      annualCoverageLimit: 10_000,
    });
    expect(r.payoutPerClaim).toBe(0);
    expect(r.expectedAnnualPayout).toBe(0);
    expect(r.annualEV).toBe(-400); // pure premium loss
    expect(r.favorable).toBe(false);

    const rOver = computePetInsuranceROI({
      annualPremium: 400,
      claimProbabilityPct: 30,
      averageClaimCost: 300, // bill below the deductible
      deductible: 500,
      reimbursementPct: 80,
      annualCoverageLimit: 10_000,
    });
    expect(rOver.payoutPerClaim).toBe(0);
  });
});

describe("computePetInsuranceROI — favorable case", () => {
  it("reports favorable=true when expected payout exceeds the premium", () => {
    // payoutPerClaim = (6,000 − 500) × 0.90 = 4,950; expected = 0.40 × 4,950 = 1,980.
    const r = computePetInsuranceROI({
      annualPremium: 1_200,
      claimProbabilityPct: 40,
      averageClaimCost: 6_000,
      deductible: 500,
      reimbursementPct: 90,
      annualCoverageLimit: 20_000,
    });
    expect(r.payoutPerClaim).toBe(4_950);
    expect(r.expectedAnnualPayout).toBe(1_980);
    expect(r.annualEV).toBe(780); // 1,980 − 1,200
    expect(r.favorable).toBe(true);
  });
});

describe("computePetInsuranceROI — break-even claim cost", () => {
  it("solves to a gross bill where plugging it back in yields EV ≈ 0", () => {
    const r = computePetInsuranceROI(FAQ_INPUTS);
    // breakEven = 500 + 600 / (0.20 × 0.80) = 500 + 600 / 0.16 = 500 + 3,750 = 4,250.
    expect(r.breakEvenClaimCost).toBe(4_250);

    // Plug the break-even bill back in and confirm year-1 EV is ~0.
    const atBreakEven = computePetInsuranceROI({
      ...FAQ_INPUTS,
      averageClaimCost: r.breakEvenClaimCost,
    });
    expect(atBreakEven.annualEV).toBeCloseTo(0, 6);
    expect(atBreakEven.favorable).toBe(true); // EV >= 0 at exactly break-even
  });

  it("returns POSITIVE_INFINITY when claim probability is 0 (no bill ever pays off)", () => {
    const r = computePetInsuranceROI({
      ...FAQ_INPUTS,
      claimProbabilityPct: 0,
    });
    expect(r.breakEvenClaimCost).toBe(Number.POSITIVE_INFINITY);
    expect(r.expectedAnnualPayout).toBe(0);
    expect(r.favorable).toBe(false);
  });

  it("returns POSITIVE_INFINITY when reimbursement is 0 (no bill ever pays off)", () => {
    const r = computePetInsuranceROI({
      ...FAQ_INPUTS,
      reimbursementPct: 0,
    });
    expect(r.breakEvenClaimCost).toBe(Number.POSITIVE_INFINITY);
    expect(r.payoutPerClaim).toBe(0);
  });
});

describe("computePetInsuranceROI — premium growth & schedule", () => {
  it("compounds the premium across the schedule", () => {
    // 5% growth on a $600 premium: 600, 630, 661.50, 694.575→694.58, …
    const r = computePetInsuranceROI({
      ...FAQ_INPUTS,
      years: 4,
      premiumGrowthPct: 5,
    });
    expect(r.schedule).toHaveLength(4);
    expect(r.schedule[0]!.premium).toBe(600); // year 1: no growth
    expect(r.schedule[1]!.premium).toBe(630); // 600 × 1.05
    expect(r.schedule[2]!.premium).toBe(661.5); // 600 × 1.05^2
    expect(r.schedule[3]!.premium).toBe(694.58); // 600 × 1.05^3 = 694.575 → 694.58

    // Expected payout is held constant across all years.
    for (const row of r.schedule) {
      expect(row.expectedPayout).toBe(480);
    }
  });

  it("cumulativeEV equals the running sum of per-year EV", () => {
    const years = 5;
    const premiumGrowthPct = 5;
    const r = computePetInsuranceROI({ ...FAQ_INPUTS, years, premiumGrowthPct });

    // Mirror the engine exactly: accumulate the UNROUNDED per-year EV and round
    // only for display, so no per-step rounding error creeps into the total.
    const expectedAnnualPayout =
      (FAQ_INPUTS.claimProbabilityPct / 100) *
      Math.min(
        FAQ_INPUTS.annualCoverageLimit,
        Math.max(0, FAQ_INPUTS.averageClaimCost - FAQ_INPUTS.deductible) *
          (FAQ_INPUTS.reimbursementPct / 100),
      );
    let running = 0;
    for (const row of r.schedule) {
      const premium =
        FAQ_INPUTS.annualPremium * Math.pow(1 + premiumGrowthPct / 100, row.year - 1);
      running += expectedAnnualPayout - premium;
      expect(row.cumulativeEV).toBe(Math.round(running * 100) / 100);
    }
    expect(r.cumulativeEV).toBe(r.schedule[r.schedule.length - 1]!.cumulativeEV);
  });

  it("a rising premium drives EV more negative each year (FAQ inputs, 5% growth)", () => {
    const r = computePetInsuranceROI({ ...FAQ_INPUTS, years: 3, premiumGrowthPct: 5 });
    expect(r.schedule[0]!.ev).toBe(-120); // 480 − 600
    expect(r.schedule[1]!.ev).toBe(-150); // 480 − 630
    expect(r.schedule[2]!.ev).toBe(-181.5); // 480 − 661.50
    expect(r.schedule[1]!.ev).toBeLessThan(r.schedule[0]!.ev);
    expect(r.schedule[2]!.ev).toBeLessThan(r.schedule[1]!.ev);
  });
});

describe("computePetInsuranceROI — edge cases", () => {
  it("handles a 1-year horizon", () => {
    const r = computePetInsuranceROI({ ...FAQ_INPUTS, years: 1 });
    expect(r.schedule).toHaveLength(1);
    expect(r.schedule[0]!.ev).toBe(-120);
    expect(r.cumulativeEV).toBe(-120);
  });

  it("defaults premiumGrowthPct to 0 (flat premium) when omitted", () => {
    const r = computePetInsuranceROI({ ...FAQ_INPUTS, years: 3 });
    expect(r.schedule.map((row) => row.premium)).toEqual([600, 600, 600]);
  });
});

describe("computePetInsuranceROI — validation", () => {
  it("throws RangeError on a negative premium", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, annualPremium: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when claimProbabilityPct is outside 0–100", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, claimProbabilityPct: -1 })).toThrow(
      RangeError,
    );
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, claimProbabilityPct: 101 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a negative claim cost or deductible", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, averageClaimCost: -1 })).toThrow(
      RangeError,
    );
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, deductible: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when reimbursementPct is outside 0–100", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, reimbursementPct: 150 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when annualCoverageLimit is not > 0", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, annualCoverageLimit: 0 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when years is out of [1, 30] or non-integer", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, years: 0 })).toThrow(RangeError);
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, years: 31 })).toThrow(RangeError);
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, years: 5.5 })).toThrow(RangeError);
  });

  it("throws RangeError when premiumGrowthPct is outside 0–50", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, premiumGrowthPct: -1 })).toThrow(
      RangeError,
    );
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, premiumGrowthPct: 51 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computePetInsuranceROI({ ...FAQ_INPUTS, annualPremium: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() =>
      computePetInsuranceROI({ ...FAQ_INPUTS, claimProbabilityPct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
