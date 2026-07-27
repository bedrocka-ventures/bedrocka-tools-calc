import { describe, expect, it } from "vitest";

import { DEFAULT_SHARED_CUSTODY_THRESHOLD, computeChildSupport } from "./child-support";

/**
 * Hand-verified reference scenario — Income Shares, obligor $4,000 + custodial
 * $2,000, state basic obligation $1,200 for 2 children, $200/mo health +
 * $400/mo childcare add-ons, 80 overnights (below the 92 default threshold):
 *
 *   combinedIncome      = 4,000 + 2,000          = 6,000.00
 *   obligorIncomeShare  = 4,000 / 6,000          = 0.66666… → 66.67%
 *   baseObligation      = 1,200 × 0.66666…       = 800.00
 *   addOns total        = 200 + 400              = 600
 *   addOnsApportioned   = 600 × 0.66666…         = 400.00
 *   overnights 80 ≤ 92  → sharedCustodyAdjustmentPct = 0
 *   monthlyObligation   = (800 + 400) × 1        = 1,200.00
 *   annualObligation    = 1,200 × 12             = 14,400.00
 */
describe("computeChildSupport — income-shares reference scenario", () => {
  const r = computeChildSupport({
    model: "income-shares",
    obligorMonthlyIncome: 4_000,
    custodialMonthlyIncome: 2_000,
    numChildren: 2,
    basicObligation: 1_200,
    overnights: 80,
    healthInsurancePremium: 200,
    childcareCost: 400,
  });

  it("combines both incomes and computes the obligor income share", () => {
    expect(r.combinedIncome).toBe(6_000);
    expect(r.obligorIncomeSharePct).toBe(66.67);
  });

  it("apportions the basic obligation by income share", () => {
    expect(r.baseObligation).toBe(800);
  });

  it("apportions add-ons (health + childcare) by income share", () => {
    expect(r.addOnsApportioned).toBe(400); // 600 × 0.6667
  });

  it("applies no shared-custody adjustment below the threshold", () => {
    expect(r.sharedCustodyAdjustmentPct).toBe(0);
  });

  it("totals monthly + annual obligation", () => {
    expect(r.monthlyObligation).toBe(1_200);
    expect(r.annualObligation).toBe(14_400);
    expect(r.model).toBe("income-shares");
  });
});

describe("computeChildSupport — percentage of obligor income", () => {
  it("uses only the obligor's income at the state percentage; custodial ignored", () => {
    // obligor $4,000 × 20% = $800 base; add-ons added IN FULL (not apportioned)
    const r = computeChildSupport({
      model: "percentage-obligor",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000, // ignored for this model
      numChildren: 2,
      obligorPercentagePct: 20,
      healthInsurancePremium: 150,
      childcareCost: 250,
    });
    expect(r.combinedIncome).toBe(4_000); // obligor only
    expect(r.obligorIncomeSharePct).toBe(100);
    expect(r.baseObligation).toBe(800); // 4,000 × 0.20
    expect(r.addOnsApportioned).toBe(400); // 150 + 250 in FULL
    expect(r.monthlyObligation).toBe(1_200); // (800 + 400) × 1
    expect(r.annualObligation).toBe(14_400);
  });

  it("ignores custodial income entirely (same result regardless of its value)", () => {
    const base = {
      model: "percentage-obligor" as const,
      obligorMonthlyIncome: 5_000,
      numChildren: 1,
      obligorPercentagePct: 17,
    };
    const a = computeChildSupport({ ...base, custodialMonthlyIncome: 0 });
    const b = computeChildSupport({ ...base, custodialMonthlyIncome: 9_999 });
    expect(a.monthlyObligation).toBe(b.monthlyObligation);
    expect(a.monthlyObligation).toBe(850); // 5,000 × 0.17
  });
});

