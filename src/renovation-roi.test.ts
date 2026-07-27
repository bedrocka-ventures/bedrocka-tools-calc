import { describe, expect, it } from "vitest";

import { DEFAULT_RENO_ROI_CONTINGENCY_PCT, computeRenovationROI } from "./renovation-roi";

/**
 * Hand-verified reference scenarios. The recoup rate in every case is a figure
 * the USER would look up in the Remodeling Magazine Cost vs. Value report for
 * their project and region — it is never hardcoded in the engine.
 *
 * Garage door (the classic >100% curb-appeal project):
 *   projectCost      = 1,500
 *   recoupRatePct    = 194     (CvV 2024 national average)
 *   currentHomeValue = 350,000
 *   ceiling          = 500,000 (plenty of headroom; no cap)
 *
 *   totalCost                  = 1,500 × (1 + 0/100)        = 1,500.00
 *   rawValueAdded              = 1,500 × 194/100            = 2,910.00
 *   projectedHomeValueUncapped = 350,000 + 2,910           = 352,910.00
 *   headroom                   = 500,000 − 350,000         = 150,000
 *   cappedValueAdded           = min(2,910, 150,000)       = 2,910.00
 *   projectedHomeValue         = min(352,910, 500,000)     = 352,910.00
 *   roiPct                     = 2,910 / 1,500 × 100        = 194.00
 *   netValueChange             = 2,910 − 1,500             = 1,410.00
 *   overImprovement            = 352,910 > 500,000          = false
 *   overImprovementLoss        = 2,910 − 2,910             = 0.00
 */
describe("computeRenovationROI — garage door (194% recoup, no cap)", () => {
  const r = computeRenovationROI({
    projectCost: 1_500,
    recoupRatePct: 194,
    currentHomeValue: 350_000,
    neighborhoodCeiling: 500_000,
  });

  it("computes a $2,910 raw value add at 194% recoup", () => {
    expect(r.rawValueAdded).toBe(2_910);
    expect(r.cappedValueAdded).toBe(2_910);
  });

  it("totalCost equals projectCost when contingency defaults to 0", () => {
    expect(r.totalCost).toBe(1_500);
  });

  it("reports a 194% ROI and a positive net value change", () => {
    expect(r.roiPct).toBe(194);
    expect(r.netValueChange).toBe(1_410);
  });

  it("does not flag over-improvement and has zero ceiling loss", () => {
    expect(r.overImprovement).toBe(false);
    expect(r.overImprovementLoss).toBe(0);
    expect(r.projectedHomeValue).toBe(352_910);
    expect(r.projectedHomeValueUncapped).toBe(352_910);
  });
});

/**
 * Minor kitchen remodel (a typical sub-100% project):
 *   projectCost      = 25,000
 *   recoupRatePct    = 80
 *   currentHomeValue = 400,000
 *   ceiling          = 600,000
 *
 *   rawValueAdded   = 25,000 × 0.80 = 20,000.00
 *   roiPct          = 20,000 / 25,000 × 100 = 80.00
 *   netValueChange  = 20,000 − 25,000 = −5,000.00  (recoups < cost)
 */
describe("computeRenovationROI — minor kitchen (80% recoup, sub-100%)", () => {
  const r = computeRenovationROI({
    projectCost: 25_000,
    recoupRatePct: 80,
    currentHomeValue: 400_000,
    neighborhoodCeiling: 600_000,
  });

  it("recoups 80% of cost as value", () => {
    expect(r.rawValueAdded).toBe(20_000);
    expect(r.cappedValueAdded).toBe(20_000);
    expect(r.roiPct).toBe(80);
  });

  it("nets negative because the project recoups less than it costs", () => {
    expect(r.netValueChange).toBe(-5_000);
  });

  it("does not flag over-improvement (well under the ceiling)", () => {
    expect(r.overImprovement).toBe(false);
    expect(r.overImprovementLoss).toBe(0);
  });
});

/**
 * Over-improvement: a project pushes the home past the neighborhood ceiling.
 *   projectCost      = 50,000
 *   recoupRatePct    = 100
 *   currentHomeValue = 400,000
 *   ceiling          = 420,000  (only $20k of headroom)
 *
 *   rawValueAdded              = 50,000 × 1.00       = 50,000.00
 *   projectedHomeValueUncapped = 400,000 + 50,000    = 450,000.00 (> ceiling)
 *   headroom                   = 420,000 − 400,000   = 20,000
 *   cappedValueAdded           = min(50,000, 20,000) = 20,000.00
 *   projectedHomeValue         = min(450,000, 420k)  = 420,000.00
 *   overImprovement            = 450,000 > 420,000    = true
 *   overImprovementLoss        = 50,000 − 20,000      = 30,000.00
 *   roiPct                     = 20,000 / 50,000      = 40.00
 *   netValueChange             = 20,000 − 50,000      = −30,000.00
 */
