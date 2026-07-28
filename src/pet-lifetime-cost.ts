/**
 * Lifetime pet ownership cost calculator — year-by-year additive cost model.
 *
 * Builds a forward projection of what a pet will cost across the remainder of
 * its expected life, summing every annual expense category and layering on two
 * optional adjustments (a regional cost factor and a senior-years escalation).
 * This is a PURE-MATH estimator — it computes a total from the user's own
 * dollar figures plus the user-controllable tuning factors. It is not a quote,
 * not breed/region lookup, and not a substitute for a budget conversation with
 * a veterinarian or insurer.
 *
 * The math, per projected year:
 *
 *   total(year) = food
 *               + (routineVet + unexpectedVet) × seniorMult(year)
 *               + grooming
 *               + boarding
 *               + insurance
 *               + supplies
 *               + (endOfLifeCost if final year, else 0)
 *
 * with the geographic adjustment applied to the cost lines that actually vary
 * by region — veterinary care, grooming, and boarding:
 *
 *   routineVet, unexpectedVet, grooming, boarding  ← each × geoFactor
 *   food, insurance, supplies                      ← unchanged
 *
 * Detail:
 *
 *   1. remainingYears = lifespanYears − currentAge. The schedule has one row
 *      per remaining year, 1-based, with age = currentAge + year.
 *
 *   2. geoFactor (default 1.0) scales the regionally-variable lines — vet,
 *      grooming, boarding — every year. Urban/coastal metros run high (1.3+);
 *      rural areas run low (0.8). Food, insurance premiums, and supplies are
 *      treated as roughly nationally uniform and are NOT scaled.
 *
 *   3. seniorVetMultiplier (default 1.0) escalates BOTH vet categories in the
 *      final third of remaining life — the senior years, when wellness costs,
 *      chronic-condition management, and diagnostics climb. A year is "senior"
 *      when it falls in the top third of the remaining span: i.e. its 1-based
 *      year index > ceil(remainingYears × 2 / 3). The multiplier stacks on top
 *      of geoFactor for the vet lines in those years.
 *
 *   4. endOfLifeCost (one-time) is added to the total in the FINAL year only —
 *      hospice/palliative care, euthanasia, cremation or burial. It is never
 *      scaled by geoFactor or seniorVetMultiplier.
 *
 *   5. cumulative is the running total of all year totals through that year.
 *      lifetimeTotal is the final cumulative (the mid estimate).
 *
 *   6. The low/high band is a flat ± spread around the mid estimate:
 *        lifetimeLow  = lifetimeTotal × (1 − bandPct / 100)
 *        lifetimeHigh = lifetimeTotal × (1 + bandPct / 100)
 *      It acknowledges forecasting uncertainty without pretending to a
 *      distribution — this is a planning band, not a confidence interval.
 *
 *   7. monthlyAverage = lifetimeTotal ÷ (remainingYears × 12).
 *
 * On the defaults: geoFactor = 1.0, seniorVetMultiplier = 1.0, bandPct = 25 are
 * NEUTRAL TUNING DEFAULTS, exposed as user-overridable inputs. The dollar
 * inputs themselves carry no built-in "facts" — the consuming page seeds them
 * with TYPICAL RANGES drawn from APPA / AVMA published cost data, clearly
 * labeled as starting points, not asserted truths. Real costs vary widely by
 * species, breed, size, region, owner discretion, and luck.
 *
 * Sources (used as dated context for the typical-range presets, not as a quote):
 *   - APPA — National Pet Owners Survey (annual pet-spend categories):
 *       https://www.americanpetproducts.org/research
 *   - AVMA — Veterinary Economics / pet-care cost statistics:
 *       https://www.avma.org/resources-tools/reports-statistics/economics-statistics
 *   - NAPHIA — State of the Industry Report (pet-insurance premium ranges):
 *       https://naphia.org/industry-data/state-of-the-industry-report/
 *
 * Disclaimer: this calculator is educational. It does not predict any specific
 * pet's costs or guarantee an insurance/vet price. For a pet-specific estimate,
 * consult your veterinarian and a current insurance quote.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface PetLifetimeCostInputs {
  /** Pet's current age in years. Must be >= 0. */
  currentAge: number;
  /** Total expected lifespan in years. Integer, > currentAge, <= 30. */
  lifespanYears: number;
  /** Annual food spend ($). Must be >= 0. */
  annualFood: number;
  /** Annual routine vet care ($): wellness, vaccines, preventives. >= 0. */
  annualRoutineVet: number;
  /** Annual budgeted average for unplanned/unexpected vet care ($). >= 0. */
  annualUnexpectedVet: number;
  /** Annual grooming spend ($). Must be >= 0. */
  annualGrooming: number;
  /** Annual boarding / pet-sitting spend ($). Must be >= 0. */
  annualBoarding: number;
  /** Annual pet-insurance premium ($). Must be >= 0. */
  annualInsurance: number;
  /** Annual supplies ($): toys, treats, replacements. Must be >= 0. */
  annualSupplies: number;
  /** One-time end-of-life cost ($), applied in the final year only. >= 0. */
  endOfLifeCost: number;
  /**
   * Regional cost adjustment. Optional; defaults to 1.0. Multiplies the
   * regionally-variable lines (vet + grooming + boarding) every year. Must
   * be > 0. A neutral tuning factor, not a fact.
   */
  geoFactor?: number;
  /**
   * Senior-years escalation. Optional; defaults to 1.0. Multiplies BOTH vet
   * categories in the final third of remaining life. Must be >= 1. A neutral
   * tuning factor, not a fact.
   */
  seniorVetMultiplier?: number;
  /**
   * Low/high band spread, in percent. Optional; defaults to 25. The ±% applied
   * to the mid estimate to produce the planning band. Must be in [0, 100].
   */
  bandPct?: number;
}

