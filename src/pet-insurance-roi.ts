/**
 * Pet insurance ROI calculator — expected-value (EV) model.
 *
 * This is a PURE-MATH estimator. It treats pet insurance the way an actuary
 * treats any insurance product: as a bet whose expected value is the chance of
 * a claim times the payout you would receive, minus the premium you pay. It
 * does NOT recommend a carrier or a plan, it does NOT look up breed- or
 * region-specific claim odds, and it does NOT give insurance advice. Every
 * premium, probability, and cost is a USER INPUT — the defaults on the page are
 * a single dated illustrative example, not asserted facts.
 *
 * The math, in one line:
 *
 *   annual expected value = (claim probability × payout when you claim) − premium
 *
 * Detail:
 *
 *   1. Payout when you claim. A real policy pays a percentage of the bill above
 *      your deductible, capped at an annual limit:
 *        payoutPerClaim = min(
 *          annualCoverageLimit,
 *          max(0, averageClaimCost − deductible) × reimbursementPct / 100
 *        )
 *      The max(0, …) floors the reimbursable amount at zero (a bill at or below
 *      the deductible reimburses nothing); the min(limit, …) applies the cap.
 *
 *   2. Expected annual payout. The chance you claim in a given year times what
 *      that claim pays:
 *        expectedAnnualPayout = (claimProbabilityPct / 100) × payoutPerClaim
 *      This is held CONSTANT across the projection horizon. The payout
 *      distribution (bill size, claim odds) does not grow year over year in this
 *      model — only the premium does. Modeling rising claim severity with age is
 *      out of scope; this calculator answers "is the premium worth the expected
 *      payout?" at the inputs you give it.
 *
 *   3. Per-year EV. The premium can grow annually (insurers commonly raise
 *      premiums at renewal). Year n's premium and EV:
 *        premium(n) = annualPremium × (1 + premiumGrowthPct / 100)^(n−1)
 *        ev(n)      = expectedAnnualPayout − premium(n)
 *        cumulativeEV(n) = ev(1) + ev(2) + … + ev(n)
 *
 *   4. Year-1 summary. annualEV = expectedAnnualPayout − annualPremium (the
 *      first year's premium has no growth applied). `favorable` is annualEV >= 0
 *      — i.e. on average, in a single year, the policy pays at least what it
 *      costs.
 *
 *   5. Break-even claim cost. The gross vet bill at which year-1 EV is exactly
 *      zero (where buying insurance becomes a fair bet on average):
 *        breakEvenClaimCost = deductible
 *          + annualPremium / ((claimProbabilityPct / 100) × (reimbursementPct / 100))
 *      Derivation: set (claimProb × (bill − deductible) × reimb) = premium and
 *      solve for `bill`. If claim probability is 0 OR reimbursement is 0, no bill
 *      can ever make the policy pay off on average, so this returns the sentinel
 *      `Number.POSITIVE_INFINITY` (the page renders "no bill ever makes it pay
 *      off"). NOTE: this break-even ignores the annual coverage limit cap — at
 *      very large bills the cap binds and the simple linear solution no longer
 *      holds, but the cap only ever REDUCES payout, so the un-capped break-even
 *      is the optimistic (lower) bound; if the capped payout cannot reach EV=0
 *      the policy is unfavorable at every bill size regardless.
 *
 * Why EV is not the whole story (surfaced in the page, restated here): a
 * negative expected value does NOT necessarily mean "don't insure." Insurance
 * is also hardship / catastrophe protection — a rare $8,000 bill that would wipe
 * out a household's savings can justify a policy that loses money on average.
 * This tool quantifies the average bet; the catastrophe-protection value is a
 * personal risk-tolerance judgment it deliberately does not price.
 *
 * Sources (used as dated context, not as a per-pet quote):
 *   - NAPHIA — State of the Industry Report (pet insurance claim & premium data):
 *       https://naphia.org/industry-data/state-of-the-industry-report/
 *   - AVMA — Pet Health and Veterinary Care (veterinary cost context):
 *       https://www.avma.org/resources-tools/reports-statistics
 *   - APPA — National Pet Owners Survey (ownership-cost context):
 *       https://www.americanpetproducts.org/research
 *
 * Disclaimer: this calculator is educational and is not insurance advice. It
 * does not recommend a carrier, plan, or coverage level. Premiums and claim
 * odds vary widely by species, breed, age, and region — get real quotes and
 * read the policy terms before deciding.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface PetInsuranceROIInputs {
  /** Annual premium you pay. Must be >= 0. */
  annualPremium: number;
  /** Chance of a claim in a year, in percent (0–100). */
  claimProbabilityPct: number;
  /** Gross vet bill when you do claim, before deductible/reimbursement. Must be >= 0. */
  averageClaimCost: number;
  /** Annual deductible. Must be >= 0. */
  deductible: number;
  /** Percent of (bill − deductible) that is reimbursed (0–100). */
  reimbursementPct: number;
  /** Maximum annual payout (cap). Must be > 0. */
  annualCoverageLimit: number;
  /**
   * Projection horizon in years. Optional; defaults to 10. Integer in [1, 30].
   */
  years?: number;
  /**
   * Annual premium increase, in percent (0–50). Optional; defaults to 0 (flat
   * premium across the horizon).
   */
  premiumGrowthPct?: number;
}

export interface PetInsuranceROIYearRow {
  /** 1-based year index. */
  year: number;
  /** That year's premium (year-1 premium grown by premiumGrowthPct). */
  premium: number;
  /** Expected payout for the year — claimProb × payoutPerClaim (constant across years). */
  expectedPayout: number;
  /** That year's expected value: expectedPayout − premium. */
  ev: number;
  /** Running sum of ev through this year. */
  cumulativeEV: number;
}