describe("computeChildSupport — melson formula", () => {
  it("reserves a self-support amount, apportions primary need, then adds SOLA", () => {
    // obligor $5,000, custodial $3,000 → combined 8,000; share = 0.625
    // available  = 5,000 − 1,500 (reserve) = 3,500
    // primary    = 1,600 (basic) × 0.625   = 1,000.00
    // sola       = 3,500 × 10%             = 350.00
    // base       = 1,000 + 350             = 1,350.00
    // add-ons    = (100 + 300) × 0.625     = 250.00
    // overnights 0 → no adjustment
    // monthly    = (1,350 + 250) × 1       = 1,600.00
    const r = computeChildSupport({
      model: "melson",
      obligorMonthlyIncome: 5_000,
      custodialMonthlyIncome: 3_000,
      numChildren: 2,
      basicObligation: 1_600,
      selfSupportReserve: 1_500,
      solaPct: 10,
      healthInsurancePremium: 100,
      childcareCost: 300,
    });
    expect(r.combinedIncome).toBe(8_000);
    expect(r.obligorIncomeSharePct).toBe(62.5);
    expect(r.baseObligation).toBe(1_350);
    expect(r.addOnsApportioned).toBe(250);
    expect(r.monthlyObligation).toBe(1_600);
    expect(r.annualObligation).toBe(19_200);
  });

  it("a higher self-support reserve lowers the SOLA component and the obligation", () => {
    const common = {
      model: "melson" as const,
      obligorMonthlyIncome: 5_000,
      custodialMonthlyIncome: 3_000,
      numChildren: 2,
      basicObligation: 1_600,
      solaPct: 10,
    };
    const lowReserve = computeChildSupport({ ...common, selfSupportReserve: 1_000 });
    const highReserve = computeChildSupport({ ...common, selfSupportReserve: 2_500 });
    expect(highReserve.monthlyObligation).toBeLessThan(lowReserve.monthlyObligation);
    // available drops by 1,500 → SOLA drops by 1,500 × 10% = 150
    expect(lowReserve.monthlyObligation - highReserve.monthlyObligation).toBe(150);
  });

  it("clamps available income at 0 when the reserve exceeds obligor income (SOLA = 0)", () => {
    // reserve > income → available = 0 → sola = 0; only the primary need remains
    const r = computeChildSupport({
      model: "melson",
      obligorMonthlyIncome: 2_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 1,
      basicObligation: 1_000,
      selfSupportReserve: 3_000, // exceeds income
      solaPct: 15,
    });
    // share = 0.5; primary = 1,000 × 0.5 = 500; sola = 0; base = 500
    expect(r.baseObligation).toBe(500);
    expect(r.monthlyObligation).toBe(500);
  });
});

describe("computeChildSupport — shared-custody adjustment", () => {
  it("does not engage at or below the threshold", () => {
    const atThreshold = computeChildSupport({
      model: "income-shares",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 2,
      basicObligation: 1_200,
      overnights: DEFAULT_SHARED_CUSTODY_THRESHOLD, // exactly 92
    });
    expect(atThreshold.sharedCustodyAdjustmentPct).toBe(0);
    expect(atThreshold.monthlyObligation).toBe(800); // no add-ons, no reduction
  });

  it("reduces the obligation linearly above the threshold", () => {
    // threshold 92, overnights 183 → (183 − 92)/(365 − 92) × 50
    //   = 91 / 273 × 50 = 16.666… → 16.67%
    // base = 1,200 × 0.6667 = 800; reduced = 800 × (1 − 0.166666…) = 666.67
    const r = computeChildSupport({
      model: "income-shares",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 2,
      basicObligation: 1_200,
      overnights: 183,
    });
    expect(r.sharedCustodyAdjustmentPct).toBe(16.67);
    expect(r.monthlyObligation).toBe(666.67);
  });

  it("caps the reduction at 50% even near a full year of overnights", () => {
    const r = computeChildSupport({
      model: "income-shares",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 2,
      basicObligation: 1_200,
      overnights: 365, // maximum
    });
    expect(r.sharedCustodyAdjustmentPct).toBe(50);
    expect(r.monthlyObligation).toBe(400); // 800 × 0.5
  });

  it("honors a custom threshold", () => {
    // threshold 128, overnights 128 → no adjustment (at threshold)
    const r = computeChildSupport({
      model: "income-shares",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 2,
      basicObligation: 1_200,
      overnights: 128,
      sharedCustodyThreshold: 128,
    });
    expect(r.sharedCustodyAdjustmentPct).toBe(0);
  });
});