describe("computeRenovationROI — over-improvement cap", () => {
  const r = computeRenovationROI({
    projectCost: 50_000,
    recoupRatePct: 100,
    currentHomeValue: 400_000,
    neighborhoodCeiling: 420_000,
  });

  it("flags over-improvement", () => {
    expect(r.overImprovement).toBe(true);
  });

  it("caps the value added at the neighborhood headroom", () => {
    expect(r.rawValueAdded).toBe(50_000);
    expect(r.cappedValueAdded).toBe(20_000); // limited to the $20k headroom
    expect(r.projectedHomeValue).toBe(420_000); // pinned to the ceiling
    expect(r.projectedHomeValueUncapped).toBe(450_000);
  });

  it("reports the value lost to the ceiling", () => {
    expect(r.overImprovementLoss).toBe(30_000); // 50,000 − 20,000
  });

  it("ROI and net reflect the CAPPED value, not the raw value", () => {
    expect(r.roiPct).toBe(40); // 20,000 / 50,000
    expect(r.netValueChange).toBe(-30_000); // 20,000 − 50,000
  });
});

/**
 * Home already at the ceiling: headroom floors at zero, so nothing is added.
 *   currentHomeValue = 500,000, ceiling = 480,000  (already over)
 *   headroom         = max(0, 480,000 − 500,000) = 0
 *   cappedValueAdded = min(rawValueAdded, 0)       = 0
 */
describe("computeRenovationROI — home already above the ceiling", () => {
  const r = computeRenovationROI({
    projectCost: 30_000,
    recoupRatePct: 90,
    currentHomeValue: 500_000,
    neighborhoodCeiling: 480_000,
  });

  it("adds zero value (negative headroom floors at 0)", () => {
    expect(r.cappedValueAdded).toBe(0);
    expect(r.roiPct).toBe(0);
    expect(r.overImprovement).toBe(true);
    expect(r.overImprovementLoss).toBe(27_000); // rawValueAdded 27,000 − 0
    expect(r.netValueChange).toBe(-30_000); // 0 − 30,000
  });
});

/**
 * Contingency raises the true cost, lowering ROI.
 *   projectCost = 25,000, contingencyPct = 10, recoupRatePct = 85
 *   ceiling generous (no cap)
 *
 *   totalCost      = 25,000 × 1.10        = 27,500.00
 *   rawValueAdded  = 25,000 × 0.85        = 21,250.00
 *   roiPct         = 21,250 / 27,500 × 100 = 77.27 (vs 85 with no contingency)
 *   netValueChange = 21,250 − 27,500      = −6,250.00
 */
describe("computeRenovationROI — contingency lowers ROI", () => {
  const r = computeRenovationROI({
    projectCost: 25_000,
    contingencyPct: 10,
    recoupRatePct: 85,
    currentHomeValue: 400_000,
    neighborhoodCeiling: 600_000,
  });

  it("inflates the true cost by the contingency", () => {
    expect(r.totalCost).toBe(27_500);
  });

  it("value added uses the BASE cost, not the contingency-inflated cost", () => {
    expect(r.rawValueAdded).toBe(21_250); // 25,000 × 0.85, NOT 27,500 × 0.85
    expect(r.cappedValueAdded).toBe(21_250);
  });

  it("ROI drops below the recoup rate and net goes negative", () => {
    expect(r.roiPct).toBe(77.27); // 21,250 / 27,500 × 100
    expect(r.netValueChange).toBe(-6_250); // 21,250 − 27,500
  });
});

