import { describe, expect, it } from "vitest";

import {
  DEFAULT_DEGRADATION_PCT,
  DEFAULT_DISCOUNT_RATE_PCT,
  DEFAULT_LEASE_ESCALATION_PCT,
  DEFAULT_PROJECTION_YEARS,
  DEFAULT_UTILITY_ESCALATION_PCT,
  computeSolarLeaseVsBuy,
} from "./solar-lease-vs-buy";

/**
 * Realistic reference scenario — $24,000 gross, $4,000 buyer incentives,
 * 11,000 kWh year-1 production, $0.16/kWh, with the documented defaults
 * (utility escalation 2.8%, degradation 0.5%, discount 7%, 25-year horizon),
 * compared against a $95/mo lease escalating 2.9%/yr.
 *
 *   buyUpfront = 24,000 − 4,000 = 20,000
 *
 *   savingsₜ  = 11,000 × 0.995^(t−1) × 0.16 × 1.028^(t−1)
 *     y1: 11,000 × 0.16                       = 1,760.00
 *     y2: 1,760 × 0.995 × 1.028               = 1,800.23
 *     y3: 11,000 × 0.995² × 0.16 × 1.028²     = 1,841.39
 *     y25: 11,000 × 0.995²⁴ × 0.16 × 1.028²⁴  = 3,027.62
 *
 *   leasePaymentₜ = 95 × 12 × 1.029^(t−1)
 *     y1: 1,140.00 · y2: 1,173.06 · y3: 1,207.08 · y25: 2,263.99
 *
 *   buyNpv   = −20,000 + Σ savingsₜ / 1.07^t   =  5,231.47
 *   leaseNpv = Σ (savingsₜ − leasePaymentₜ) / 1.07^t = 7,895.73
 *   npvDifference = 5,231.47 − 7,895.73 = −2,664.26  → lease wins
 *   buyBreakevenYear ≈ 10.22 (undiscounted cumulative crosses 0)
 */
const REALISTIC = {
  grossCost: 24_000,
  totalIncentives: 4_000,
  annualProductionKwh: 11_000,
  utilityRatePerKwh: 0.16,
  leaseMonthlyPayment: 95,
} as const;

describe("computeSolarLeaseVsBuy — realistic reference scenario", () => {
  const r = computeSolarLeaseVsBuy(REALISTIC);

  it("produces a 25-row schedule (default horizon)", () => {
    expect(r.schedule).toHaveLength(25);
    expect(r.schedule[0]!.year).toBe(1);
    expect(r.schedule[24]!.year).toBe(25);
  });

  it("buyUpfront is gross cost net of buyer incentives", () => {
    expect(r.buyUpfront).toBe(20_000);
  });

  it("savings stream applies degradation + utility escalation", () => {
    expect(r.schedule[0]!.savings).toBe(1_760);
    expect(r.schedule[1]!.savings).toBe(1_800.23);
    expect(r.schedule[2]!.savings).toBe(1_841.39);
    expect(r.schedule[24]!.savings).toBe(3_027.62);
  });

  it("savings are identical on both sides (buyNetCashFlow === savings)", () => {
    for (const row of r.schedule) {
      expect(row.buyNetCashFlow).toBe(row.savings);
    }
  });

  it("lease payment stream escalates per the lease clause", () => {
    expect(r.schedule[0]!.leasePayment).toBe(1_140);
    expect(r.schedule[1]!.leasePayment).toBe(1_173.06);
    expect(r.schedule[2]!.leasePayment).toBe(1_207.08);
    expect(r.schedule[24]!.leasePayment).toBe(2_263.99);
  });

  it("lease net cash flow is savings minus the escalating lease payment", () => {
    const y1 = r.schedule[0]!;
    expect(y1.leaseNetCashFlow).toBe(1_760 - 1_140); // 620
  });

  it("buy NPV nets the upfront against discounted savings", () => {
    expect(r.buyNpv).toBe(5_231.47);
  });

  it("lease NPV discounts savings net of lease payments, with no upfront", () => {
    expect(r.leaseNpv).toBe(7_895.73);
  });

  it("npvDifference is negative and betterOption is lease here", () => {
    expect(r.npvDifference).toBe(-2_664.26);
    expect(r.betterOption).toBe("lease");
    expect(r.npvDifference).toBeCloseTo(r.buyNpv - r.leaseNpv, 2);
  });

  it("buy breakeven is interpolated within the crossing year", () => {
    expect(r.buyBreakevenYear).toBe(10.22);
  });
});

