import { describe, expect, it } from "vitest";

import { computeResaleUplift } from "./resale-value-uplift";

/**
 * Default-preset reference scenario — $400,000 home, $480,000 neighborhood
 * ceiling, two projects:
 *
 *   A. Minor kitchen remodel   cost 25,000  recoup  85%  → 25,000 × 0.85 = 21,250.00
 *   B. Garage door replacement cost  4,000  recoup 194%  →  4,000 × 1.94 =  7,760.00
 *
 *   totalCost            = 25,000 + 4,000        = 29,000.00
 *   totalRawValueAdded   = 21,250 + 7,760        = 29,010.00
 *   projectedValueUncap  = 400,000 + 29,010      = 429,010.00
 *   headroom             = 480,000 − 400,000     = 80,000.00
 *   cappedTotalValueAdd  = min(29,010, 80,000)   = 29,010.00   (under the ceiling)
 *   projectedHomeValue   = min(429,010, 480,000) = 429,010.00
 *   netValueChange       = 29,010 − 29,000       =      10.00
 *   overImprovement      = 429,010 > 480,000     = false
 *   overImprovementLoss  = 29,010 − 29,010       =       0.00
 *   blendedRecoupPct     = 29,010 / 29,000 × 100 =     100.03  (100.0344…)
 */

describe("computeResaleUplift — default preset ($400k / $480k ceiling, kitchen + garage door)", () => {
  const r = computeResaleUplift({
    currentHomeValue: 400_000,
    neighborhoodCeiling: 480_000,
    projects: [
      { name: "Minor kitchen remodel", cost: 25_000, recoupRatePct: 85 },
      { name: "Garage door replacement", cost: 4_000, recoupRatePct: 194 },
    ],
  });

  it("produces a row per project in input order with correct value added", () => {
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]!.name).toBe("Minor kitchen remodel");
    expect(r.rows[0]!.valueAdded).toBe(21_250);
    expect(r.rows[1]!.name).toBe("Garage door replacement");
    expect(r.rows[1]!.valueAdded).toBe(7_760);
  });

  it("sums cost and raw value added across projects", () => {
    expect(r.totalCost).toBe(29_000);
    expect(r.totalRawValueAdded).toBe(29_010);
    expect(r.projectedValueUncapped).toBe(429_010);
  });

  it("stays under the ceiling (no over-improvement) with full value credited", () => {
    expect(r.overImprovement).toBe(false);
    expect(r.cappedTotalValueAdded).toBe(29_010);
    expect(r.projectedHomeValue).toBe(429_010);
    expect(r.overImprovementLoss).toBe(0);
  });

  it("net value change is the small positive surplus over cost", () => {
    expect(r.netValueChange).toBe(10);
  });

  it("blended recoup is computed on the raw value (≈ 100.03%)", () => {
    expect(r.blendedRecoupPct).toBe(100.03);
  });
});

describe("computeResaleUplift — single project worked example", () => {
  // 60,000 bath addition at 55% recoup, plenty of headroom.
  // valueAdded = 60,000 × 0.55 = 33,000
  const r = computeResaleUplift({
    currentHomeValue: 500_000,
    neighborhoodCeiling: 700_000,
    projects: [{ name: "Bathroom addition", cost: 60_000, recoupRatePct: 55 }],
  });

  it("computes a single row and matching totals", () => {
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.valueAdded).toBe(33_000);
    expect(r.totalCost).toBe(60_000);
    expect(r.totalRawValueAdded).toBe(33_000);
  });

  it("net is negative when recoup is below 100%", () => {
    // 33,000 added − 60,000 spent = −27,000
    expect(r.netValueChange).toBe(-27_000);
    expect(r.blendedRecoupPct).toBe(55);
    expect(r.overImprovement).toBe(false);
  });

  it("projects the home value up by the value added", () => {
    expect(r.projectedHomeValue).toBe(533_000);
    expect(r.projectedValueUncapped).toBe(533_000);
  });
});

describe("computeResaleUplift — multi-project sum (3 projects)", () => {
  // A 20,000 × 70% = 14,000 ; B 10,000 × 60% = 6,000 ; C 5,000 × 100% = 5,000
  const r = computeResaleUplift({
    currentHomeValue: 300_000,
    neighborhoodCeiling: 600_000,
    projects: [
      { name: "Siding", cost: 20_000, recoupRatePct: 70 },
      { name: "Windows", cost: 10_000, recoupRatePct: 60 },
      { name: "Deck", cost: 5_000, recoupRatePct: 100 },
    ],
  });

  it("sums all three projects' value added", () => {
    expect(r.rows.map((row) => row.valueAdded)).toEqual([14_000, 6_000, 5_000]);
    expect(r.totalCost).toBe(35_000);
    expect(r.totalRawValueAdded).toBe(25_000);
  });

  it("net and blended recoup reflect the mix", () => {
    expect(r.netValueChange).toBe(-10_000); // 25,000 − 35,000
    // 25,000 / 35,000 × 100 = 71.4285… → 71.43
    expect(r.blendedRecoupPct).toBe(71.43);
  });
});

