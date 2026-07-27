/**
 * Car depreciation calculator — declining-balance value projection.
 *
 * Models how a vehicle's market value falls over a hold period using the
 * standard "declining-balance" (a.k.a. reducing-balance) method that auto-
 * valuation guides use: a larger first-year drop followed by a flatter,
 * constant annual rate thereafter. This is a PURE-MATH estimator — it computes
 * a value from the inputs plus the user-controllable depreciation rates. It is
 * not a market quote and not a make/model lookup.
 *
 * The math, in one line:
 *
 *   end value = start value × (1 − this-year's depreciation rate)
 *
 * Detail:
 *
 *   1. Year 1 applies the first-year drop:
 *        value₁ = purchasePrice × (1 − firstYearDropPct / 100)
 *      New vehicles take their steepest hit the moment they leave the lot —
 *      the difference between a "new" and a "used" title plus the first year
 *      of wear. This is the depreciation cliff.
 *
 *   2. Every subsequent year applies the flatter subsequent-year rate to the
 *      PRIOR year's end value (declining balance — the rate is on the
 *      remaining value, not the original price):
 *        valueₙ = valueₙ₋₁ × (1 − subsequentYearPct / 100)
 *
 *   3. The schedule records, per year: start value, the dollar depreciation,
 *      end value, cumulative depreciation to date, and the % of the original
 *      purchase price still retained.
 *
 *   4. Summary figures: final value after N years, total depreciation
 *      (purchasePrice − finalValue), retained-value % (finalValue ÷
 *      purchasePrice), and average annual depreciation (total ÷ years).
 *
 * On the default rates: firstYearDropPct = 20 and subsequentYearPct = 15 are
 * TYPICAL INDUSTRY AVERAGES, exposed as user-overridable inputs — they are
 * defaults, not asserted facts. Real depreciation varies widely by make,
 * model, mileage, condition, trim, and market cycle. New vehicles commonly
 * lose roughly 15–20% in the first year and around 40–60% cumulatively over
 * five years; the declining-balance defaults here land inside that band
 * (a $40,000 car at 20% / 15% retains ≈ 41.8% after five years).
 *
 * Sources (used as dated context, not as a per-vehicle quote):
 *   - U.S. Bureau of Labor Statistics — Consumer Price Index, new & used
 *     vehicles (the index series behind broad vehicle-value trends):
 *       https://www.bls.gov/cpi/
 *   - Edmunds — "Car Depreciation: How Much Value Will a New Car Lose?"
 *     (industry depreciation research; first-year and five-year ranges):
 *       https://www.edmunds.com/car-buying/how-fast-does-my-new-car-lose-value.html
 *   - Kelley Blue Book — vehicle valuation methodology (residual / resale
 *     value framework used across the auto market):
 *       https://www.kbb.com/
 *
 * Disclaimer: this calculator is educational. It does not appraise a specific
 * vehicle or guarantee a resale price. For a vehicle-specific valuation, use a
 * make/model/mileage lookup (Kelley Blue Book, NADA/J.D. Power) or a dealer
 * appraisal.
 */

import { assertFinite, assertPositive } from "./types";

export interface CarDepreciationInputs {
  /** Purchase price (MSRP for new, transaction price for used). Must be > 0. */
  purchasePrice: number;
  /** Number of years to project. Integer in [1, 30]. */
  years: number;
  /**
   * First-year value drop, in percent (0–100). Optional; defaults to 20 — a
   * typical industry figure, not a hardcoded fact. User-overridable.
   */
  firstYearDropPct?: number;
  /**
   * Each subsequent year's value drop, in percent (0–100). Optional; defaults
   * to 15 — a typical industry figure, not a hardcoded fact. User-overridable.
   */
  subsequentYearPct?: number;
}

