/**
 * Lost wages calculator — past lost wages + present-valued future lost earning
 * capacity, for personal-injury case-preparation reference.
 *
 * Models the lost-earnings component of a personal-injury claim in two parts,
 * exactly the way a forensic economist frames it for a settlement memo:
 *
 *   1. PAST lost wages — earnings actually missed between the injury date and
 *      the calculation date. The loss already happened, so it is NOT discounted.
 *
 *   2. FUTURE lost earning capacity — the projected reduction in future
 *      earnings (from a permanent partial or total disability), grown for real
 *      wage growth and then DISCOUNTED back to present value. The discount is
 *      the part most online tools skip; without it the claim is overstated and
 *      a defense economist will reduce it. A $50,000/year loss for 20 years is
 *      not a $1,000,000 claim — at a 4% discount it is roughly $680,000.
 *
 * This is a PURE-MATH ESTIMATOR. It computes a number from the user's inputs
 * plus user-controllable assumptions. It is NOT litigation testimony, NOT legal
 * advice, and NOT a substitute for a forensic economist on a real claim.
 *
 * The math, in brief:
 *
 *   fullCompRate = annualGrossWages × (1 + benefitsPct / 100)
 *     Employer-provided benefits (health premiums, 401(k) match, pension, paid
 *     time off, bonuses) commonly add 25–40% to the wage base. They are part of
 *     the true compensation rate for lost-earnings purposes.
 *
 *   pastLostWages = fullCompRate / 12 × pastMonthsOff
 *     A simple proration of the full compensation rate over the months of past
 *     lost work. No discounting — the loss is already realized.
 *
 *   Future stream (for t = 1 … ceil(workLifeYears), 1-based):
 *     annualFutureLoss = fullCompRate × futureReductionPct / 100
 *     projectedLoss(t) = annualFutureLoss × (1 + g)^(t−1) × yearFraction(t)
 *     discountedLoss(t) = projectedLoss(t) / (1 + d)^t
 *       where g = realWageGrowthPct / 100, d = discountRatePct / 100, and
 *       yearFraction(t) = 1 for full years and the fractional remainder for the
 *       final partial year (a work-life expectancy of 20.5 years runs 20 full
 *       years plus a half year).
 *
 *   futureLostCapacityPV = Σ discountedLoss(t)
 *   totalClaim           = pastLostWages + futureLostCapacityPV
 *
 *   pvScenarios — the same future PV recomputed at discountRatePct − 1, the
 *     base rate, and discountRatePct + 1. A 1-point change in the discount rate
 *     shifts the present value by roughly 10–15% on a 20-year stream, so the
 *     sensitivity is shown explicitly rather than buried in one number.
 *
 * On the defaults (all USER-OVERRIDABLE, none asserted as facts):
 *   - benefitsPct = 30 — a midpoint of the typical 25–40% employer-benefit band.
 *   - realWageGrowthPct = 1.5 — a typical real (above-CPI) wage-growth figure.
 *   - discountRatePct = 4 — an IRS Applicable Federal Rate (AFR) mid-term-style
 *     default. The AFR is published monthly; this is a reasonable estimator
 *     default, not the rate for any specific claim.
 *
 * Important methodological notes (documented, not hidden):
 *   - GROSS BASIS. Personal-injury recoveries for physical injury are generally
 *     EXCLUDED from gross income under IRC §104(a)(2), so lost wages are computed
 *     on a gross (pre-tax) basis — there is no tax gross-down here. (Punitive
 *     damages, interest, and emotional-distress-only claims are exceptions; a
 *     CPA/attorney handles those.)
 *   - WORK-LIFE EXPECTANCY IS USER-ENTERED. `workLifeYears` is the BLS Work-Life
 *     Tables value for the plaintiff's age / sex / education, entered by the
 *     user. It is deliberately NOT "years to age 65" — using years-to-retirement
 *     instead of WLE is the most common defense-economist objection.
 *   - DISCOUNT RATE DEFAULT IS THE AFR. Some economists use a real discount rate
 *     (1–2.5%) on real-dollar earnings; others use a nominal rate (4–6%) on
 *     nominal projections. Either is fine if wages and discount are consistent.
 *
 * Sources (used as dated context, not as a per-claim opinion):
 *   - U.S. Bureau of Labor Statistics — Work-Life Tables (Worklife Estimates):
 *       https://www.bls.gov/opub/mlr/cwc/worklife-estimates-effects-of-race-and-education.pdf
 *   - IRC §104(a)(2) — exclusion of personal-injury settlements from gross income:
 *       https://www.law.cornell.edu/uscode/text/26/104
 *   - IRS Applicable Federal Rates (AFR) — published monthly:
 *       https://www.irs.gov/applicable-federal-rates
 *
 * Disclaimer: this calculator is for educational use and case-preparation
 * reference only. It is not litigation testimony, not legal advice, and not a
 * substitute for a forensic economist and a licensed attorney on a real claim.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface LostWagesInputs {
  /** Pre-injury annual gross (pre-tax) wages. Must be > 0. */
  annualGrossWages: number;
  /**
   * Employer-provided benefits as a percent of wages (0–100). Optional;
   * defaults to 30 — a midpoint of the typical 25–40% band. User-overridable.
   */
  benefitsPct?: number;
  /** Months of past lost work, injury date → calculation date. Must be >= 0. */
  pastMonthsOff: number;
  /**
   * Projected percent reduction in future earning capacity (0–100). 100 = total
   * disability; 0 = no future loss.
   */
  futureReductionPct: number;
  /**
   * BLS Work-Life Expectancy in years (user-entered from the BLS Work-Life
   * Tables for the plaintiff's age / sex / education). Must be >= 0. Fractional
   * values are allowed; the final partial year is prorated.
   */
  workLifeYears: number;
  /**
   * Real wage growth above CPI, in percent. Optional; defaults to 1.5 — a
   * typical figure, not an asserted fact. Range −5 … 10. User-overridable.
   */
  realWageGrowthPct?: number;
  /**
   * Discount rate used to present-value the future stream, in percent.
   * Optional; defaults to 4 — an IRS AFR mid-term-style default. Range 0 … 15.
   * User-overridable.
   */
  discountRatePct?: number;
}

