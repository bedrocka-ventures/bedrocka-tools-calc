/**
 * Pet emergency fund calculator — self-insurance sizing for unexpected vet bills.
 *
 * A pet emergency fund is the self-insurance alternative to a pet-insurance
 * policy: instead of paying a monthly premium, you set aside dedicated savings
 * that you draw on when a major veterinary expense lands. This is a PURE-MATH
 * planner — it sizes a target fund from YOUR inputs (the cost of a major
 * incident, how much tail-buffer you want, what you've saved, what you can
 * save) plus a small set of user-overridable planning heuristics. It is not an
 * actuarial reserve calculation, not a Monte Carlo simulation, and not a quote.
 *
 * The math, in one line:
 *
 *   recommended fund = (cost of a major bill) × (your coverage-percentile factor)
 *                      × (out-of-pocket share, if you already carry insurance)
 *
 * Detail:
 *
 *   1. baseFund = targetMajorBillCost × percentileFactor
 *        The percentile factor scales a single "major incident" cost up to the
 *        coverage target you pick. Annual vet expense is RIGHT-SKEWED — most
 *        years are cheap, a few years carry a large surgery / emergency / cancer
 *        bill — so covering a higher percentile of the tail needs a buffer above
 *        a single typical major bill. The factors are PLANNING HEURISTICS, NOT
 *        asserted facts: 75th ≈ 1.0× (one major incident), 90th ≈ 1.4×, 95th ≈
 *        1.8× (room for a worse-than-usual or back-to-back event). They are
 *        user-selected, NOT a fitted distribution.
 *
 *   2. If you already carry insurance, you only need to self-fund the
 *      out-of-pocket portion:
 *        recommendedFund = baseFund × (1 − insuranceCoverageFactor)
 *      e.g. a policy that reimburses 80% leaves 20% for the fund to absorb.
 *
 *   3. gap = max(0, recommendedFund − currentBalance) — how much more you need.
 *      If you're already over-funded the gap floors at 0.
 *
 *   4. monthsToTarget = ceil(gap ÷ monthlySavings). If the gap is already 0 the
 *      answer is 0 months. If the gap is positive but you're saving $0/month,
 *      the target is never reached at the current rate — we return the sentinel
 *      −1 ("not reachable at $0/mo") instead of Infinity so callers render a
 *      clean "—" rather than a broken number.
 *
 *   5. Context figures: expected annual claim cost (probability × major-bill
 *      cost), annual HYSA interest if the fund were fully funded, and the
 *      flat monthly rate to close the gap in exactly 12 months — which we
 *      compare against an optional insurance premium to surface the
 *      self-insure-vs-premium trade-off. When the 12-month funding rate
 *      EXCEEDS the premium, paying the premium is the more capital-efficient
 *      path (you'd be saving faster than the insurance would cost you).
 *
 * On the defaults: hysaApyPct = 4.5 (a representative mid-2025 high-yield
 * savings rate), insuranceCoverageFactor = 0.8 (a common reimbursement share),
 * and the 75/90/95 → 1.0/1.4/1.8 percentile factors are ALL planning
 * heuristics, exposed as user-overridable inputs — defaults, not facts. Real
 * vet costs vary widely by species, breed, age, region, and condition.
 *
 * Sources (used as dated context, not as a per-pet quote):
 *   - AVMA — Pet Health Statistics:
 *       https://www.avma.org/resources-tools/reports-statistics
 *   - NAPHIA — State of the Industry Report (claim & premium data):
 *       https://naphia.org/industry-data/state-of-the-industry-report/
 *   - Nationwide / VPI Pet Insurance — annual claim data:
 *       https://www.petinsurance.com/
 *
 * Disclaimer: this calculator is educational. It does not predict your pet's
 * actual veterinary costs or guarantee that any fund size will be sufficient.
 * For a pet- and policy-specific decision, compare against an actual insurance
 * quote and your own vet's cost estimates.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** Coverage target the fund is sized to absorb (a tail percentile of annual vet expense). */