/**
 * Clean small-horizon scenario for exact hand-verification — no escalation, no
 * degradation, 3-year horizon, 10% discount, $50/mo lease with 0% escalator.
 *
 *   buyUpfront = 12,000 − 2,000 = 10,000
 *   savingsₜ   = 10,000 kWh × $0.10 = $1,000 (flat — no escalation/degradation)
 *   leaseₜ     = 50 × 12 = $600 (flat — 0% escalator)
 *
 *   buyNpv   = −10,000 + 1,000/1.1 + 1,000/1.21 + 1,000/1.331 = −7,513.15
 *   leaseNpv =   400/1.1 + 400/1.21 + 400/1.331               =    994.74
 *   npvDifference = −8,507.89 → lease wins (buy never recovers the upfront here)
 *   buyBreakevenYear = null (cumulative −10,000 + 3×1,000 = −7,000 < 0)
 */
describe("computeSolarLeaseVsBuy — clean hand-verified scenario", () => {
  const r = computeSolarLeaseVsBuy({
    grossCost: 12_000,
    totalIncentives: 2_000,
    annualProductionKwh: 10_000,
    utilityRatePerKwh: 0.1,
    utilityEscalationPct: 0,
    degradationPct: 0,
    discountRatePct: 10,
    projectionYears: 3,
    leaseMonthlyPayment: 50,
    leaseEscalationPct: 0,
  });

  it("flat savings and flat lease payments (no escalation/degradation)", () => {
    expect(r.schedule.map((row) => row.savings)).toEqual([1_000, 1_000, 1_000]);
    expect(r.schedule.map((row) => row.leasePayment)).toEqual([600, 600, 600]);
  });

  it("buyUpfront, buyNpv, leaseNpv match the hand calculation", () => {
    expect(r.buyUpfront).toBe(10_000);
    expect(r.buyNpv).toBe(-7_513.15);
    expect(r.leaseNpv).toBe(994.74);
    expect(r.npvDifference).toBe(-8_507.89);
    expect(r.betterOption).toBe("lease");
  });

  it("cumulative net positions accumulate undiscounted", () => {
    // buy: −10,000 then +1,000/yr → −9,000, −8,000, −7,000
    expect(r.schedule.map((row) => row.buyCumulative)).toEqual([-9_000, -8_000, -7_000]);
    // lease: +400/yr → 400, 800, 1,200
    expect(r.schedule.map((row) => row.leaseCumulative)).toEqual([400, 800, 1_200]);
  });

  it("never reaches buy breakeven within the horizon → null", () => {
    expect(r.buyBreakevenYear).toBeNull();
  });
});

describe("computeSolarLeaseVsBuy — buy-wins direction", () => {
  // Cheap system, large buyer incentive, high utility rate, modest lease.
  const r = computeSolarLeaseVsBuy({
    grossCost: 18_000,
    totalIncentives: 8_000,
    annualProductionKwh: 12_000,
    utilityRatePerKwh: 0.18,
    leaseMonthlyPayment: 130,
  });

  it("npvDifference is positive and betterOption is buy", () => {
    expect(r.buyUpfront).toBe(10_000);
    expect(r.buyNpv).toBe(20_965.89);
    expect(r.leaseNpv).toBe(7_243.3);
    expect(r.npvDifference).toBe(13_722.59);
    expect(r.betterOption).toBe("buy");
  });

  it("reports an interpolated buy breakeven year", () => {
    expect(r.buyBreakevenYear).toBe(4.45);
  });
});

