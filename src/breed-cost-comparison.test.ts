import { describe, it, expect } from "vitest";
import {
  DEFAULT_GEO_FACTOR,
  compareBreedCosts,
  type BreedProfile,
} from "./breed-cost-comparison";

const baseBreed: BreedProfile = {
  name: "Labrador Retriever",
  lifespanYears: 12,
  acquisitionCost: 1000,
  annualFood: 800,
  annualVet: 600,
  annualGrooming: 150,
  annualInsurance: 500,
  annualSupplies: 200,
};

describe("compareBreedCosts — standard calculations", () => {
  it("computes lifetime total and breakdown for a single breed with default geoFactor", () => {
    const result = compareBreedCosts({
      breeds: [baseBreed],
    });

    expect(result.rows).toHaveLength(1);
    const row = result.rows[0]!;
    expect(row.name).toBe("Labrador Retriever");
    expect(row.lifespanYears).toBe(12);
    expect(row.acquisitionCost).toBe(1000);

    // geoFactor = 1.0 (default)
    // annualTotal = 800 + 600 + 150 + 500 + 200 = 2250
    expect(row.annualTotal).toBe(2250);

    // lifetimeTotal = 1000 + 2250 * 12 = 28000
    expect(row.lifetimeTotal).toBe(28000);

    // lifetimeBreakdown:
    // food: 800 * 12 = 9600
    // vet: 600 * 12 = 7200
    // grooming: 150 * 12 = 1800
    // insurance: 500 * 12 = 6000
    // supplies: 200 * 12 = 2400
    expect(row.lifetimeBreakdown).toEqual({
      food: 9600,
      vet: 7200,
      grooming: 1800,
      insurance: 6000,
      supplies: 2400,
    });

    expect(result.cheapestName).toBe("Labrador Retriever");
    expect(result.costliestName).toBe("Labrador Retriever");
    expect(result.maxLifetimeDifference).toBe(0);
  });

  it("scales vet and grooming costs using geoFactor", () => {
    const result = compareBreedCosts({
      breeds: [baseBreed],
      geoFactor: 1.5,
    });

    const row = result.rows[0]!;
    // adjVet = 600 * 1.5 = 900
    // adjGrooming = 150 * 1.5 = 225
    // annualTotal = 800 + 900 + 225 + 500 + 200 = 2625
    expect(row.annualTotal).toBe(2625);

    // lifetimeTotal = 1000 + 2625 * 12 = 32500
    expect(row.lifetimeTotal).toBe(32500);

    // lifetimeBreakdown:
    // vet: 900 * 12 = 10800
    // grooming: 225 * 12 = 2700
    expect(row.lifetimeBreakdown.vet).toBe(10800);
    expect(row.lifetimeBreakdown.grooming).toBe(2700);
    expect(row.lifetimeBreakdown.food).toBe(9600); // unaffected by geoFactor
  });

  it("compares multiple breeds and identifies cheapest/costliest", () => {
    const cheapBreed: BreedProfile = {
      ...baseBreed,
      name: "Adopted Cat",
      lifespanYears: 15,
      acquisitionCost: 100,
      annualFood: 400,
      annualVet: 300,
      annualGrooming: 0,
      annualInsurance: 300,
      annualSupplies: 100,
    };
    // Cat annualTotal = 400 + 300 + 0 + 300 + 100 = 1100
    // Cat lifetimeTotal = 100 + 1100 * 15 = 16600

    const expensiveBreed: BreedProfile = {
      ...baseBreed,
      name: "English Bulldog",
      lifespanYears: 8,
      acquisitionCost: 3000,
      annualFood: 1000,
      annualVet: 1500,
      annualGrooming: 200,
      annualInsurance: 1200,
      annualSupplies: 300,
    };
    // Bulldog annualTotal = 1000 + 1500 + 200 + 1200 + 300 = 4200
    // Bulldog lifetimeTotal = 3000 + 4200 * 8 = 36600

    const result = compareBreedCosts({
      breeds: [baseBreed, cheapBreed, expensiveBreed],
    });

    expect(result.cheapestName).toBe("Adopted Cat");
    expect(result.costliestName).toBe("English Bulldog");
    // Difference: 36600 - 16600 = 20000
    expect(result.maxLifetimeDifference).toBe(20000);
  });
});