export interface PetLifetimeCostRow {
  /** 1-based year index, counted from now. */
  year: number;
  /** Pet's age at this year (currentAge + year). */
  age: number;
  /** Food cost this year (2 dp). */
  food: number;
  /** Routine vet cost this year, geo- and senior-adjusted (2 dp). */
  routineVet: number;
  /** Unexpected vet cost this year, geo- and senior-adjusted (2 dp). */
  unexpectedVet: number;
  /** Grooming cost this year, geo-adjusted (2 dp). */
  grooming: number;
  /** Boarding cost this year, geo-adjusted (2 dp). */
  boarding: number;
  /** Insurance premium this year (2 dp). */
  insurance: number;
  /** Supplies cost this year (2 dp). */
  supplies: number;
  /** Sum of this year's categories (+ endOfLife in the final year) (2 dp). */
  total: number;
  /** Running total of all year totals through this year (2 dp). */
  cumulative: number;
}

export interface PetLifetimeCostResult {
  /** Per-year cost schedule, length === remainingYears. */
  schedule: PetLifetimeCostRow[];
  /** Years left to project (lifespanYears − currentAge), >= 1. */
  remainingYears: number;
  /** Mid lifetime estimate = the final cumulative total (2 dp). */
  lifetimeTotal: number;
  /** Low end of the planning band = lifetimeTotal × (1 − bandPct/100) (2 dp). */
  lifetimeLow: number;
  /** High end of the planning band = lifetimeTotal × (1 + bandPct/100) (2 dp). */
  lifetimeHigh: number;
  /** Average monthly cost = lifetimeTotal ÷ (remainingYears × 12) (2 dp). */
  monthlyAverage: number;
}

/** Neutral default for the regional cost adjustment (no adjustment). */
export const DEFAULT_GEO_FACTOR = 1.0;
/** Neutral default for the senior-years vet escalation (no escalation). */
export const DEFAULT_SENIOR_VET_MULTIPLIER = 1.0;
/** Default ± band spread (percent) for the low/high planning band. */
export const DEFAULT_BAND_PCT = 25;

const MAX_LIFESPAN_YEARS = 30;