describe("computeResaleUplift — over-improvement cap at the ceiling", () => {
  // Home 450,000, ceiling 480,000 → headroom only 30,000.
  // Two big projects: 50,000 × 90% = 45,000 ; 30,000 × 80% = 24,000.
  // raw value added = 69,000, which BLOWS PAST the 30,000 headroom.
  const r = computeResaleUplift({
    currentHomeValue: 450_000,
    neighborhoodCeiling: 480_000,
    projects: [
      { name: "Kitchen", cost: 50_000, recoupRatePct: 90 },
      { name: "Primary bath", cost: 30_000, recoupRatePct: 80 },
    ],
  });

  it("flags over-improvement", () => {
    expect(r.overImprovement).toBe(true); // 519,000 uncapped > 480,000 ceiling
    expect(r.projectedValueUncapped).toBe(519_000);
  });

  it("caps value added at the headroom and pins value to the ceiling", () => {
    expect(r.cappedTotalValueAdded).toBe(30_000); // headroom, not 69,000
    expect(r.projectedHomeValue).toBe(480_000); // ceiling
  });

  it("computes the over-improvement loss as the evaporated value", () => {
    expect(r.overImprovementLoss).toBe(39_000); // 69,000 − 30,000
  });

  it("net is sharply negative because most value is lost to the ceiling", () => {
    expect(r.netValueChange).toBe(-50_000); // 30,000 capped − 80,000 cost
    // blended recoup is still on RAW value: 69,000 / 80,000 × 100 = 86.25
    expect(r.blendedRecoupPct).toBe(86.25);
  });
});

describe("computeResaleUplift — ceiling exactly at current value (zero headroom)", () => {
  const r = computeResaleUplift({
    currentHomeValue: 400_000,
    neighborhoodCeiling: 400_000,
    projects: [{ name: "Kitchen", cost: 25_000, recoupRatePct: 85 }],
  });

  it("credits no value (all of it is over-improvement loss)", () => {
    expect(r.cappedTotalValueAdded).toBe(0);
    expect(r.projectedHomeValue).toBe(400_000);
    expect(r.overImprovement).toBe(true); // 421,250 uncapped > 400,000 ceiling
    expect(r.overImprovementLoss).toBe(21_250); // all of the raw value added
  });

  it("net equals the negative of the full cost spent", () => {
    expect(r.netValueChange).toBe(-25_000); // 0 credited − 25,000 spent
  });
});

describe("computeResaleUplift — validation", () => {
  const baseProject = { name: "Kitchen", cost: 25_000, recoupRatePct: 85 };

  it("throws RangeError on a non-positive home value or ceiling", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 0,
        neighborhoodCeiling: 480_000,
        projects: [baseProject],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 0,
        projects: [baseProject],
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on 0 projects or more than 6 projects", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [],
      }),
    ).toThrow(RangeError);

    const seven = Array.from({ length: 7 }, (_, i) => ({
      name: `Project ${i}`,
      cost: 1_000,
      recoupRatePct: 50,
    }));
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: seven,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when a recoup rate is outside 0–250", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "Kitchen", cost: 25_000, recoupRatePct: 300 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "Kitchen", cost: 25_000, recoupRatePct: -5 }],
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative project cost", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "Kitchen", cost: -1_000, recoupRatePct: 85 }],
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an empty / whitespace project name", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "", cost: 25_000, recoupRatePct: 85 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "   ", cost: 25_000, recoupRatePct: 85 }],
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeResaleUplift({
        currentHomeValue: Number.NaN,
        neighborhoodCeiling: 480_000,
        projects: [baseProject],
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeResaleUplift({
        currentHomeValue: 400_000,
        neighborhoodCeiling: 480_000,
        projects: [{ name: "Kitchen", cost: 25_000, recoupRatePct: Number.POSITIVE_INFINITY }],
      }),
    ).toThrow(TypeError);
  });

  it("allows exactly 6 projects (boundary)", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({
      name: `Project ${i}`,
      cost: 1_000,
      recoupRatePct: 50,
    }));
    const r = computeResaleUplift({
      currentHomeValue: 400_000,
      neighborhoodCeiling: 480_000,
      projects: six,
    });
    expect(r.rows).toHaveLength(6);
    expect(r.totalCost).toBe(6_000);
    expect(r.totalRawValueAdded).toBe(3_000);
  });
});