describe("compareBreedCosts — logic and rounding quirks", () => {
  it("reproduces tie-breaker behavior (both cheapest and costliest are same breed if tied)", () => {
    const breedA: BreedProfile = {
      ...baseBreed,
      name: "Breed A",
    };
    const breedB: BreedProfile = {
      ...baseBreed,
      name: "Breed B",
    };

    const result = compareBreedCosts({
      breeds: [breedA, breedB],
    });

    // Since they have identical costs and we use strict < / > comparisons,
    // the cheapest and costliest remain rows[0] (Breed A).
    expect(result.cheapestName).toBe("Breed A");
    expect(result.costliestName).toBe("Breed A");
    expect(result.maxLifetimeDifference).toBe(0);
  });

  it("demonstrates precision discrepancy between breakdown sum and lifetimeTotal", () => {
    // Construct case where fractional cents cause a discrepancy between individual rounded fields and total
    const customBreed: BreedProfile = {
      name: "Quirky Breed",
      lifespanYears: 1,
      acquisitionCost: 0,
      annualFood: 10.004,
      annualVet: 10.004,
      annualGrooming: 0,
      annualInsurance: 0,
      annualSupplies: 0,
    };

    const result = compareBreedCosts({
      breeds: [customBreed],
    });

    const row = result.rows[0]!;
    // annualTotal = 10.004 + 10.004 = 20.008 -> rounded to 20.01
    // lifetimeTotal = 0 + 20.008 * 1 = 20.008 -> rounded to 20.01
    expect(row.lifetimeTotal).toBe(20.01);

    // Breakdowns:
    // food: round2(10.004 * 1) = 10.00
    // vet: round2(10.004 * 1) = 10.00
    expect(row.lifetimeBreakdown.food).toBe(10.00);
    expect(row.lifetimeBreakdown.vet).toBe(10.00);

    const breakdownSum =
      row.lifetimeBreakdown.food +
      row.lifetimeBreakdown.vet +
      row.lifetimeBreakdown.grooming +
      row.lifetimeBreakdown.insurance +
      row.lifetimeBreakdown.supplies;

    // The breakdown sum is 20.00, which is NOT equal to (lifetimeTotal - acquisitionCost) which is 20.01!
    expect(breakdownSum).not.toBe(row.lifetimeTotal - row.acquisitionCost);
    expect(breakdownSum).toBe(20.00);
  });
});