describe("computeChildSupport — edge cases", () => {
  it("defaults overnights / add-ons / threshold when omitted", () => {
    const r = computeChildSupport({
      model: "income-shares",
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      numChildren: 2,
      basicObligation: 1_200,
    });
    expect(r.sharedCustodyAdjustmentPct).toBe(0); // overnights default 0
    expect(r.addOnsApportioned).toBe(0); // add-ons default 0
    expect(r.monthlyObligation).toBe(800);
  });

  it("floors the monthly obligation at 0 (never negative)", () => {
    // percentage-obligor at 0% with no add-ons → obligation 0, not negative
    const r = computeChildSupport({
      model: "percentage-obligor",
      obligorMonthlyIncome: 3_000,
      custodialMonthlyIncome: 0,
      numChildren: 1,
      obligorPercentagePct: 0,
    });
    expect(r.monthlyObligation).toBe(0);
    expect(r.annualObligation).toBe(0);
  });

  it("annual obligation is always 12× the monthly obligation", () => {
    const r = computeChildSupport({
      model: "melson",
      obligorMonthlyIncome: 6_500,
      custodialMonthlyIncome: 2_500,
      numChildren: 3,
      basicObligation: 2_100,
      selfSupportReserve: 1_400,
      solaPct: 12,
      healthInsurancePremium: 175,
      childcareCost: 525,
      overnights: 110,
      sharedCustodyThreshold: 92,
    });
    expect(r.annualObligation).toBe(round2(r.monthlyObligation * 12));
  });
});

describe("computeChildSupport — validation", () => {
  it("throws RangeError on an unknown model", () => {
    expect(() =>
      computeChildSupport({
        // @ts-expect-error — exercising the runtime guard with a bad model
        model: "guesswork",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when a model-required field is missing", () => {
    // income-shares without basicObligation
    expect(() =>
      computeChildSupport({
        model: "income-shares",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
      }),
    ).toThrow(RangeError);

    // percentage-obligor without obligorPercentagePct
    expect(() =>
      computeChildSupport({
        model: "percentage-obligor",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 0,
        numChildren: 1,
      }),
    ).toThrow(RangeError);

    // melson without selfSupportReserve
    expect(() =>
      computeChildSupport({
        model: "melson",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
        basicObligation: 1_000,
        solaPct: 10,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on out-of-range model parameters", () => {
    // obligor percentage above the cap
    expect(() =>
      computeChildSupport({
        model: "percentage-obligor",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 0,
        numChildren: 1,
        obligorPercentagePct: 75,
      }),
    ).toThrow(RangeError);

    // SOLA percentage above the cap
    expect(() =>
      computeChildSupport({
        model: "melson",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
        basicObligation: 1_000,
        selfSupportReserve: 1_500,
        solaPct: 45,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on bad numChildren / overnights ranges", () => {
    const base = {
      model: "income-shares" as const,
      obligorMonthlyIncome: 4_000,
      custodialMonthlyIncome: 2_000,
      basicObligation: 1_200,
    };
    expect(() => computeChildSupport({ ...base, numChildren: 0 })).toThrow(RangeError);
    expect(() => computeChildSupport({ ...base, numChildren: 11 })).toThrow(RangeError);
    expect(() => computeChildSupport({ ...base, numChildren: 2.5 })).toThrow(RangeError);
    expect(() => computeChildSupport({ ...base, numChildren: 2, overnights: 400 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a non-positive obligor income or negative custodial income", () => {
    expect(() =>
      computeChildSupport({
        model: "income-shares",
        obligorMonthlyIncome: 0,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
        basicObligation: 1_000,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeChildSupport({
        model: "income-shares",
        obligorMonthlyIncome: 4_000,
        custodialMonthlyIncome: -1,
        numChildren: 1,
        basicObligation: 1_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeChildSupport({
        model: "income-shares",
        obligorMonthlyIncome: Number.NaN,
        custodialMonthlyIncome: 2_000,
        numChildren: 1,
        basicObligation: 1_000,
      }),
    ).toThrow(TypeError);
  });
});

// Local mirror of the engine's cent rounding, for the annual === 12× monthly assertion.
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
