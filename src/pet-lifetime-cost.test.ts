import { describe, expect, it } from "vitest";

import {
  DEFAULT_BAND_PCT,
  DEFAULT_GEO_FACTOR,
  DEFAULT_SENIOR_VET_MULTIPLIER,
  computePetLifetimeCost,
  type PetLifetimeCostInputs,
} from "./pet-lifetime-cost";

/**
 * Hand-verified reference scenario — the page's default "typical dog" preset:
 *
 *   currentAge 1, lifespanYears 13  → remainingYears = 12
 *   food 500, routineVet 350, unexpectedVet 600, grooming 300,
 *   boarding 400, insurance 600, supplies 350, endOfLife 350
 *   geoFactor 1.0, seniorVetMultiplier 1.3, bandPct 25
 *
 *   seniorThreshold = ceil(12 × 2 / 3) = 8  → senior years are 9, 10, 11, 12
 *
 *   Non-senior year total (years 1-8):
 *     500 + 350 + 600 + 300 + 400 + 600 + 350 = 3,100.00
 *   Senior year total (years 9-11; vet ×1.3):
 *     500 + 455 + 780 + 300 + 400 + 600 + 350 = 3,385.00
 *   Final year (year 12; senior + endOfLife 350):
 *     3,385 + 350 = 3,735.00
 *
 *   lifetimeTotal  = 8×3,100 + 3×3,385 + 3,735
 *                  = 24,800 + 10,155 + 3,735 = 38,690.00
 *   lifetimeLow    = 38,690 × 0.75 = 29,017.50
 *   lifetimeHigh   = 38,690 × 1.25 = 48,362.50
 *   monthlyAverage = 38,690 / (12 × 12) = 38,690 / 144 = 268.68
 */
const DEFAULT_PRESET: PetLifetimeCostInputs = {
  currentAge: 1,
  lifespanYears: 13,
  annualFood: 500,
  annualRoutineVet: 350,
  annualUnexpectedVet: 600,
  annualGrooming: 300,
  annualBoarding: 400,
  annualInsurance: 600,
  annualSupplies: 350,
  endOfLifeCost: 350,
  geoFactor: 1.0,
  seniorVetMultiplier: 1.3,
  bandPct: 25,
};

