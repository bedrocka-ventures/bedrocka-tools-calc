import { describe, expect, it } from "vitest";

import {
  DEFAULT_DEGRADATION_PCT,
  DEFAULT_DISCOUNT_RATE_PCT,
  DEFAULT_OM_PER_KW_YEAR,
  DEFAULT_UTILITY_ESCALATION_PCT,
  computeSolarPaybackNPV,
  type SolarPaybackInputs,
} from "./solar-payback-npv";

/**
 * A clean, hand-verifiable 1-year base scenario. Flat (no degradation, no
 * escalation), no O&M, no inverter — so every figure can be checked on paper.
 *
 *   systemSizeKw        = 10
 *   grossCost           = 20,000
 *   totalIncentives     = 0      → netCost = 20,000
 *   annualProductionKwh = 10,000
 *   utilityRatePerKwh   = 0.20
 *   escalation          = 0,  degradation = 0,  discount = 10
 *   includeOM           = false, no inverter
 *
 *   yr1 production      = 10,000
 *   yr1 rate            = 0.20
 *   yr1 grossSavings    = 10,000 × 0.20 = 2,000.00
 *   yr1 netCashFlow     = 2,000.00
 *   yr1 cumulative      = 2,000.00
 *   yr1 discounted      = 2,000 / 1.10^1 = 1,818.1818… → 1,818.18
 *
 *   NPV                 = −20,000 + 1,818.18… = −18,181.82
 *   totalLifetimeSavings= 2,000.00
 *   simplePayback       = never reaches 20,000 in one year → null
 *   IRR                 = the rate where 2,000/(1+r) = 20,000 ⇒ r = −0.90 ⇒
 *                         a deeply negative −90.00% (the cash flow only ever
 *                         returns a tenth of the cost, so the return is awful
 *                         but mathematically defined at the bracket boundary).
 */
const ONE_YEAR_BASE: SolarPaybackInputs = {
  systemSizeKw: 10,
  grossCost: 20_000,
  totalIncentives: 0,
  annualProductionKwh: 10_000,
  utilityRatePerKwh: 0.2,
  utilityEscalationPct: 0,
  degradationPct: 0,
  discountRatePct: 10,
  includeOM: false,
  includeInverterReplacement: false,
  projectionYears: 1,
};

describe("computeSolarPaybackNPV — hand-checked 1-year base", () => {
  const r = computeSolarPaybackNPV(ONE_YEAR_BASE);

  it("produces a single-row schedule with the hand-computed figures", () => {
    expect(r.schedule).toHaveLength(1);
    const y1 = r.schedule[0]!;
    expect(y1.year).toBe(1);
    expect(y1.productionKwh).toBe(10_000);
    expect(y1.utilityRate).toBe(0.2);
    expect(y1.grossSavings).toBe(2_000);
    expect(y1.omCost).toBe(0);
    expect(y1.inverterCost).toBe(0);
    expect(y1.netCashFlow).toBe(2_000);
    expect(y1.cumulativeCashFlow).toBe(2_000);
    expect(y1.discountedCashFlow).toBe(1_818.18); // 2,000 / 1.10
  });

  it("netCost = grossCost − totalIncentives", () => {
    expect(r.netCost).toBe(20_000);
  });

  it("NPV = −netCost + Σ discountedCashFlow", () => {
    // −20,000 + 1,818.1818… = −18,181.82
    expect(r.npv).toBe(-18_181.82);
  });

  it("totalLifetimeSavings sums undiscounted net cash flow", () => {
    expect(r.totalLifetimeSavings).toBe(2_000);
  });

  it("never pays back in one year → simplePaybackYears is null", () => {
    expect(r.simplePaybackYears).toBeNull();
  });

  it("a one-year project returning a tenth of its cost has a deeply negative IRR", () => {
    // 2,000/(1+r) = 20,000 ⇒ r = −0.90 ⇒ −90.00% (a defined root at the bracket
    // floor; awful, but not undefined).
    expect(r.irrPct).toBe(-90);
  });
});