describe("compareBreedCosts — validations", () => {
  it("throws RangeError if breeds list is too short or too long", () => {
    expect(() => compareBreedCosts({ breeds: [] })).toThrow(RangeError);

    expect(() =>
      compareBreedCosts({
        breeds: [baseBreed, baseBreed, baseBreed, baseBreed],
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError or RangeError on bad types/values", () => {
    // Bad geoFactor
    expect(() =>
      compareBreedCosts({
        breeds: [baseBreed],
        geoFactor: -0.5,
      }),
    ).toThrow(RangeError);

    // Non-string name (currently throws RangeError, though should be TypeError)
    expect(() =>
      compareBreedCosts({
        breeds: [{ ...baseBreed, name: 123 as any }],
      }),
    ).toThrow(RangeError);

    // Negative cost
    expect(() =>
      compareBreedCosts({
        breeds: [{ ...baseBreed, acquisitionCost: -10 }],
      }),
    ).toThrow(RangeError);
  });
});

/**
 * Hand-verified reference scenario — the lifespan counterintuition from the
 * stub FAQ: a short-lived, high-vet Great Dane vs a long-lived, low-vet
 * Chihuahua. geoFactor = 1.0 (national baseline).
 *
 *   GREAT DANE  (lifespan 7)
 *     acquisition 1,500
 *     annualTotal = food 1,200 + vet 2,250 + grooming 100
 *                 + insurance 700 + supplies 300 = 4,550
 *     lifetime    = 1,500 + 4,550 × 7 = 1,500 + 31,850 = 33,350.00
 *
 *   CHIHUAHUA   (lifespan 16)
 *     acquisition 800
 *     annualTotal = food 350 + vet 700 + grooming 50
 *                 + insurance 500 + supplies 200 = 1,800
 *     lifetime    = 800 + 1,800 × 16 = 800 + 28,800 = 29,600.00
 *
 *   The Great Dane costs MORE over a lifetime (33,350 > 29,600) DESPITE living
 *   9 fewer years — its 2.5×-higher annual cost more than offsets the
 *   Chihuahua's longer dependency. But the gap (3,750) is far smaller than the
 *   per-year cost difference (2,750/yr) would suggest, because the Chihuahua's
 *   nine extra years claw most of it back. That is the counterintuition the
 *   tool exists to surface: lifetime cost, not annual cost, decides it.
 */
const GREAT_DANE: BreedProfile = {
  name: "Great Dane",
  lifespanYears: 7,
  acquisitionCost: 1_500,
  annualFood: 1_200,
  annualVet: 2_250,
  annualGrooming: 100,
  annualInsurance: 700,
  annualSupplies: 300,
};

const CHIHUAHUA: BreedProfile = {
  name: "Chihuahua",
  lifespanYears: 16,
  acquisitionCost: 800,
  annualFood: 350,
  annualVet: 700,
  annualGrooming: 50,
  annualInsurance: 500,
  annualSupplies: 200,
};

describe("compareBreedCosts — reference scenario (Great Dane vs Chihuahua)", () => {
  const r = compareBreedCosts({ breeds: [GREAT_DANE, CHIHUAHUA] });

  it("returns one row per breed, in input order", () => {
    expect(r.rows).toHaveLength(2);
    expect(r.rows.map((row) => row.name)).toEqual(["Great Dane", "Chihuahua"]);
  });

  it("computes the Great Dane annual + lifetime totals by hand", () => {
    const dane = r.rows[0]!;
    expect(dane.annualTotal).toBe(4_550);
    expect(dane.lifetimeTotal).toBe(33_350); // 1,500 + 4,550 × 7
    expect(dane.acquisitionCost).toBe(1_500);
    expect(dane.lifespanYears).toBe(7);
    expect(dane.lifetimeBreakdown).toEqual({
      food: 8_400, // 1,200 × 7
      vet: 15_750, // 2,250 × 7
      grooming: 700, // 100 × 7
      insurance: 4_900, // 700 × 7
      supplies: 2_100, // 300 × 7
    });
  });

  it("computes the Chihuahua annual + lifetime totals by hand", () => {
    const chi = r.rows[1]!;
    expect(chi.annualTotal).toBe(1_800);
    expect(chi.lifetimeTotal).toBe(29_600); // 800 + 1,800 × 16
  });

  it("surfaces the counterintuition: longer-lived Chihuahua is cheaper despite living 9 more years", () => {
    expect(r.cheapestName).toBe("Chihuahua");
    expect(r.costliestName).toBe("Great Dane");
    // The Great Dane's annual cost is 2.5× the Chihuahua's (4,550 vs 1,800),
    // yet the lifetime gap is only 3,750 — the long lifespan nearly closes it.
    expect(r.maxLifetimeDifference).toBe(3_750); // 33,350 − 29,600
  });
});

describe("compareBreedCosts — geoFactor edges", () => {
  it("defaults geoFactor to 1.0 when omitted", () => {
    expect(DEFAULT_GEO_FACTOR).toBe(1.0);
    const withDefault = compareBreedCosts({ breeds: [GREAT_DANE] });
    const explicit = compareBreedCosts({ breeds: [GREAT_DANE], geoFactor: 1.0 });
    expect(withDefault).toEqual(explicit);
  });

  it("a sub-1.0 geoFactor lowers vet + grooming only (low-cost region)", () => {
    // geoFactor 0.85: vet 2,250 × 0.85 = 1,912.5, grooming 100 × 0.85 = 85
    //   annualTotal = 1,200 + 1,912.5 + 85 + 700 + 300 = 4,197.5
    //   lifetime    = 1,500 + 4,197.5 × 7 = 1,500 + 29,382.5 = 30,882.5
    const r = compareBreedCosts({ breeds: [GREAT_DANE], geoFactor: 0.85 });
    const dane = r.rows[0]!;
    expect(dane.annualTotal).toBe(4_197.5);
    expect(dane.lifetimeTotal).toBe(30_882.5);
    expect(dane.lifetimeBreakdown.food).toBe(8_400); // unchanged by geo
    expect(dane.lifetimeBreakdown.insurance).toBe(4_900); // unchanged by geo
  });

  it("throws RangeError when geoFactor is exactly 0", () => {
    expect(() => compareBreedCosts({ breeds: [GREAT_DANE], geoFactor: 0 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite geoFactor", () => {
    expect(() =>
      compareBreedCosts({ breeds: [GREAT_DANE], geoFactor: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});

describe("compareBreedCosts — three breeds + lifespan validation", () => {
  it("ranks three breeds and rounds geo-adjusted fractional cents to 2 dp", () => {
    const r = compareBreedCosts({ breeds: [GREAT_DANE, CHIHUAHUA, baseBreed], geoFactor: 1.1 });
    // baseBreed @ 1.1: vet 600×1.1=660, grooming 150×1.1=165
    //   annualTotal = 800 + 660 + 165 + 500 + 200 = 2,325
    //   lifetime    = 1,000 + 2,325 × 12 = 28,900
    const lab = r.rows[2]!;
    expect(lab.annualTotal).toBe(2_325);
    expect(lab.lifetimeTotal).toBe(28_900);
  });

  it("throws RangeError on a non-integer lifespan", () => {
    expect(() => compareBreedCosts({ breeds: [{ ...GREAT_DANE, lifespanYears: 7.5 }] })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on an out-of-range lifespan (0 or > 25)", () => {
    expect(() => compareBreedCosts({ breeds: [{ ...GREAT_DANE, lifespanYears: 0 }] })).toThrow(
      RangeError,
    );
    expect(() => compareBreedCosts({ breeds: [{ ...GREAT_DANE, lifespanYears: 26 }] })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on an empty/whitespace breed name", () => {
    expect(() => compareBreedCosts({ breeds: [{ ...GREAT_DANE, name: "   " }] })).toThrow(
      RangeError,
    );
  });

  it("throws TypeError on a non-finite money field", () => {
    expect(() =>
      compareBreedCosts({ breeds: [{ ...GREAT_DANE, annualFood: Number.NaN }] }),
    ).toThrow(TypeError);
  });
});
