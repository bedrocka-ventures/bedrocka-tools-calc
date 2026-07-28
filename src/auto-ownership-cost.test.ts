import { describe, expect, it } from "vitest";

import {
  computeOwnershipCost,
  type OwnershipCostInputs,
  type OwnershipCostResult,
} from "./auto-ownership-cost";

/**
 * Hand-verified reference scenario (every number computed by hand below):
 *
 *   purchasePrice          $35,000
 *   estimatedResaleValue   $15,000
 *   ownershipYears         5
 *   financingInterestTotal $4,000
 *   annualInsurance        $1,500
 *   annualMaintenance      $800
 *   annualRegistrationFees $200
 *   milesPerYear           12,000
 *   mpg                    30
 *   fuelPricePerGallon     $3.50
 *
 *   depreciation = 35,000 − 15,000                 = $20,000
 *   financing    = (passed through)                = $4,000
 *   insurance    = 1,500 × 5                        = $7,500
 *   maintenance  = 800 × 5                          = $4,000
 *   registration = 200 × 5                          = $1,000
 *   fuel         = (12,000 / 30 × 3.50) × 5
 *                = (400 × 3.50) × 5 = 1,400 × 5     = $7,000
 *   totalCost    = 20,000 + 4,000 + 7,500 + 4,000
 *                  + 1,000 + 7,000                  = $43,500
 *   costPerYear  = 43,500 / 5                       = $8,700
 *   costPerMonth = 43,500 / (5 × 12) = 43,500 / 60  = $725
 *   costPerMile  = 43,500 / (12,000 × 5)
 *                = 43,500 / 60,000                  = $0.725
 *
 *   breakdown shares of total (43,500):
 *     Depreciation 20,000 / 43,500 = 45.977% → 46.0
 *     Fuel          7,000 / 43,500 = 16.092% → 16.1
 *     Insurance     7,500 / 43,500 = 17.241% → 17.2
 *     Maintenance   4,000 / 43,500 =  9.195% →  9.2
 *     Financing     4,000 / 43,500 =  9.195% →  9.2
 *     Registration  1,000 / 43,500 =  2.299% →  2.3
 */

const BASE: OwnershipCostInputs = {
  purchasePrice: 35_000,
  estimatedResaleValue: 15_000,
  ownershipYears: 5,
  financingInterestTotal: 4_000,
  annualInsurance: 1_500,
  annualMaintenance: 800,
  annualRegistrationFees: 200,
  milesPerYear: 12_000,
  mpg: 30,
  fuelPricePerGallon: 3.5,
};

describe("computeOwnershipCost — hand-verified reference scenario", () => {
  const r: OwnershipCostResult = computeOwnershipCost(BASE);

  it("computes each of the six cost categories exactly", () => {
    expect(r.depreciation).toBe(20_000); // 35,000 − 15,000
    expect(r.financing).toBe(4_000); // passed through
    expect(r.insurance).toBe(7_500); // 1,500 × 5
    expect(r.maintenance).toBe(4_000); // 800 × 5
    expect(r.registration).toBe(1_000); // 200 × 5
    expect(r.fuel).toBe(7_000); // (12,000/30 × 3.50) × 5
  });

  it("sums to the hand-verified total cost", () => {
    expect(r.totalCost).toBe(43_500); // 20,000+4,000+7,500+4,000+1,000+7,000
  });

  it("derives per-year, per-month, and per-mile figures", () => {
    expect(r.costPerYear).toBe(8_700); // 43,500 / 5
    expect(r.costPerMonth).toBe(725); // 43,500 / 60
    expect(r.costPerMile).toBe(0.725); // 43,500 / 60,000
  });

  it("returns a breakdown of all six categories, largest-first", () => {
    expect(r.breakdown).toHaveLength(6);
    // Sorted by amount descending: Depreciation is the largest single line.
    expect(r.breakdown[0]?.label).toBe("Depreciation");
    expect(r.breakdown[0]?.amount).toBe(20_000);
    // Each subsequent slice is <= the previous one.
    for (let i = 1; i < r.breakdown.length; i++) {
      expect(r.breakdown[i]?.amount).toBeLessThanOrEqual(r.breakdown[i - 1]?.amount ?? Infinity);
    }
  });

  it("computes each breakdown share (pct of total) correctly", () => {
    const byLabel = Object.fromEntries(r.breakdown.map((s) => [s.label, s.pct]));
    expect(byLabel["Depreciation"]).toBe(46.0); // 20,000 / 43,500
    expect(byLabel["Insurance"]).toBe(17.2); // 7,500 / 43,500
    expect(byLabel["Fuel"]).toBe(16.1); // 7,000 / 43,500
    expect(byLabel["Maintenance"]).toBe(9.2); // 4,000 / 43,500
    expect(byLabel["Financing"]).toBe(9.2); // 4,000 / 43,500
    expect(byLabel["Registration & taxes"]).toBe(2.3); // 1,000 / 43,500
  });

  it("breakdown shares sum to ~100% (rounding-tolerant)", () => {
    const sum = r.breakdown.reduce((acc, s) => acc + s.pct, 0);
    expect(sum).toBeGreaterThanOrEqual(99.5);
    expect(sum).toBeLessThanOrEqual(100.5);
  });
});

describe("computeOwnershipCost — cash purchase and zero-floor edges", () => {
  it("treats a cash purchase (no financing) without error and excludes interest", () => {
    const r = computeOwnershipCost({ ...BASE, financingInterestTotal: 0 });
    expect(r.financing).toBe(0); // cash buyer
    expect(r.totalCost).toBe(39_500); // 43,500 − 4,000 financing
  });

  it("handles a held-to-zero-resale vehicle (full depreciation)", () => {
    const r = computeOwnershipCost({ ...BASE, estimatedResaleValue: 0 });
    expect(r.depreciation).toBe(35_000); // 35,000 − 0
    expect(r.totalCost).toBe(58_500); // 43,500 + 15,000 extra depreciation
  });

  it("allows resale equal to purchase price (zero depreciation)", () => {
    const r = computeOwnershipCost({ ...BASE, estimatedResaleValue: 35_000 });
    expect(r.depreciation).toBe(0);
    expect(r.totalCost).toBe(23_500); // 43,500 − 20,000 depreciation
  });
});

describe("computeOwnershipCost — validation", () => {
  it("throws RangeError when mpg is 0 (division by zero / non-positive)", () => {
    expect(() => computeOwnershipCost({ ...BASE, mpg: 0 })).toThrow(RangeError);
  });

  it("throws RangeError when ownershipYears is 0", () => {
    expect(() => computeOwnershipCost({ ...BASE, ownershipYears: 0 })).toThrow(RangeError);
  });

  it("throws RangeError when milesPerYear is 0 (per-mile undefined)", () => {
    expect(() => computeOwnershipCost({ ...BASE, milesPerYear: 0 })).toThrow(RangeError);
  });

  it("throws RangeError on a negative purchase price", () => {
    expect(() => computeOwnershipCost({ ...BASE, purchasePrice: -1 })).toThrow(RangeError);
  });

  it("throws RangeError when resale value exceeds purchase price", () => {
    expect(() =>
      computeOwnershipCost({ ...BASE, purchasePrice: 10_000, estimatedResaleValue: 20_000 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite numeric input (NaN mpg)", () => {
    expect(() => computeOwnershipCost({ ...BASE, mpg: NaN })).toThrow(TypeError);
  });
});