export interface LostWagesYearRow {
  /** 1-based year index of the future-loss stream. */
  year: number;
  /** Nominal projected loss this year (grown, prorated for a partial final year). */
  projectedLoss: number;
  /** Present value of this year's projected loss (discounted to today). */
  discountedLoss: number;
  /** Cumulative present value of the future stream through this year. */
  cumulativeDiscounted: number;
}

export interface LostWagesResult {
  /** Full compensation rate: annualGrossWages × (1 + benefitsPct / 100). */
  fullCompRate: number;
  /** Past lost wages: fullCompRate / 12 × pastMonthsOff (not discounted). */
  pastLostWages: number;
  /** Per-year future-loss schedule, length === ceil(workLifeYears). */
  futureSchedule: LostWagesYearRow[];
  /** Present value of the future reduced-earnings stream (Σ discountedLoss). */
  futureLostCapacityPV: number;
  /** Total lost-earnings claim: pastLostWages + futureLostCapacityPV. */
  totalClaim: number;
  /** Future PV recomputed at discountRatePct − 1 / base / + 1 points. */
  pvScenarios: { lowRate: number; midRate: number; highRate: number };
}

/** Typical default for employer benefits as a percent of wages. */
export const DEFAULT_BENEFITS_PCT = 30;
/** Typical default real (above-CPI) wage growth, in percent. */
export const DEFAULT_REAL_WAGE_GROWTH_PCT = 1.5;
/** Default discount rate (IRS AFR mid-term-style), in percent. */
export const DEFAULT_LOST_WAGES_DISCOUNT_PCT = 4;

const MIN_GROWTH_PCT = -5;
const MAX_GROWTH_PCT = 10;
const MIN_DISCOUNT_PCT = 0;
const MAX_DISCOUNT_PCT = 15;