describe("computeSolarPaybackNPV — netCost", () => {
  it("subtracts state incentives from gross cost (no federal credit baked in)", () => {
    const r = computeSolarPaybackNPV({
      ...ONE_YEAR_BASE,
      grossCost: 24_000,
      totalIncentives: 4_000,
    });
    expect(r.netCost).toBe(20_000);
  });

  it("incentives exceeding gross cost yield a non-positive net cost", () => {
    const r = computeSolarPaybackNPV({
      ...ONE_YEAR_BASE,
      grossCost: 5_000,
      totalIncentives: 6_000,
    });
    expect(r.netCost).toBe(-1_000);
  });
});

describe("computeSolarPaybackNPV — simple payback interpolation", () => {
  it("interpolates a fractional payback year on a flat 2,000/yr cash flow", () => {
    // netCost 5,000, flat 2,000/yr ⇒ cumulative hits 5,000 partway through yr3:
    //   end yr2 = 4,000 ; need 1,000 more / 2,000 = 0.5 ⇒ payback = 2 + 0.5 = 2.5
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 5_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2, // 10,000 × 0.20 = 2,000/yr flat
      utilityEscalationPct: 0,
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      projectionYears: 25,
    });
    expect(r.simplePaybackYears).toBe(2.5);
  });

  it("a same-year crossing interpolates within year 1", () => {
    // netCost 1,000, flat 2,000/yr ⇒ payback = 0 full years + 1,000/2,000 = 0.5
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 1_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2,
      utilityEscalationPct: 0,
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      projectionYears: 25,
    });
    expect(r.simplePaybackYears).toBe(0.5);
  });

  it("returns 0 when incentives already cover the system (instant payback)", () => {
    const r = computeSolarPaybackNPV({
      ...ONE_YEAR_BASE,
      grossCost: 4_000,
      totalIncentives: 4_000,
    });
    expect(r.simplePaybackYears).toBe(0);
  });
});

describe("computeSolarPaybackNPV — degradation & escalation", () => {
  it("degradation reduces production in later years", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 20_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2,
      utilityEscalationPct: 0,
      degradationPct: 1, // 1%/yr
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      projectionYears: 3,
    });
    // yr1 = 10,000 ; yr2 = 9,900 ; yr3 = 9,801
    expect(r.schedule[0]!.productionKwh).toBe(10_000);
    expect(r.schedule[1]!.productionKwh).toBe(9_900);
    expect(r.schedule[2]!.productionKwh).toBe(9_801);
    expect(r.schedule[2]!.productionKwh).toBeLessThan(r.schedule[0]!.productionKwh);
  });

  it("escalation raises the avoided rate and gross savings in later years", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 20_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2,
      utilityEscalationPct: 5, // 5%/yr
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      projectionYears: 3,
    });
    // rate: yr1 0.20 ; yr2 0.21 ; yr3 0.2205
    expect(r.schedule[0]!.utilityRate).toBe(0.2);
    expect(r.schedule[1]!.utilityRate).toBe(0.21);
    expect(r.schedule[2]!.utilityRate).toBe(0.2205);
    // gross savings: yr1 2,000 ; yr2 2,100 ; yr3 2,205
    expect(r.schedule[0]!.grossSavings).toBe(2_000);
    expect(r.schedule[1]!.grossSavings).toBe(2_100);
    expect(r.schedule[2]!.grossSavings).toBe(2_205);
    expect(r.schedule[2]!.grossSavings).toBeGreaterThan(r.schedule[0]!.grossSavings);
  });
});

describe("computeSolarPaybackNPV — O&M toggle", () => {
  const base: SolarPaybackInputs = {
    systemSizeKw: 10,
    grossCost: 20_000,
    totalIncentives: 0,
    annualProductionKwh: 10_000,
    utilityRatePerKwh: 0.2,
    utilityEscalationPct: 0,
    degradationPct: 0,
    discountRatePct: 7,
    includeInverterReplacement: false,
    projectionYears: 3,
    omPerKwYear: 17,
  };

  it("O&M off charges zero operating cost", () => {
    const r = computeSolarPaybackNPV({ ...base, includeOM: false });
    expect(r.schedule[0]!.omCost).toBe(0);
    expect(r.schedule[0]!.netCashFlow).toBe(2_000);
  });

  it("O&M on charges omPerKwYear × systemSizeKw each year", () => {
    const r = computeSolarPaybackNPV({ ...base, includeOM: true });
    // 17 × 10 = 170/yr ; net = 2,000 − 170 = 1,830
    expect(r.schedule[0]!.omCost).toBe(170);
    expect(r.schedule[1]!.omCost).toBe(170);
    expect(r.schedule[0]!.netCashFlow).toBe(1_830);
  });
});