export type CoveragePercentile = 75 | 90 | 95;

export interface PetEmergencyFundInputs {
  /**
   * Cost of a significant veterinary incident (e.g. major surgery / emergency).
   * Must be > 0. This is the base the percentile factor scales.
   */
  targetMajorBillCost: number;
  /**
   * Coverage target — selects the tail-buffer factor. 75 → 1.0×, 90 → 1.4×,
   * 95 → 1.8× a single major incident. Planning heuristics, user-selected.
   */
  coveragePercentile: CoveragePercentile;
  /** Already saved toward the fund. Must be >= 0. */
  currentBalance: number;
  /** Monthly contribution capacity toward the fund. Must be >= 0. */
  monthlySavings: number;
  /**
   * Chance of drawing on the fund in a given year, in percent (0–100). Used to
   * compute the expected annual claim cost. e.g. 33 → roughly one draw every
   * three years.
   */
  annualClaimProbabilityPct: number;
  /**
   * High-yield savings APY on the balance, in percent (0–20). Optional;
   * defaults to 4.5 — a representative planning rate, not a fact. User-overridable.
   */
  hysaApyPct?: number;
  /**
   * Whether you already carry pet insurance. Optional; defaults to false. When
   * true, the fund only needs to cover the out-of-pocket share.
   */
  hasInsurance?: boolean;
  /**
   * Fraction of a covered bill insurance reimburses (0–1). Optional; defaults
   * to 0.8 — a common reimbursement share, not a fact. Only applied when
   * hasInsurance is true. User-overridable.
   */
  insuranceCoverageFactor?: number;
  /**
   * An insurance monthly premium to compare the funding rate against (>= 0).
   * Optional; defaults to 0. The verdict is only meaningful when this is > 0.
   */
  comparisonMonthlyPremium?: number;
}

export interface PetEmergencyFundResult {
  /** Target fund: targetMajorBillCost × percentileFactor, reduced if insured. */
  recommendedFund: number;
  /** Tail-buffer factor applied: 75 → 1.0, 90 → 1.4, 95 → 1.8. */
  percentileFactor: number;
  /** How much more is needed: max(0, recommendedFund − currentBalance). */
  gap: number;
  /**
   * Months to fully fund at the current monthly rate (rounded up, integer).
   * 0 when the gap is already 0; −1 sentinel ("never at current rate") when the
   * gap is positive but monthlySavings is 0.
   */
  monthsToTarget: number;
  /** (annualClaimProbabilityPct / 100) × targetMajorBillCost. */
  expectedAnnualClaimCost: number;
  /** recommendedFund × hysaApyPct / 100 — interest if the fund were fully funded. */
  annualHysaInterest: number;
  /** The flat monthly rate that closes the gap in exactly 12 months (gap / 12). */
  monthlyRateToFundIn12Months: number;
  /**
   * True when the 12-month funding rate is <= the comparison premium, i.e.
   * self-insurance is at least as capital-efficient as paying the premium.
   * Only meaningful when comparisonMonthlyPremium > 0.
   */
  selfInsuranceCheaperThanPremium: boolean;
}

/** Representative mid-2025 high-yield savings APY (percent). Planning heuristic, user-overridable. */
export const DEFAULT_HYSA_APY_PCT = 4.5;
/** Common insurance reimbursement share (fraction). Planning heuristic, user-overridable. */
export const DEFAULT_INSURANCE_COVERAGE_FACTOR = 0.8;
/**
 * Tail-buffer factors by coverage percentile. Planning heuristics for a
 * right-skewed annual vet-expense distribution — 90th ≈ 1.4×, 95th ≈ 1.8× a
 * single major incident — NOT a fitted distribution or asserted fact.
 */
export const PERCENTILE_FACTORS: Record<CoveragePercentile, number> = {
  75: 1.0,
  90: 1.4,
  95: 1.8,
};