describe("computeSolarLeaseVsBuy — never-breakeven (tiny production)", () => {
  const r = computeSolarLeaseVsBuy({
    grossCost: 30_000,
    totalIncentives: 0,
    annualProductionKwh: 100, // negligible output never recovers the upfront
    utilityRatePerKwh: 0.1,
    leaseMonthlyPayment: 0,
  });

  it("buy never breaks even → null", () => {
    expect(r.buyUpfront).toBe(30_000);
    expect(r.buyBreakevenYear).toBeNull();
  });

  it("buy NPV stays deeply negative; lease (no payment) just banks the savings", () => {
    expect(r.buyNpv).toBeLessThan(0);
    // With a $0 lease payment, lease net cash flow === savings every year, so
    // leaseNpv is the discounted savings stream alone — strictly above buyNpv.
    expect(r.leaseNpv).toBeGreaterThan(r.buyNpv);
    expect(r.betterOption).toBe("lease");
  });
});

describe("computeSolarLeaseVsBuy — incentives exceed gross cost", () => {
  it("negative upfront means the buyer is ahead from day 0 → breakeven 0", () => {
    const r = computeSolarLeaseVsBuy({
      ...REALISTIC,
      totalIncentives: 28_000, // gross cost is 24,000
    });
    expect(r.buyUpfront).toBe(-4_000);
    expect(r.buyBreakevenYear).toBe(0);
  });
});

describe("computeSolarLeaseVsBuy — incentives accrue to the buyer only", () => {
  it("raising buyer incentives improves buy NPV but never touches lease NPV", () => {
    const base = computeSolarLeaseVsBuy(REALISTIC);
    const moreIncentives = computeSolarLeaseVsBuy({
      ...REALISTIC,
      totalIncentives: 9_000,
    });
    // Lessee forfeits incentives: lease side is unchanged.
    expect(moreIncentives.leaseNpv).toBe(base.leaseNpv);
    // Buyer captures them: lower upfront → higher buy NPV.
    expect(moreIncentives.buyUpfront).toBe(15_000);
    expect(moreIncentives.buyNpv).toBeGreaterThan(base.buyNpv);
    expect(moreIncentives.buyNpv - base.buyNpv).toBeCloseTo(5_000, 2);
  });
});

describe("computeSolarLeaseVsBuy — defaults", () => {
  it("omitting optional inputs uses the documented defaults", () => {
    const withDefaults = computeSolarLeaseVsBuy(REALISTIC);
    const explicit = computeSolarLeaseVsBuy({
      ...REALISTIC,
      utilityEscalationPct: DEFAULT_UTILITY_ESCALATION_PCT,
      degradationPct: DEFAULT_DEGRADATION_PCT,
      discountRatePct: DEFAULT_DISCOUNT_RATE_PCT,
      projectionYears: DEFAULT_PROJECTION_YEARS,
      leaseEscalationPct: DEFAULT_LEASE_ESCALATION_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    expect(DEFAULT_UTILITY_ESCALATION_PCT).toBe(2.8);
    expect(DEFAULT_DEGRADATION_PCT).toBe(0.5);
    expect(DEFAULT_DISCOUNT_RATE_PCT).toBe(7);
    expect(DEFAULT_PROJECTION_YEARS).toBe(25);
    expect(DEFAULT_LEASE_ESCALATION_PCT).toBe(2.9);
  });
});

describe("computeSolarLeaseVsBuy — validation", () => {
  it("throws RangeError on a non-positive gross cost", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, grossCost: 0 })).toThrow(RangeError);
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, grossCost: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on negative incentives or negative lease payment", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, totalIncentives: -1 })).toThrow(
      RangeError,
    );
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, leaseMonthlyPayment: -1 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on non-positive production or utility rate", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, annualProductionKwh: 0 })).toThrow(
      RangeError,
    );
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, utilityRatePerKwh: 0 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when projectionYears is out of [1, 40] or non-integer", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, projectionYears: 0 })).toThrow(RangeError);
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, projectionYears: 41 })).toThrow(RangeError);
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, projectionYears: 10.5 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when degradation is outside 0–100 or discount ≤ −100", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, degradationPct: -1 })).toThrow(RangeError);
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, degradationPct: 150 })).toThrow(RangeError);
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, discountRatePct: -100 })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeSolarLeaseVsBuy({ ...REALISTIC, grossCost: Number.NaN })).toThrow(
      TypeError,
    );
    expect(() =>
      computeSolarLeaseVsBuy({ ...REALISTIC, discountRatePct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