describe("computeSolarPaybackNPV — inverter replacement", () => {
  it("charges the inverter cost only in its replacement year", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 20_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2,
      utilityEscalationPct: 0,
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: true,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 3,
      projectionYears: 5,
    });
    const charged = r.schedule.filter((row) => row.inverterCost > 0);
    expect(charged).toHaveLength(1);
    expect(charged[0]!.year).toBe(3);
    expect(charged[0]!.inverterCost).toBe(2_000);
    // year 3 net = 2,000 gross − 2,000 inverter = 0 ; other years stay 2,000
    expect(r.schedule[2]!.netCashFlow).toBe(0);
    expect(r.schedule[1]!.netCashFlow).toBe(2_000);
    expect(r.schedule[3]!.netCashFlow).toBe(2_000);
  });

  it("ignores the inverter entirely when the toggle is off", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 20_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.2,
      utilityEscalationPct: 0,
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 3,
      projectionYears: 5,
    });
    expect(r.schedule.every((row) => row.inverterCost === 0)).toBe(true);
  });
});

describe("computeSolarPaybackNPV — npvScenarios", () => {
  it("orders low < mid < high when escalation helps (positive cash flows)", () => {
    // Default preset: strong producer, escalation clearly raises NPV.
    const r = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      degradationPct: 0.5,
      discountRatePct: 7,
      includeOM: true,
      omPerKwYear: 17,
      includeInverterReplacement: true,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 12,
      projectionYears: 25,
    });
    expect(r.npvScenarios.low).toBeLessThan(r.npvScenarios.mid);
    expect(r.npvScenarios.mid).toBeLessThan(r.npvScenarios.high);
  });

  it("the mid scenario (2.8%) equals NPV computed at the default escalation", () => {
    // Build a case whose own escalation IS the mid scenario (2.8%); then npv and
    // npvScenarios.mid must agree exactly.
    const r = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: 2.8,
      degradationPct: 0.5,
      discountRatePct: 7,
      includeOM: true,
      omPerKwYear: 17,
      includeInverterReplacement: true,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 12,
      projectionYears: 25,
    });
    expect(r.npvScenarios.mid).toBe(r.npv);
  });
});

describe("computeSolarPaybackNPV — IRR", () => {
  it("solves a known IRR: 1-year, cash flow 1,100 on net cost 1,000 ⇒ 10%", () => {
    // f(r) = −1,000 + 1,100/(1+r) = 0 ⇒ r = 0.10 ⇒ 10.00%
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 1_000,
      totalIncentives: 0,
      annualProductionKwh: 10_000,
      utilityRatePerKwh: 0.11, // 10,000 × 0.11 = 1,100
      utilityEscalationPct: 0,
      degradationPct: 0,
      discountRatePct: 7,
      includeOM: false,
      includeInverterReplacement: false,
      projectionYears: 1,
    });
    expect(r.irrPct).toBe(10);
  });

  it("returns a positive IRR for a project that recovers its cost (sign change)", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: 2.8,
      degradationPct: 0.5,
      discountRatePct: 7,
      includeOM: true,
      omPerKwYear: 17,
      includeInverterReplacement: true,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 12,
      projectionYears: 25,
    });
    expect(r.irrPct).not.toBeNull();
    expect(r.irrPct!).toBeGreaterThan(0);
    // Sanity: NPV at the IRR rate should be ≈ 0.
    const atIrr = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: 2.8,
      degradationPct: 0.5,
      discountRatePct: r.irrPct!,
      includeOM: true,
      omPerKwYear: 17,
      includeInverterReplacement: true,
      inverterReplacementCost: 2_000,
      inverterReplacementYear: 12,
      projectionYears: 25,
    });
    // irrPct is rounded to 2 dp, so re-running NPV at the rounded rate leaves a
    // small residual proportional to the rounding of the rate itself — well
    // under $20 on a ~$20k-scale discounted cash-flow stream.
    expect(Math.abs(atIrr.npv)).toBeLessThan(20); // effectively zero NPV at IRR
  });
});