const MIN_APY_PCT = 0;
const MAX_APY_PCT = 20;

export function computePetEmergencyFund(inputs: PetEmergencyFundInputs): PetEmergencyFundResult {
  const {
    targetMajorBillCost,
    coveragePercentile,
    currentBalance,
    monthlySavings,
    annualClaimProbabilityPct,
    hysaApyPct = DEFAULT_HYSA_APY_PCT,
    hasInsurance = false,
    insuranceCoverageFactor = DEFAULT_INSURANCE_COVERAGE_FACTOR,
    comparisonMonthlyPremium = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(targetMajorBillCost, "targetMajorBillCost");

  if (coveragePercentile !== 75 && coveragePercentile !== 90 && coveragePercentile !== 95) {
    throw new RangeError(
      `coveragePercentile must be 75, 90, or 95; got ${String(coveragePercentile)}`,
    );
  }

  assertNonNegative(currentBalance, "currentBalance");
  assertNonNegative(monthlySavings, "monthlySavings");

  assertFinite(annualClaimProbabilityPct, "annualClaimProbabilityPct");
  if (annualClaimProbabilityPct < 0 || annualClaimProbabilityPct > 100) {
    throw new RangeError(
      `annualClaimProbabilityPct must be between 0 and 100; got ${annualClaimProbabilityPct}`,
    );
  }

  assertFinite(hysaApyPct, "hysaApyPct");
  if (hysaApyPct < MIN_APY_PCT || hysaApyPct > MAX_APY_PCT) {
    throw new RangeError(
      `hysaApyPct must be between ${MIN_APY_PCT} and ${MAX_APY_PCT}; got ${hysaApyPct}`,
    );
  }

  assertFinite(insuranceCoverageFactor, "insuranceCoverageFactor");
  if (insuranceCoverageFactor < 0 || insuranceCoverageFactor > 1) {
    throw new RangeError(
      `insuranceCoverageFactor must be between 0 and 1; got ${insuranceCoverageFactor}`,
    );
  }

  assertNonNegative(comparisonMonthlyPremium, "comparisonMonthlyPremium");

  // --- Fund sizing -------------------------------------------------------
  const percentileFactor = PERCENTILE_FACTORS[coveragePercentile];
  const baseFund = targetMajorBillCost * percentileFactor;
  // If insured, only self-fund the out-of-pocket portion (1 − reimbursement share).
  const recommendedFundRaw = hasInsurance ? baseFund * (1 - insuranceCoverageFactor) : baseFund;
  const recommendedFund = round2(recommendedFundRaw);

  const gapRaw = Math.max(0, recommendedFundRaw - currentBalance);
  const gap = round2(gapRaw);

  // --- Months to target --------------------------------------------------
  let monthsToTarget: number;
  if (gapRaw === 0) {
    monthsToTarget = 0;
  } else if (monthlySavings === 0) {
    monthsToTarget = -1; // sentinel: never reachable at the current rate
  } else {
    monthsToTarget = Math.ceil(gapRaw / monthlySavings);
  }

  // --- Context figures ---------------------------------------------------
  const expectedAnnualClaimCost = round2((annualClaimProbabilityPct / 100) * targetMajorBillCost);
  const annualHysaInterest = round2(recommendedFundRaw * (hysaApyPct / 100));
  const monthlyRateToFundIn12MonthsRaw = gapRaw / 12;
  const monthlyRateToFundIn12Months = round2(monthlyRateToFundIn12MonthsRaw);

  // Self-insurance is at least as capital-efficient when the 12-month funding
  // rate does not exceed the premium you'd otherwise pay.
  const selfInsuranceCheaperThanPremium =
    monthlyRateToFundIn12MonthsRaw <= comparisonMonthlyPremium;

  return {
    recommendedFund,
    percentileFactor,
    gap,
    monthsToTarget,
    expectedAnnualClaimCost,
    annualHysaInterest,
    monthlyRateToFundIn12Months,
    selfInsuranceCheaperThanPremium,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
