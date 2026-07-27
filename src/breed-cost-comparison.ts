/**
 * Breed cost comparison calculator — lifetime ownership cost, side-by-side.
 *
 * Compares the lifetime cost of owning up to three breeds (dogs or cats) by
 * summing six recurring annual cost categories over each breed's lifespan and
 * adding the one-time acquisition cost. This is a PURE-MATH estimator — it
 * computes a total from the amounts the user supplies. Every dollar figure is a
 * USER INPUT; this engine asserts no breed "facts" of its own. The page that
 * drives it ships dated, clearly-labeled TYPICAL-RANGE presets (drawn from
 * NAPHIA claim data, OFA health statistics, and the APPA owner survey), but the
 * engine itself just does arithmetic on whatever it is given.
 *
 * The math, in one line, per breed:
 *
 *   lifetime total = acquisitionCost + annualTotal × lifespanYears
 *
 * Detail:
 *
 *   1. annualTotal is the sum of the six recurring categories, with a regional
 *      geo factor applied to the two categories that vary most by location:
 *        annualTotal = annualFood
 *                    + annualVet      × geoFactor   ← regional vet pricing
 *                    + annualGrooming × geoFactor   ← regional grooming pricing
 *                    + annualInsurance
 *                    + annualSupplies
 *      The geo factor multiplies ONLY vet + grooming. Food, insurance, and
 *      supplies are treated as nationally consistent (kibble and pet-store
 *      pricing barely move by metro; premiums are set by carrier tables, not
 *      the groomer down the street).
 *
 *   2. lifetimeTotal = acquisitionCost + annualTotal × lifespanYears.
 *      The per-category lifetime breakdown is the geo-adjusted per-year figure
 *      times the lifespan, so the five breakdown lines always sum to
 *      (lifetimeTotal − acquisitionCost).
 *
 *   3. Summary: the breed with the lowest lifetimeTotal is the cheapest; the
 *      highest is the costliest; maxLifetimeDifference is the gap between them.
 *
 * The lifespan counterintuition: a breed with a HIGH annual cost but a SHORT
 * lifespan can have a LOWER lifetime total than a cheap breed that lives much
 * longer — you feed, insure, and care for the long-lived pet for many more
 * years. This engine surfaces that by always computing the full lifetime total
 * across every category, not just the headline vet number.
 *
 * Tie-breaking: when two or more breeds share the same lifetime total, the FIRST
 * one in input order wins the cheapest/costliest designation (stable, so the
 * result is deterministic and matches the order the user entered breeds).
 *
 * Disclaimer: this calculator is a PLANNING ESTIMATE, not a quote and not breed
 * health advice. Per-animal variance inside any breed is enormous — an
 * individual dog's actual vet bills depend on genetics, luck, diet, and the
 * care you choose. Use the presets as a starting point and replace them with
 * quotes and your own budget.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface BreedProfile {
  /** Display name for the breed. Must be a non-empty string. */
  name: string;
  /** Expected lifespan in years. Integer in [1, 25]. */
  lifespanYears: number;
  /** One-time acquisition cost (breeder price or adoption fee). Must be >= 0. */
  acquisitionCost: number;
  /** Annual food cost. Must be >= 0. */
  annualFood: number;
  /** Annual veterinary cost (routine + expected unplanned, combined). Must be >= 0. */
  annualVet: number;
  /** Annual professional grooming cost. Must be >= 0. */
  annualGrooming: number;
  /** Annual pet-insurance premium. Must be >= 0. */
  annualInsurance: number;
  /** Annual supplies, treats, toys, and incidentals. Must be >= 0. */
  annualSupplies: number;
}

export interface BreedComparisonInputs {
  /** Breeds to compare. Length must be in [1, 3]. */
  breeds: BreedProfile[];
  /**
   * Regional cost multiplier applied to annualVet + annualGrooming ONLY.
   * Optional; defaults to 1.0 (national baseline). Must be > 0. A high-cost
   * metro might run ~1.3; a low-cost rural area ~0.85.
   */
  geoFactor?: number;
}

export interface BreedCostRow {
  /** Breed name (echoes the input). */
  name: string;
  /** Lifespan in years (echoes the input). */
  lifespanYears: number;
  /** One-time acquisition cost (echoes the input). */
  acquisitionCost: number;
  /** Sum of the six (geo-adjusted) annual categories, per year. */
  annualTotal: number;
  /** acquisitionCost + annualTotal × lifespanYears. */
  lifetimeTotal: number;
  /** Per-category lifetime cost = (geo-adjusted) per-year × lifespanYears. */
  lifetimeBreakdown: {
    food: number;
    vet: number;
    grooming: number;
    insurance: number;
    supplies: number;
  };
}

