import { describe, expect, it } from "vitest";

import {
  CATCH_UP_LIMIT_2025,
  EMPLOYEE_DEFERRAL_LIMIT_2025,
  SELF_EMPLOYED_EMPLOYER_RATE_PCT,
  TOTAL_CONTRIBUTION_LIMIT_2025,
  computeSolo401kVsSep,
} from "./solo-401k-vs-sep";

/**
 * Hand-verified reference figures, all at the 2025 statutory defaults
 * (employee deferral 23,500 · catch-up 7,500 · §415(c) total 70,000 · 20%
 * effective employer rate):
 *
 *   LOW INCOME — $80,000 net SE earnings, age 40:
 *     employeeDeferral  = min(23,500, 80,000)            = 23,500.00
 *     uncappedEmployer  = 0.20 × 80,000                  = 16,000.00
 *     employerPortion   = min(16,000, 70,000 − 23,500)   = 16,000.00
 *     solo401kTotal     = min(23,500 + 16,000, 70,000)   = 39,500.00
 *     sepIraTotal       = min(16,000, 70,000)            = 16,000.00
 *     difference        = 39,500 − 16,000                = 23,500.00  (solo wins)
 *
 *   HIGH INCOME — $400,000 net SE earnings, age 40:
 *     uncappedEmployer  = 0.20 × 400,000                 = 80,000.00
 *     solo401kTotal     = min(23,500 + min(80,000, 46,500), 70,000) = 70,000.00
 *     sepIraTotal       = min(80,000, 70,000)            = 70,000.00
 *     difference        = 0           → tie, bothCapAtLimit = true
 *
 *   CATCH-UP — $80,000 net SE earnings, age 55:
 *     effectiveTotalLimit = 77,500 · employeeDeferralCap = 31,000
 *     employeeDeferral  = min(31,000, 80,000)            = 31,000.00
 *     employerPortion   = min(16,000, 77,500 − 31,000)   = 16,000.00
 *     solo401kTotal     = min(47,000, 77,500)            = 47,000.00
 *     sepIraTotal       = min(16,000, 70,000)            = 16,000.00  (no catch-up)
 */

describe("computeSolo401kVsSep — exported 2025 limit constants", () => {
  it("year-stamped constants match the 2025 statutory figures", () => {
    expect(EMPLOYEE_DEFERRAL_LIMIT_2025).toBe(23_500);
    expect(CATCH_UP_LIMIT_2025).toBe(7_500);
    expect(TOTAL_CONTRIBUTION_LIMIT_2025).toBe(70_000);
    expect(SELF_EMPLOYED_EMPLOYER_RATE_PCT).toBe(20);
  });
});

describe("computeSolo401kVsSep — low income ($80k net, age 40)", () => {
  const r = computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 40 });

  it("Solo 401(k) stacks a flat employee deferral on the employer portion", () => {
    expect(r.solo401kEmployeeDeferral).toBe(23_500);
    expect(r.solo401kEmployerContribution).toBe(16_000); // 20% × 80,000
    expect(r.solo401kTotal).toBe(39_500);
  });

  it("SEP-IRA is employer-side only (20% × net SE earnings)", () => {
    expect(r.sepIraTotal).toBe(16_000);
  });

  it("Solo 401(k) wins by the full employee-deferral amount (~$23,500)", () => {
    expect(r.difference).toBe(23_500);
    expect(r.betterPlan).toBe("solo-401k");
  });

  it("neither plan caps at the §415(c) ceiling at this income", () => {
    expect(r.age50Plus).toBe(false);
    expect(r.bothCapAtLimit).toBe(false);
  });
});

describe("computeSolo401kVsSep — high income ($400k net, age 40) → convergence", () => {
  const r = computeSolo401kVsSep({ netSelfEmploymentEarnings: 400_000, age: 40 });

  it("both plans cap at the §415(c) limit ($70,000)", () => {
    expect(r.solo401kTotal).toBe(70_000);
    expect(r.sepIraTotal).toBe(70_000);
  });

  it("the comparison is a tie and bothCapAtLimit is true", () => {
    expect(r.difference).toBe(0);
    expect(r.betterPlan).toBe("tie");
    expect(r.bothCapAtLimit).toBe(true);
  });

  it("the Solo 401(k) employer portion is squeezed to fit under the cap", () => {
    expect(r.solo401kEmployeeDeferral).toBe(23_500);
    expect(r.solo401kEmployerContribution).toBe(46_500); // 70,000 − 23,500
  });
});

describe("computeSolo401kVsSep — age-50+ catch-up", () => {
  const young = computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 49 });
  const old = computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 50 });

  it("age 50 flips age50Plus on (boundary)", () => {
    expect(young.age50Plus).toBe(false);
    expect(old.age50Plus).toBe(true);
  });

  it("the Solo 401(k) employee deferral gains exactly the catch-up ($7,500)", () => {
    expect(old.solo401kEmployeeDeferral - young.solo401kEmployeeDeferral).toBe(7_500);
    expect(old.solo401kTotal - young.solo401kTotal).toBe(7_500);
  });

  it("the SEP-IRA gets NO catch-up — identical at 49 and 50", () => {
    expect(young.sepIraTotal).toBe(16_000);
    expect(old.sepIraTotal).toBe(16_000);
    expect(old.sepIraTotal).toBe(young.sepIraTotal);
  });

  it("at age 55 the numbers match the hand-verified catch-up scenario", () => {
    const r = computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 55 });
    expect(r.solo401kEmployeeDeferral).toBe(31_000); // 23,500 + 7,500
    expect(r.solo401kTotal).toBe(47_000);
    expect(r.sepIraTotal).toBe(16_000);
    expect(r.difference).toBe(31_000);
    expect(r.betterPlan).toBe("solo-401k");
  });
});