export function computePetLifetimeCost(inputs: PetLifetimeCostInputs): PetLifetimeCostResult {
  const {
    currentAge,
    lifespanYears,
    annualFood,
    annualRoutineVet,
    annualUnexpectedVet,
    annualGrooming,
    annualBoarding,
    annualInsurance,
    annualSupplies,
    endOfLifeCost,
    geoFactor = DEFAULT_GEO_FACTOR,
    seniorVetMultiplier = DEFAULT_SENIOR_VET_MULTIPLIER,
    bandPct = DEFAULT_BAND_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(currentAge, "currentAge");

  assertFinite(lifespanYears, "lifespanYears");
  if (
    !Number.isInteger(lifespanYears) ||
    lifespanYears <= currentAge ||
    lifespanYears > MAX_LIFESPAN_YEARS
  ) {
    throw new RangeError(
      `lifespanYears must be an integer greater than currentAge (${currentAge}) and at most ${MAX_LIFESPAN_YEARS}; got ${lifespanYears}`,
    );
  }

  assertNonNegative(annualFood, "annualFood");
  assertNonNegative(annualRoutineVet, "annualRoutineVet");
  assertNonNegative(annualUnexpectedVet, "annualUnexpectedVet");
  assertNonNegative(annualGrooming, "annualGrooming");
  assertNonNegative(annualBoarding, "annualBoarding");
  assertNonNegative(annualInsurance, "annualInsurance");
  assertNonNegative(annualSupplies, "annualSupplies");
  assertNonNegative(endOfLifeCost, "endOfLifeCost");

  assertPositive(geoFactor, "geoFactor");

  assertFinite(seniorVetMultiplier, "seniorVetMultiplier");
  if (seniorVetMultiplier < 1) {
    throw new RangeError(`seniorVetMultiplier must be >= 1; got ${seniorVetMultiplier}`);
  }

  assertFinite(bandPct, "bandPct");
  if (bandPct < 0 || bandPct > 100) {
    throw new RangeError(`bandPct must be between 0 and 100; got ${bandPct}`);
  }

  // --- Schedule (additive, year-by-year) ---------------------------------
  const remainingYears = lifespanYears - currentAge;
  // Guaranteed >= 1 by the lifespanYears > currentAge integer constraint above,
  // but assert for defense-in-depth so a bad refactor can't silently pass.
  if (remainingYears < 1) {
    throw new RangeError(`remainingYears must be >= 1; got ${remainingYears}`);
  }

  // Senior years = the top third of the remaining span. A year is senior when
  // its 1-based index exceeds the first two-thirds boundary.
  const seniorThreshold = Math.ceil((remainingYears * 2) / 3);

  // Geo-adjusted base figures (constant across years before senior escalation).
  const geoRoutineVet = annualRoutineVet * geoFactor;
  const geoUnexpectedVet = annualUnexpectedVet * geoFactor;
  const geoGrooming = annualGrooming * geoFactor;
  const geoBoarding = annualBoarding * geoFactor;

  const schedule: PetLifetimeCostRow[] = [];
  let cumulative = 0;

  for (let year = 1; year <= remainingYears; year++) {
    const isSenior = year > seniorThreshold;
    const isFinal = year === remainingYears;
    const vetMult = isSenior ? seniorVetMultiplier : 1;

    const food = annualFood;
    const routineVet = geoRoutineVet * vetMult;
    const unexpectedVet = geoUnexpectedVet * vetMult;
    const grooming = geoGrooming;
    const boarding = geoBoarding;
    const insurance = annualInsurance;
    const supplies = annualSupplies;
    const endOfLife = isFinal ? endOfLifeCost : 0;

    const total =
      food + routineVet + unexpectedVet + grooming + boarding + insurance + supplies + endOfLife;
    cumulative += total;

    schedule.push({
      year,
      age: currentAge + year,
      food: round2(food),
      routineVet: round2(routineVet),
      unexpectedVet: round2(unexpectedVet),
      grooming: round2(grooming),
      boarding: round2(boarding),
      insurance: round2(insurance),
      supplies: round2(supplies),
      total: round2(total),
      cumulative: round2(cumulative),
    });
  }

  // --- Summary -----------------------------------------------------------
  // `cumulative` now holds the unrounded lifetime mid estimate.
  const lifetimeTotal = cumulative;
  const lifetimeLow = lifetimeTotal * (1 - bandPct / 100);
  const lifetimeHigh = lifetimeTotal * (1 + bandPct / 100);
  const monthlyAverage = lifetimeTotal / (remainingYears * 12);

  return {
    schedule,
    remainingYears,
    lifetimeTotal: round2(lifetimeTotal),
    lifetimeLow: round2(lifetimeLow),
    lifetimeHigh: round2(lifetimeHigh),
    monthlyAverage: round2(monthlyAverage),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