export interface BreedComparisonResult {
  /** One row per input breed, in the same order as the input. */
  rows: BreedCostRow[];
  /** Name of the breed with the lowest lifetimeTotal (first wins on ties). */
  cheapestName: string;
  /** Name of the breed with the highest lifetimeTotal (first wins on ties). */
  costliestName: string;
  /** costliest.lifetimeTotal − cheapest.lifetimeTotal (>= 0; 0 for one breed). */
  maxLifetimeDifference: number;
}

/** National baseline for the regional cost multiplier (no adjustment). */
export const DEFAULT_GEO_FACTOR = 1.0;

const MIN_BREEDS = 1;
const MAX_BREEDS = 3;
const MIN_LIFESPAN = 1;
const MAX_LIFESPAN = 25;

export function compareBreedCosts(inputs: BreedComparisonInputs): BreedComparisonResult {
  const { breeds, geoFactor = DEFAULT_GEO_FACTOR } = inputs;

  // --- Validation --------------------------------------------------------
  if (!Array.isArray(breeds) || breeds.length < MIN_BREEDS || breeds.length > MAX_BREEDS) {
    throw new RangeError(
      `breeds must contain between ${MIN_BREEDS} and ${MAX_BREEDS} profiles; got ${
        Array.isArray(breeds) ? breeds.length : String(breeds)
      }`,
    );
  }

  assertPositive(geoFactor, "geoFactor");

  breeds.forEach((breed, i) => {
    if (typeof breed.name !== "string" || breed.name.trim().length === 0) {
      throw new RangeError(`breeds[${i}].name must be a non-empty string`);
    }

    assertFinite(breed.lifespanYears, `breeds[${i}].lifespanYears`);
    if (
      !Number.isInteger(breed.lifespanYears) ||
      breed.lifespanYears < MIN_LIFESPAN ||
      breed.lifespanYears > MAX_LIFESPAN
    ) {
      throw new RangeError(
        `breeds[${i}].lifespanYears must be an integer between ${MIN_LIFESPAN} and ${MAX_LIFESPAN}; got ${breed.lifespanYears}`,
      );
    }

    assertNonNegative(breed.acquisitionCost, `breeds[${i}].acquisitionCost`);
    assertNonNegative(breed.annualFood, `breeds[${i}].annualFood`);
    assertNonNegative(breed.annualVet, `breeds[${i}].annualVet`);
    assertNonNegative(breed.annualGrooming, `breeds[${i}].annualGrooming`);
    assertNonNegative(breed.annualInsurance, `breeds[${i}].annualInsurance`);
    assertNonNegative(breed.annualSupplies, `breeds[${i}].annualSupplies`);
  });

  // --- Per-breed cost rows -----------------------------------------------
  const rows: BreedCostRow[] = breeds.map((breed) => {
    // Geo factor applies to vet + grooming only (regional pricing).
    const adjVet = breed.annualVet * geoFactor;
    const adjGrooming = breed.annualGrooming * geoFactor;

    const annualTotal =
      breed.annualFood + adjVet + adjGrooming + breed.annualInsurance + breed.annualSupplies;

    const lifetimeTotal = breed.acquisitionCost + annualTotal * breed.lifespanYears;

    const lifetimeBreakdown = {
      food: round2(breed.annualFood * breed.lifespanYears),
      vet: round2(adjVet * breed.lifespanYears),
      grooming: round2(adjGrooming * breed.lifespanYears),
      insurance: round2(breed.annualInsurance * breed.lifespanYears),
      supplies: round2(breed.annualSupplies * breed.lifespanYears),
    };

    return {
      name: breed.name,
      lifespanYears: breed.lifespanYears,
      acquisitionCost: round2(breed.acquisitionCost),
      annualTotal: round2(annualTotal),
      lifetimeTotal: round2(lifetimeTotal),
      lifetimeBreakdown,
    };
  });

  // --- Cheapest / costliest (first wins on ties) -------------------------
  // Compare on the rounded lifetimeTotal so the headline gap matches the
  // figures the UI renders. Strict < / > keeps the FIRST row on a tie.
  let cheapest = rows[0]!;
  let costliest = rows[0]!;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.lifetimeTotal < cheapest.lifetimeTotal) {
      cheapest = row;
    }
    if (row.lifetimeTotal > costliest.lifetimeTotal) {
      costliest = row;
    }
  }

  const maxLifetimeDifference = round2(costliest.lifetimeTotal - cheapest.lifetimeTotal);

  return {
    rows,
    cheapestName: cheapest.name,
    costliestName: costliest.name,
    maxLifetimeDifference,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