describe("computeSolarPaybackNPV — never-payback case", () => {
  it("tiny production never recovers cost: payback null, IRR null, negative NPV", () => {
    const r = computeSolarPaybackNPV({
      systemSizeKw: 10,
      grossCost: 20_000,
      totalIncentives: 0,
      annualProductionKwh: 100, // negligible
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: 2.8,
      degradationPct: 0.5,
      discountRatePct: 7,
      includeOM: true,
      omPerKwYear: 17,
      includeInverterReplacement: false,
      projectionYears: 25,
    });
    expect(r.simplePaybackYears).toBeNull();
    expect(r.irrPct).toBeNull();
    expect(r.npv).toBeLessThan(0);
  });
});

describe("computeSolarPaybackNPV — defaults", () => {
  it("omitting optional fields uses the documented cited defaults", () => {
    const withDefaults = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
    });
    const explicit = computeSolarPaybackNPV({
      systemSizeKw: 8,
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: DEFAULT_UTILITY_ESCALATION_PCT,
      degradationPct: DEFAULT_DEGRADATION_PCT,
      discountRatePct: DEFAULT_DISCOUNT_RATE_PCT,
      includeOM: true,
      omPerKwYear: DEFAULT_OM_PER_KW_YEAR,
      includeInverterReplacement: false,
      projectionYears: 25,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_UTILITY_ESCALATION_PCT).toBe(2.8);
    expect(DEFAULT_DEGRADATION_PCT).toBe(0.5);
    expect(DEFAULT_DISCOUNT_RATE_PCT).toBe(7);
    expect(DEFAULT_OM_PER_KW_YEAR).toBe(17);
    expect(withDefaults.schedule).toHaveLength(25);
  });
});

describe("computeSolarPaybackNPV — validation", () => {
  const valid: SolarPaybackInputs = {
    systemSizeKw: 8,
    grossCost: 24_000,
    totalIncentives: 4_000,
    annualProductionKwh: 11_000,
    utilityRatePerKwh: 0.16,
  };

  it("throws RangeError on non-positive system size, gross cost, production, or rate", () => {
    expect(() => computeSolarPaybackNPV({ ...valid, systemSizeKw: 0 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, grossCost: 0 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, annualProductionKwh: 0 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, utilityRatePerKwh: -0.1 })).toThrow(RangeError);
  });

  it("throws RangeError on negative incentives or O&M", () => {
    expect(() => computeSolarPaybackNPV({ ...valid, totalIncentives: -100 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, omPerKwYear: -1 })).toThrow(RangeError);
  });

  it("throws RangeError on out-of-band escalation / degradation / discount", () => {
    expect(() => computeSolarPaybackNPV({ ...valid, utilityEscalationPct: 20 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, degradationPct: 3 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, discountRatePct: 25 })).toThrow(RangeError);
  });

  it("throws RangeError on bad projectionYears or inverterReplacementYear", () => {
    expect(() => computeSolarPaybackNPV({ ...valid, projectionYears: 0 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, projectionYears: 41 })).toThrow(RangeError);
    expect(() => computeSolarPaybackNPV({ ...valid, projectionYears: 25.5 })).toThrow(RangeError);
    // inverter year beyond the projection horizon
    expect(() =>
      computeSolarPaybackNPV({
        ...valid,
        includeInverterReplacement: true,
        inverterReplacementYear: 30,
        projectionYears: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeSolarPaybackNPV({ ...valid, grossCost: Number.NaN })).toThrow(TypeError);
    expect(() =>
      computeSolarPaybackNPV({ ...valid, utilityRatePerKwh: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