describe("computeSolo401kVsSep — w2DeferralElsewhere (§402(g) cross-plan cap)", () => {
  it("a partial deferral elsewhere reduces the Solo 401(k) employee deferral", () => {
    // 23,500 − 10,000 = 13,500 of deferral room left for the solo plan.
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      w2DeferralElsewhere: 10_000,
    });
    expect(r.solo401kEmployeeDeferral).toBe(13_500);
    expect(r.solo401kEmployerContribution).toBe(16_000); // employer side unaffected
    expect(r.solo401kTotal).toBe(29_500);
  });

  it("does NOT touch the SEP-IRA (employer contributions are independent of §402(g))", () => {
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      w2DeferralElsewhere: 10_000,
    });
    expect(r.sepIraTotal).toBe(16_000);
  });

  it("floors the employee deferral at 0 when the §402(g) cap is maxed elsewhere", () => {
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      w2DeferralElsewhere: 23_500,
    });
    expect(r.solo401kEmployeeDeferral).toBe(0);
    // Solo collapses to its employer side, matching the SEP — a tie at this income.
    expect(r.solo401kTotal).toBe(16_000);
    expect(r.sepIraTotal).toBe(16_000);
    expect(r.difference).toBe(0);
    expect(r.betterPlan).toBe("tie");
  });

  it("never goes negative even when deferrals elsewhere exceed the cap", () => {
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      w2DeferralElsewhere: 30_000,
    });
    expect(r.solo401kEmployeeDeferral).toBe(0);
  });
});

describe("computeSolo401kVsSep — betterPlan across income regimes", () => {
  it("low income favors the Solo 401(k)", () => {
    expect(computeSolo401kVsSep({ netSelfEmploymentEarnings: 50_000, age: 35 }).betterPlan).toBe(
      "solo-401k",
    );
  });

  it("very high income ties (both at the §415(c) ceiling)", () => {
    expect(computeSolo401kVsSep({ netSelfEmploymentEarnings: 500_000, age: 35 }).betterPlan).toBe(
      "tie",
    );
  });

  it("when the Solo 401(k) deferral is wiped out, the SEP can equal it (tie)", () => {
    // With the entire §402(g) cap used elsewhere, the solo plan offers only its
    // employer side — which equals the SEP at the same income.
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 120_000,
      age: 40,
      w2DeferralElsewhere: 23_500,
    });
    expect(r.solo401kTotal).toBe(r.sepIraTotal);
    expect(r.betterPlan).toBe("tie");
  });
});

describe("computeSolo401kVsSep — SEP-IRA caps at the BASE limit (no catch-up)", () => {
  it("a 50+ high earner gets a higher Solo cap but the SEP stays at the base $70k", () => {
    const r = computeSolo401kVsSep({ netSelfEmploymentEarnings: 400_000, age: 55 });
    expect(r.solo401kTotal).toBe(77_500); // 70,000 + 7,500 catch-up
    expect(r.sepIraTotal).toBe(70_000); // base limit, no catch-up
    expect(r.difference).toBe(7_500);
    expect(r.betterPlan).toBe("solo-401k");
    // bothCapAtLimit still true: solo at its 77.5k ceiling, sep at its 70k ceiling.
    expect(r.bothCapAtLimit).toBe(true);
  });
});

describe("computeSolo401kVsSep — overridable, year-stamped limits", () => {
  it("honors custom limits (e.g. a future tax year)", () => {
    const r = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      employeeDeferralLimit: 24_000,
      catchUpLimit: 8_000,
      totalContributionLimit: 71_000,
      employerRatePct: 20,
    });
    expect(r.solo401kEmployeeDeferral).toBe(24_000);
    expect(r.solo401kTotal).toBe(40_000); // 24,000 + 16,000
  });

  it("omitting limits is identical to passing the 2025 defaults explicitly", () => {
    const withDefaults = computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 40 });
    const explicit = computeSolo401kVsSep({
      netSelfEmploymentEarnings: 80_000,
      age: 40,
      w2DeferralElsewhere: 0,
      employeeDeferralLimit: EMPLOYEE_DEFERRAL_LIMIT_2025,
      catchUpLimit: CATCH_UP_LIMIT_2025,
      totalContributionLimit: TOTAL_CONTRIBUTION_LIMIT_2025,
      employerRatePct: SELF_EMPLOYED_EMPLOYER_RATE_PCT,
    });
    expect(withDefaults).toEqual(explicit);
  });
});

describe("computeSolo401kVsSep — validation", () => {
  it("throws RangeError on non-positive net SE earnings", () => {
    expect(() => computeSolo401kVsSep({ netSelfEmploymentEarnings: 0, age: 40 })).toThrow(
      RangeError,
    );
    expect(() => computeSolo401kVsSep({ netSelfEmploymentEarnings: -1_000, age: 40 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when age is below 18 or non-integer", () => {
    expect(() => computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 17 })).toThrow(
      RangeError,
    );
    expect(() => computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 40.5 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when the employer rate is outside 0–100", () => {
    expect(() =>
      computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 40, employerRatePct: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: 40, employerRatePct: 101 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeSolo401kVsSep({ netSelfEmploymentEarnings: Number.NaN, age: 40 })).toThrow(
      TypeError,
    );
    expect(() =>
      computeSolo401kVsSep({ netSelfEmploymentEarnings: 80_000, age: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