describe("computePetLifetimeCost — reference scenario (default dog preset)", () => {
  const r = computePetLifetimeCost(DEFAULT_PRESET);

  it("produces a 12-row schedule with correct year/age indexing", () => {
    expect(r.remainingYears).toBe(12);
    expect(r.schedule).toHaveLength(12);
    expect(r.schedule.map((row) => row.year)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // age = currentAge (1) + year
    expect(r.schedule.map((row) => row.age)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it("non-senior years (1-8) sum every category at base rates ($3,100)", () => {
    for (let i = 0; i < 8; i++) {
      const row = r.schedule[i]!;
      expect(row.routineVet).toBe(350);
      expect(row.unexpectedVet).toBe(600);
      expect(row.total).toBe(3_100);
    }
  });

  it("senior years (9-11) escalate BOTH vet categories by 1.3×", () => {
    for (const i of [8, 9, 10]) {
      const row = r.schedule[i]!;
      expect(row.routineVet).toBe(455); // 350 × 1.3
      expect(row.unexpectedVet).toBe(780); // 600 × 1.3
      expect(row.total).toBe(3_385);
    }
  });

  it("end-of-life cost lands ONLY in the final year (year 12)", () => {
    // Year 11 is senior but not final → no endOfLife.
    expect(r.schedule[10]!.total).toBe(3_385);
    // Year 12 is senior AND final → endOfLife adds 350.
    expect(r.schedule[11]!.total).toBe(3_735); // 3,385 + 350
  });

  it("cumulative is monotonically increasing and ends at the lifetime total", () => {
    for (let i = 1; i < r.schedule.length; i++) {
      expect(r.schedule[i]!.cumulative).toBeGreaterThan(r.schedule[i - 1]!.cumulative);
    }
    expect(r.schedule[0]!.cumulative).toBe(3_100);
    expect(r.schedule[7]!.cumulative).toBe(24_800); // 8 × 3,100
    expect(r.schedule[11]!.cumulative).toBe(38_690); // final cumulative
  });

  it("summary: lifetimeTotal, low/high band, monthlyAverage", () => {
    expect(r.lifetimeTotal).toBe(38_690);
    expect(r.lifetimeLow).toBe(29_017.5); // 38,690 × 0.75
    expect(r.lifetimeHigh).toBe(48_362.5); // 38,690 × 1.25
    expect(r.monthlyAverage).toBe(268.68); // 38,690 / 144
  });
});

describe("computePetLifetimeCost — adjustment factors", () => {
  it("geoFactor scales vet + grooming + boarding but NOT food/insurance/supplies", () => {
    // No senior escalation, single-multiplier case, 1-year span keeps it simple.
    const r = computePetLifetimeCost({
      currentAge: 0,
      lifespanYears: 1,
      annualFood: 500,
      annualRoutineVet: 300,
      annualUnexpectedVet: 200,
      annualGrooming: 100,
      annualBoarding: 400,
      annualInsurance: 600,
      annualSupplies: 350,
      endOfLifeCost: 0,
      geoFactor: 1.5,
      seniorVetMultiplier: 1.0,
      bandPct: 0,
    });
    const row = r.schedule[0]!;
    expect(row.routineVet).toBe(450); // 300 × 1.5
    expect(row.unexpectedVet).toBe(300); // 200 × 1.5
    expect(row.grooming).toBe(150); // 100 × 1.5
    expect(row.boarding).toBe(600); // 400 × 1.5
    // Untouched lines:
    expect(row.food).toBe(500);
    expect(row.insurance).toBe(600);
    expect(row.supplies).toBe(350);
  });

  it("seniorVetMultiplier and geoFactor stack on the vet lines in senior years", () => {
    // remainingYears 3 → seniorThreshold = ceil(3×2/3) = 2 → year 3 is senior.
    const r = computePetLifetimeCost({
      currentAge: 0,
      lifespanYears: 3,
      annualFood: 0,
      annualRoutineVet: 100,
      annualUnexpectedVet: 100,
      annualGrooming: 0,
      annualBoarding: 0,
      annualInsurance: 0,
      annualSupplies: 0,
      endOfLifeCost: 0,
      geoFactor: 2.0,
      seniorVetMultiplier: 1.5,
      bandPct: 0,
    });
    // Year 1 (non-senior): vet × geo only → 100×2 each.
    expect(r.schedule[0]!.routineVet).toBe(200);
    expect(r.schedule[0]!.unexpectedVet).toBe(200);
    // Year 3 (senior): vet × geo × senior → 100 × 2 × 1.5 = 300 each.
    expect(r.schedule[2]!.routineVet).toBe(300);
    expect(r.schedule[2]!.unexpectedVet).toBe(300);
  });

  it("band math: bandPct widens symmetrically around the mid estimate", () => {
    const r = computePetLifetimeCost({
      currentAge: 0,
      lifespanYears: 1,
      annualFood: 1_000,
      annualRoutineVet: 0,
      annualUnexpectedVet: 0,
      annualGrooming: 0,
      annualBoarding: 0,
      annualInsurance: 0,
      annualSupplies: 0,
      endOfLifeCost: 0,
      bandPct: 40,
    });
    expect(r.lifetimeTotal).toBe(1_000);
    expect(r.lifetimeLow).toBe(600); // 1,000 × 0.60
    expect(r.lifetimeHigh).toBe(1_400); // 1,000 × 1.40
  });

  it("monthlyAverage divides the lifetime total over remainingYears × 12", () => {
    const r = computePetLifetimeCost({
      currentAge: 2,
      lifespanYears: 4, // remainingYears = 2 → 24 months
      annualFood: 1_200,
      annualRoutineVet: 0,
      annualUnexpectedVet: 0,
      annualGrooming: 0,
      annualBoarding: 0,
      annualInsurance: 0,
      annualSupplies: 0,
      endOfLifeCost: 0,
      seniorVetMultiplier: 1.0,
      bandPct: 0,
    });
    expect(r.lifetimeTotal).toBe(2_400); // 2 × 1,200
    expect(r.monthlyAverage).toBe(100); // 2,400 / 24
  });
});

describe("computePetLifetimeCost — defaults + edge cases", () => {
  it("omitting the optional factors uses the neutral documented defaults", () => {
    const base = {
      currentAge: 1,
      lifespanYears: 13,
      annualFood: 500,
      annualRoutineVet: 350,
      annualUnexpectedVet: 600,
      annualGrooming: 300,
      annualBoarding: 400,
      annualInsurance: 600,
      annualSupplies: 350,
      endOfLifeCost: 350,
    };
    const implicit = computePetLifetimeCost(base);
    const explicit = computePetLifetimeCost({
      ...base,
      geoFactor: DEFAULT_GEO_FACTOR,
      seniorVetMultiplier: DEFAULT_SENIOR_VET_MULTIPLIER,
      bandPct: DEFAULT_BAND_PCT,
    });
    expect(implicit).toEqual(explicit);
    expect(DEFAULT_GEO_FACTOR).toBe(1.0);
    expect(DEFAULT_SENIOR_VET_MULTIPLIER).toBe(1.0);
    expect(DEFAULT_BAND_PCT).toBe(25);
  });

  it("single remaining year applies endOfLife and treats that year as senior", () => {
    // remainingYears 1 → seniorThreshold = ceil(2/3) = 1 → year 1 is NOT > 1,
    // so the lone year is non-senior; endOfLife still lands (final year).
    const r = computePetLifetimeCost({
      currentAge: 14,
      lifespanYears: 15,
      annualFood: 500,
      annualRoutineVet: 350,
      annualUnexpectedVet: 600,
      annualGrooming: 300,
      annualBoarding: 400,
      annualInsurance: 600,
      annualSupplies: 350,
      endOfLifeCost: 350,
      seniorVetMultiplier: 2.0,
      bandPct: 25,
    });
    expect(r.remainingYears).toBe(1);
    expect(r.schedule).toHaveLength(1);
    // Vet NOT escalated (year 1 is not > threshold 1), endOfLife included.
    expect(r.schedule[0]!.routineVet).toBe(350);
    expect(r.schedule[0]!.total).toBe(3_450); // 3,100 + 350 endOfLife
    expect(r.lifetimeTotal).toBe(3_450);
  });
});

describe("computePetLifetimeCost — validation", () => {
  const valid: PetLifetimeCostInputs = { ...DEFAULT_PRESET };

  it("throws RangeError when lifespanYears is not an integer > currentAge", () => {
    expect(() => computePetLifetimeCost({ ...valid, lifespanYears: 1 })).toThrow(RangeError); // == currentAge
    expect(() => computePetLifetimeCost({ ...valid, currentAge: 5, lifespanYears: 4 })).toThrow(
      RangeError,
    ); // < currentAge
    expect(() => computePetLifetimeCost({ ...valid, lifespanYears: 12.5 })).toThrow(RangeError); // non-integer
    expect(() => computePetLifetimeCost({ ...valid, currentAge: 0, lifespanYears: 31 })).toThrow(
      RangeError,
    ); // > 30
  });

  it("throws RangeError on negative dollar inputs", () => {
    expect(() => computePetLifetimeCost({ ...valid, annualFood: -1 })).toThrow(RangeError);
    expect(() => computePetLifetimeCost({ ...valid, endOfLifeCost: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on out-of-range factors", () => {
    expect(() => computePetLifetimeCost({ ...valid, geoFactor: 0 })).toThrow(RangeError); // must be > 0
    expect(() => computePetLifetimeCost({ ...valid, geoFactor: -1 })).toThrow(RangeError);
    expect(() => computePetLifetimeCost({ ...valid, seniorVetMultiplier: 0.9 })).toThrow(RangeError); // must be >= 1
    expect(() => computePetLifetimeCost({ ...valid, bandPct: -1 })).toThrow(RangeError);
    expect(() => computePetLifetimeCost({ ...valid, bandPct: 101 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computePetLifetimeCost({ ...valid, annualFood: Number.NaN })).toThrow(TypeError);
    expect(() =>
      computePetLifetimeCost({ ...valid, currentAge: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