export interface PetInsuranceROIResult {
  /** What a single claim pays: min(limit, max(0, bill − deductible) × reimb/100). */
  payoutPerClaim: number;
  /** Expected payout per year: (claimProbabilityPct/100) × payoutPerClaim. */
  expectedAnnualPayout: number;
  /** Year-1 expected value: expectedAnnualPayout − annualPremium. */
  annualEV: number;
  /** True when annualEV >= 0 (the policy pays for itself on average in year 1). */
  favorable: boolean;
  /**
   * Gross vet bill at which year-1 EV is exactly zero. Returns
   * `Number.POSITIVE_INFINITY` when claim probability is 0 or reimbursement is
   * 0 (no bill can ever make the policy pay off on average).
   */
  breakEvenClaimCost: number;
  /** Per-year EV schedule. `schedule.length === years`. */
  schedule: PetInsuranceROIYearRow[];
  /** The schedule's final cumulativeEV (total EV over the whole horizon). */
  cumulativeEV: number;
}

/** Default projection horizon, in years. */
export const DEFAULT_PET_INSURANCE_YEARS = 10;
/** Default annual premium growth, in percent (flat premium). */
export const DEFAULT_PET_INSURANCE_PREMIUM_GROWTH_PCT = 0;

const MIN_YEARS = 1;
const MAX_YEARS = 30;
const MAX_PREMIUM_GROWTH_PCT = 50;

export function computePetInsuranceROI(
  inputs: PetInsuranceROIInputs,
): PetInsuranceROIResult {
  const {
    annualPremium,
    claimProbabilityPct,
    averageClaimCost,
    deductible,
    reimbursementPct,
    annualCoverageLimit,
    years = DEFAULT_PET_INSURANCE_YEARS,
    premiumGrowthPct = DEFAULT_PET_INSURANCE_PREMIUM_GROWTH_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(annualPremium, "annualPremium");

  assertFinite(claimProbabilityPct, "claimProbabilityPct");
  if (claimProbabilityPct < 0 || claimProbabilityPct > 100) {
    throw new RangeError(
      `claimProbabilityPct must be between 0 and 100; got ${claimProbabilityPct}`,
    );
  }

  assertNonNegative(averageClaimCost, "averageClaimCost");
  assertNonNegative(deductible, "deductible");

  assertFinite(reimbursementPct, "reimbursementPct");
  if (reimbursementPct < 0 || reimbursementPct > 100) {
    throw new RangeError(
      `reimbursementPct must be between 0 and 100; got ${reimbursementPct}`,
    );
  }

  assertPositive(annualCoverageLimit, "annualCoverageLimit");

  assertFinite(years, "years");
  if (!Number.isInteger(years) || years < MIN_YEARS || years > MAX_YEARS) {
    throw new RangeError(
      `years must be an integer between ${MIN_YEARS} and ${MAX_YEARS}; got ${years}`,
    );
  }

  assertFinite(premiumGrowthPct, "premiumGrowthPct");
  if (premiumGrowthPct < 0 || premiumGrowthPct > MAX_PREMIUM_GROWTH_PCT) {
    throw new RangeError(
      `premiumGrowthPct must be between 0 and ${MAX_PREMIUM_GROWTH_PCT}; got ${premiumGrowthPct}`,
    );
  }

  // --- Core EV math ------------------------------------------------------
  // What a single claim pays: reimburse a % of the bill above the deductible,
  // floored at 0 (a bill <= deductible pays nothing) and capped at the limit.
  const reimbursable = Math.max(0, averageClaimCost - deductible) * (reimbursementPct / 100);
  const payoutPerClaim = Math.min(annualCoverageLimit, reimbursable);

  // Expected payout in any given year — held constant across the horizon.
  const claimProb = claimProbabilityPct / 100;
  const expectedAnnualPayout = claimProb * payoutPerClaim;

  // Year-1 EV (no premium growth applied to year 1).
  const annualEV = expectedAnnualPayout - annualPremium;
  const favorable = annualEV >= 0;

  // Break-even gross bill where year-1 EV = 0. Undefined (no bill ever pays off)
  // when claim probability or reimbursement is zero.
  const reimb = reimbursementPct / 100;
  const breakEvenClaimCost =
    claimProb === 0 || reimb === 0
      ? Number.POSITIVE_INFINITY
      : deductible + annualPremium / (claimProb * reimb);

  // --- Per-year schedule -------------------------------------------------
  const schedule: PetInsuranceROIYearRow[] = [];
  let cumulative = 0;

  for (let year = 1; year <= years; year++) {
    const premium = annualPremium * Math.pow(1 + premiumGrowthPct / 100, year - 1);
    const ev = expectedAnnualPayout - premium;
    cumulative += ev;

    schedule.push({
      year,
      premium: round2(premium),
      expectedPayout: round2(expectedAnnualPayout),
      ev: round2(ev),
      cumulativeEV: round2(cumulative),
    });
  }

  // `cumulative` now holds the unrounded final cumulative EV.
  return {
    payoutPerClaim: round2(payoutPerClaim),
    expectedAnnualPayout: round2(expectedAnnualPayout),
    annualEV: round2(annualEV),
    favorable,
    breakEvenClaimCost: Number.isFinite(breakEvenClaimCost)
      ? round2(breakEvenClaimCost)
      : breakEvenClaimCost,
    schedule,
    cumulativeEV: round2(cumulative),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