export interface CarDepreciationScheduleRow {
  /** 1-based year index. */
  year: number;
  /** Value at the start of this year (= prior year's endValue, or price in year 1). */
  startValue: number;
  /** Dollars of value lost this year (startValue − endValue). */
  depreciation: number;
  /** Value at the end of this year. */
  endValue: number;
  /** Total value lost from purchase through the end of this year. */
  cumulativeDepreciation: number;
  /** Percent of the original purchase price still retained at year end (2 dp). */
  retainedPct: number;
}

export interface CarDepreciationResult {
  /** Per-year value schedule, length === inputs.years. */
  schedule: CarDepreciationScheduleRow[];
  /** Value at the end of the final projected year. */
  finalValue: number;
  /** Total value lost over the hold period (purchasePrice − finalValue). */
  totalDepreciation: number;
  /** Percent of the original purchase price retained at the end (2 dp). */
  retainedValuePct: number;
  /** Average dollars of depreciation per year (totalDepreciation ÷ years). */
  avgAnnualDepreciation: number;
}

/** Typical industry default for the first-year value drop (percent). */
export const DEFAULT_FIRST_YEAR_DROP_PCT = 20;
/** Typical industry default for each subsequent year's value drop (percent). */
export const DEFAULT_SUBSEQUENT_YEAR_PCT = 15;

const MIN_YEARS = 1;
const MAX_YEARS = 30;

export function computeCarDepreciation(inputs: CarDepreciationInputs): CarDepreciationResult {
  const {
    purchasePrice,
    years,
    firstYearDropPct = DEFAULT_FIRST_YEAR_DROP_PCT,
    subsequentYearPct = DEFAULT_SUBSEQUENT_YEAR_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(purchasePrice, "purchasePrice");

  assertFinite(years, "years");
  if (!Number.isInteger(years) || years < MIN_YEARS || years > MAX_YEARS) {
    throw new RangeError(
      `years must be an integer between ${MIN_YEARS} and ${MAX_YEARS}; got ${years}`,
    );
  }

  assertFinite(firstYearDropPct, "firstYearDropPct");
  if (firstYearDropPct < 0 || firstYearDropPct > 100) {
    throw new RangeError(`firstYearDropPct must be between 0 and 100; got ${firstYearDropPct}`);
  }

  assertFinite(subsequentYearPct, "subsequentYearPct");
  if (subsequentYearPct < 0 || subsequentYearPct > 100) {
    throw new RangeError(`subsequentYearPct must be between 0 and 100; got ${subsequentYearPct}`);
  }

  // --- Schedule (declining balance) --------------------------------------
  const firstYearRetention = 1 - firstYearDropPct / 100;
  const subsequentRetention = 1 - subsequentYearPct / 100;

  const schedule: CarDepreciationScheduleRow[] = [];
  let startValue = purchasePrice;

  for (let year = 1; year <= years; year++) {
    const retention = year === 1 ? firstYearRetention : subsequentRetention;
    const endValue = startValue * retention;
    const depreciation = startValue - endValue;
    const cumulativeDepreciation = purchasePrice - endValue;
    const retainedPct = (endValue / purchasePrice) * 100;

    schedule.push({
      year,
      startValue: round2(startValue),
      depreciation: round2(depreciation),
      endValue: round2(endValue),
      cumulativeDepreciation: round2(cumulativeDepreciation),
      retainedPct: round2(retainedPct),
    });

    startValue = endValue;
  }

  // --- Summary -----------------------------------------------------------
  // `startValue` now holds the unrounded final-year end value.
  const finalValue = startValue;
  const totalDepreciation = purchasePrice - finalValue;
  const retainedValuePct = (finalValue / purchasePrice) * 100;
  const avgAnnualDepreciation = totalDepreciation / years;

  return {
    schedule,
    finalValue: round2(finalValue),
    totalDepreciation: round2(totalDepreciation),
    retainedValuePct: round2(retainedValuePct),
    avgAnnualDepreciation: round2(avgAnnualDepreciation),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