export function computeLostWages(inputs: LostWagesInputs): LostWagesResult {
  const {
    annualGrossWages,
    benefitsPct = DEFAULT_BENEFITS_PCT,
    pastMonthsOff,
    futureReductionPct,
    workLifeYears,
    realWageGrowthPct = DEFAULT_REAL_WAGE_GROWTH_PCT,
    discountRatePct = DEFAULT_LOST_WAGES_DISCOUNT_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(annualGrossWages, "annualGrossWages");

  assertFinite(benefitsPct, "benefitsPct");
  if (benefitsPct < 0 || benefitsPct > 100) {
    throw new RangeError(`benefitsPct must be between 0 and 100; got ${benefitsPct}`);
  }

  assertNonNegative(pastMonthsOff, "pastMonthsOff");

  assertFinite(futureReductionPct, "futureReductionPct");
  if (futureReductionPct < 0 || futureReductionPct > 100) {
    throw new RangeError(`futureReductionPct must be between 0 and 100; got ${futureReductionPct}`);
  }

  assertNonNegative(workLifeYears, "workLifeYears");

  assertFinite(realWageGrowthPct, "realWageGrowthPct");
  if (realWageGrowthPct < MIN_GROWTH_PCT || realWageGrowthPct > MAX_GROWTH_PCT) {
    throw new RangeError(
      `realWageGrowthPct must be between ${MIN_GROWTH_PCT} and ${MAX_GROWTH_PCT}; got ${realWageGrowthPct}`,
    );
  }

  assertFinite(discountRatePct, "discountRatePct");
  if (discountRatePct < MIN_DISCOUNT_PCT || discountRatePct > MAX_DISCOUNT_PCT) {
    throw new RangeError(
      `discountRatePct must be between ${MIN_DISCOUNT_PCT} and ${MAX_DISCOUNT_PCT}; got ${discountRatePct}`,
    );
  }

  // --- Full compensation rate + past lost wages --------------------------
  const fullCompRate = annualGrossWages * (1 + benefitsPct / 100);
  const pastLostWages = (fullCompRate / 12) * pastMonthsOff;

  // --- Future stream -----------------------------------------------------
  const annualFutureLoss = fullCompRate * (futureReductionPct / 100);
  const g = realWageGrowthPct / 100;

  // PV of the future stream at an arbitrary discount rate (in percent). Shared
  // by the headline figure and the three sensitivity scenarios so they cannot
  // drift apart. Returns the unrounded sum; callers round once.
  const futurePvAtRate = (discountPct: number): number => {
    const d = discountPct / 100;
    let pv = 0;
    for (const { discounted } of futureRows(annualFutureLoss, g, d, workLifeYears)) {
      pv += discounted;
    }
    return pv;
  };

  // Build the canonical schedule at the base discount rate (rounded per row).
  const futureSchedule: LostWagesYearRow[] = [];
  let cumulative = 0;
  for (const { year, projected, discounted } of futureRows(
    annualFutureLoss,
    g,
    discountRatePct / 100,
    workLifeYears,
  )) {
    cumulative += discounted;
    futureSchedule.push({
      year,
      projectedLoss: round2(projected),
      discountedLoss: round2(discounted),
      cumulativeDiscounted: round2(cumulative),
    });
  }

  const futureLostCapacityPV = futurePvAtRate(discountRatePct);
  const totalClaim = pastLostWages + futureLostCapacityPV;

  // --- Sensitivity: discount −1 / base / +1, clamped to the legal range -----
  const lowRate = futurePvAtRate(clampDiscount(discountRatePct - 1));
  const highRate = futurePvAtRate(clampDiscount(discountRatePct + 1));

  return {
    fullCompRate: round2(fullCompRate),
    pastLostWages: round2(pastLostWages),
    futureSchedule,
    futureLostCapacityPV: round2(futureLostCapacityPV),
    totalClaim: round2(totalClaim),
    pvScenarios: {
      // A LOWER discount rate yields a HIGHER present value, so lowRate ≥ midRate
      // ≥ highRate. The labels describe the discount rate, not the PV magnitude.
      lowRate: round2(lowRate),
      midRate: round2(futureLostCapacityPV),
      highRate: round2(highRate),
    },
  };
}

// ---------- helpers -----------------------------------------------------

/**
 * Generates the per-year future-loss rows (unrounded). For t = 1 … ceil(N):
 *   projectedLoss  = annualFutureLoss × (1 + g)^(t−1) × yearFraction
 *   discountedLoss = projectedLoss / (1 + d)^t
 * The final partial year is prorated by the fractional part of N.
 */
function* futureRows(
  annualFutureLoss: number,
  g: number,
  d: number,
  workLifeYears: number,
): Generator<{ year: number; projected: number; discounted: number }> {
  const fullYears = Math.floor(workLifeYears);
  const totalYears = Math.ceil(workLifeYears);
  const fractionalRemainder = workLifeYears - fullYears;

  for (let t = 1; t <= totalYears; t++) {
    const yearFraction = t <= fullYears ? 1 : fractionalRemainder;
    const projected = annualFutureLoss * Math.pow(1 + g, t - 1) * yearFraction;
    const discounted = projected / Math.pow(1 + d, t);
    yield { year: t, projected, discounted };
  }
}

/** Keep a sensitivity discount rate inside the legal [0, 15] range. */
function clampDiscount(pct: number): number {
  return Math.min(MAX_DISCOUNT_PCT, Math.max(MIN_DISCOUNT_PCT, pct));
}

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