describe("computeRenovationROI — defaults + pass-through", () => {
  it("omitting contingency uses the documented default of 0", () => {
    const withDefault = computeRenovationROI({
      projectCost: 10_000,
      recoupRatePct: 70,
      currentHomeValue: 300_000,
      neighborhoodCeiling: 400_000,
    });
    const explicit = computeRenovationROI({
      projectCost: 10_000,
      contingencyPct: DEFAULT_RENO_ROI_CONTINGENCY_PCT,
      recoupRatePct: 70,
      currentHomeValue: 300_000,
      neighborhoodCeiling: 400_000,
    });
    expect(withDefault).toEqual(explicit);
    expect(DEFAULT_RENO_ROI_CONTINGENCY_PCT).toBe(0);
  });

  it("passes the Joy Score through unchanged and defaults it to 0", () => {
    const withJoy = computeRenovationROI({
      projectCost: 25_000,
      recoupRatePct: 85,
      currentHomeValue: 400_000,
      neighborhoodCeiling: 600_000,
      joyScore: 9.5,
    });
    expect(withJoy.joyScore).toBe(9.5);

    const withoutJoy = computeRenovationROI({
      projectCost: 25_000,
      recoupRatePct: 85,
      currentHomeValue: 400_000,
      neighborhoodCeiling: 600_000,
    });
    expect(withoutJoy.joyScore).toBe(0);
  });

  it("accepts yearsUntilSale for context without affecting the dollars", () => {
    const now = computeRenovationROI({
      projectCost: 25_000,
      recoupRatePct: 85,
      currentHomeValue: 400_000,
      neighborhoodCeiling: 600_000,
      yearsUntilSale: 0,
    });
    const later = computeRenovationROI({
      projectCost: 25_000,
      recoupRatePct: 85,
      currentHomeValue: 400_000,
      neighborhoodCeiling: 600_000,
      yearsUntilSale: 5,
    });
    expect(now.roiPct).toBe(later.roiPct);
    expect(now.netValueChange).toBe(later.netValueChange);
  });
});

describe("computeRenovationROI — default preset (page parity)", () => {
  // Mirrors the page's default preset: minor kitchen remodel, 10% contingency.
  //   totalCost      = 25,000 × 1.10 = 27,500
  //   rawValueAdded  = 25,000 × 0.85 = 21,250  (headroom 60,000; no cap)
  //   roiPct         = 21,250 / 27,500 × 100 = 77.27
  //   netValueChange = 21,250 − 27,500 = −6,250
  const r = computeRenovationROI({
    projectCost: 25_000,
    contingencyPct: 10,
    recoupRatePct: 85,
    currentHomeValue: 400_000,
    neighborhoodCeiling: 460_000,
    yearsUntilSale: 3,
    joyScore: 8,
  });

  it("matches the hand-verified preset figures", () => {
    expect(r.totalCost).toBe(27_500);
    expect(r.rawValueAdded).toBe(21_250);
    expect(r.cappedValueAdded).toBe(21_250); // headroom is 60,000 — no cap
    expect(r.roiPct).toBe(77.27);
    expect(r.netValueChange).toBe(-6_250);
    expect(r.overImprovement).toBe(false);
    expect(r.joyScore).toBe(8);
  });
});

describe("computeRenovationROI — validation", () => {
  it("throws RangeError when recoupRatePct exceeds 250", () => {
    expect(() =>
      computeRenovationROI({
        projectCost: 10_000,
        recoupRatePct: 251,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 400_000,
      }),
    ).toThrow(RangeError);
  });

  it("allows recoupRatePct up to 250 (curb-appeal projects exceed 100%)", () => {
    const r = computeRenovationROI({
      projectCost: 2_000,
      recoupRatePct: 220,
      currentHomeValue: 300_000,
      neighborhoodCeiling: 400_000,
    });
    expect(r.rawValueAdded).toBe(4_400); // 2,000 × 2.20
    expect(r.roiPct).toBe(220);
  });

  it("throws RangeError on a non-positive project cost", () => {
    expect(() =>
      computeRenovationROI({
        projectCost: 0,
        recoupRatePct: 85,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 400_000,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeRenovationROI({
        projectCost: -1_000,
        recoupRatePct: 85,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 400_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when the neighborhood ceiling is 0 or negative", () => {
    expect(() =>
      computeRenovationROI({
        projectCost: 10_000,
        recoupRatePct: 85,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when contingencyPct is out of 0..50", () => {
    expect(() =>
      computeRenovationROI({
        projectCost: 10_000,
        contingencyPct: 51,
        recoupRatePct: 85,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 400_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeRenovationROI({
        projectCost: Number.NaN,
        recoupRatePct: 85,
        currentHomeValue: 300_000,
        neighborhoodCeiling: 400_000,
      }),
    ).toThrow(TypeError);
  });
});
