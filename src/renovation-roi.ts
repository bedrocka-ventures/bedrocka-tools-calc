/**
 * Renovation ROI calculator — value-added vs. cost, with an over-improvement cap.
 *
 * Answers the question most homeowners get wrong: "if I spend $X on this
 * renovation, how much of that comes back as resale value?" The honest answer is
 * usually "less than 100%" — Remodeling Magazine's annual Cost vs. Value (CvV)
 * Report shows the average project recoups roughly 60-70 cents on the dollar,
 * with a handful of curb-appeal exceptions (garage doors, entry doors, stone
 * veneer) that occasionally clear 100%+. This is a PURE-MATH estimator: it
 * computes value, ROI, and net change from the inputs plus a user-entered
 * recoup rate. It is not an appraisal and not a guaranteed sale price.
 *
 * The math, in one line:
 *
 *   value added = projectCost × (recoupRatePct / 100)   (then capped at the
 *                                                         neighborhood ceiling)
 *
 * Detail:
 *
 *   1. True cost folds in a contingency buffer (permits, demo surprises,
 *      structural finds), which is where real budgets blow up:
 *        totalCost = projectCost × (1 + contingencyPct / 100)
 *
 *   2. Raw value added uses the user-entered recoup rate on the BASE project
 *      cost (NOT the contingency-inflated cost — the contingency is your
 *      overrun risk, not value a buyer pays you back for):
 *        rawValueAdded = projectCost × (recoupRatePct / 100)
 *
 *   3. Over-improvement cap. A neighborhood has a ceiling — the most a buyer
 *      will pay for any home on the block, set by the comparable sales around
 *      you. If the renovation would push your home above that ceiling, the
 *      market will not pay for the excess. The added value is capped at the
 *      headroom remaining (ceiling − currentHomeValue), floored at zero:
 *        cappedValueAdded = min(rawValueAdded, max(0, ceiling − currentValue))
 *
 *   4. ROI and net are computed on the CAPPED value (what the market will
 *      actually credit) against the TRUE cost (what you actually spend):
 *        roiPct        = cappedValueAdded / totalCost × 100
 *        netValueChange = cappedValueAdded − totalCost   (can be negative)
 *
 *   5. The over-improvement loss is the value that evaporated against the
 *      ceiling — the gap between what the project "should" add and what the
 *      neighborhood will support:
 *        overImprovementLoss = rawValueAdded − cappedValueAdded
 *
 * On recoupRatePct: this is a USER-ENTERED regional figure, NOT a hardcoded
 * lookup. The Remodeling Magazine Cost vs. Value table changes every year and
 * varies by region (Pacific vs. East South Central, etc.) and by exact project
 * specification, so the calculator deliberately does not bake it in. The user
 * looks up the figure for their project and region in the current CvV report
 * (e.g. garage door ~194%, minor kitchen remodel ~85%) and enters it. The range
 * allows 0..250 because real CvV figures exceed 100% for several curb-appeal
 * projects.
 *
 * Sources (used as dated context for the recoup rate the user enters, not as a
 * per-project quote):
 *   - Remodeling Magazine — Cost vs. Value Report (annual; regional ROI table):
 *       https://www.remodeling.hw.net/cost-vs-value/2024/
 *   - National Association of REALTORS® — Remodeling Impact Report (cost
 *     recovery + Joy Score):
 *       https://www.nar.realtor/reports/remodeling-impact
 *   - NAHB — Remodeling Market Index (RMI):
 *       https://www.nahb.org/research/housing-economics/housing-indexes/remodeling-market-index
 *
 * Disclaimer: this calculator is educational. The recoup rate is an
 * appraiser/agent OPINION of value added, not a guaranteed sale price, and the
 * Joy Score captures non-financial value the dollars miss. For a property-
 * specific number, consult a local appraiser or agent with comparable sales.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface RenovationROIInputs {
  /** Base project cost before contingency. Must be > 0. */
  projectCost: number;
  /**
   * Contingency buffer, in percent (0..50). Optional; defaults to 0. Adds to
   * the true cost (permits, demo surprises, structural finds) but does NOT
   * increase the value a buyer credits you at resale.
   */
  contingencyPct?: number;
  /**
   * Value recouped at resale, as a percent of the base project cost (0..250).
   * USER-ENTERED from the Remodeling Magazine Cost vs. Value report for the
   * specific project and region — NOT a hardcoded figure. Allows >100% because
   * several curb-appeal projects (garage doors, entry doors) exceed cost in the
   * CvV data.
   */
  recoupRatePct: number;
  /** Current home value (the over-improvement check is relative to this). Must be > 0. */
  currentHomeValue: number;
  /**
   * Maximum supportable value for the neighborhood — the ceiling a buyer will
   * pay for any home on the block, set by comparable sales. Caps the value
   * added (over-improvement protection). Must be > 0.
   */
  neighborhoodCeiling: number;
  /**
   * Years until the planned sale (for context). Optional; defaults to 0
   * (selling now). Must be >= 0. Longer holds make sub-100% projects more
   * defensible because you capture use-value while you live there.
   */
  yearsUntilSale?: number;
  /**
   * NAR "Joy Score" (0..10) — homeowner satisfaction, a non-financial measure.
   * Optional; defaults to 0. Pass-through only; it does not affect the dollars.
   */
  joyScore?: number;
}

export interface RenovationROIResult {
  /** projectCost × (1 + contingencyPct / 100). */
  totalCost: number;
  /** projectCost × recoupRatePct / 100. Uncapped, on the base project cost. */
  rawValueAdded: number;
  /** currentHomeValue + rawValueAdded (before the ceiling cap). */
  projectedHomeValueUncapped: number;
  /** min(rawValueAdded, max(0, neighborhoodCeiling − currentHomeValue)). */
  cappedValueAdded: number;
  /** min(projectedHomeValueUncapped, neighborhoodCeiling). */
  projectedHomeValue: number;
  /** cappedValueAdded − totalCost (can be negative). */
  netValueChange: number;
  /** cappedValueAdded / totalCost × 100. */
  roiPct: number;
  /** True when projectedHomeValueUncapped exceeds the neighborhood ceiling. */
  overImprovement: boolean;
  /** rawValueAdded − cappedValueAdded — value lost to the ceiling. */
  overImprovementLoss: number;
  /** Pass-through Joy Score (0 if not provided). */
  joyScore: number;
}

/** Default contingency buffer (percent) when none is supplied. */
export const DEFAULT_RENO_ROI_CONTINGENCY_PCT = 0;

const MAX_CONTINGENCY_PCT = 50;
const MAX_RECOUP_RATE_PCT = 250;
const MAX_JOY_SCORE = 10;

export function computeRenovationROI(inputs: RenovationROIInputs): RenovationROIResult {
  const {
    projectCost,
    contingencyPct = DEFAULT_RENO_ROI_CONTINGENCY_PCT,
    recoupRatePct,
    currentHomeValue,
    neighborhoodCeiling,
    yearsUntilSale = 0,
    joyScore = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(projectCost, "projectCost");
  assertPositive(currentHomeValue, "currentHomeValue");
  assertPositive(neighborhoodCeiling, "neighborhoodCeiling");

  assertFinite(contingencyPct, "contingencyPct");
  if (contingencyPct < 0 || contingencyPct > MAX_CONTINGENCY_PCT) {
    throw new RangeError(
      `contingencyPct must be between 0 and ${MAX_CONTINGENCY_PCT}; got ${contingencyPct}`,
    );
  }

  // recoupRatePct allows up to 250 so >100% curb-appeal projects (e.g. garage
  // doors ~194% per the Cost vs. Value report) are representable. It is a
  // user-entered regional figure, never a hardcoded lookup.
  assertFinite(recoupRatePct, "recoupRatePct");
  if (recoupRatePct < 0 || recoupRatePct > MAX_RECOUP_RATE_PCT) {
    throw new RangeError(
      `recoupRatePct must be between 0 and ${MAX_RECOUP_RATE_PCT}; got ${recoupRatePct}`,
    );
  }

  assertNonNegative(yearsUntilSale, "yearsUntilSale");

  assertFinite(joyScore, "joyScore");
  if (joyScore < 0 || joyScore > MAX_JOY_SCORE) {
    throw new RangeError(`joyScore must be between 0 and ${MAX_JOY_SCORE}; got ${joyScore}`);
  }

  // --- Cost --------------------------------------------------------------
  // Contingency inflates what you SPEND, not what a buyer credits you.
  const totalCost = projectCost * (1 + contingencyPct / 100);

  // --- Value added (raw, on the base cost) -------------------------------
  const rawValueAdded = projectCost * (recoupRatePct / 100);
  const projectedHomeValueUncapped = currentHomeValue + rawValueAdded;

  // --- Over-improvement cap ----------------------------------------------
  // The neighborhood ceiling limits how much value the market will credit. The
  // headroom is whatever is left between the current value and the ceiling,
  // floored at zero (a home already at/above the ceiling adds nothing).
  const headroom = Math.max(0, neighborhoodCeiling - currentHomeValue);
  const cappedValueAdded = Math.min(rawValueAdded, headroom);
  const projectedHomeValue = Math.min(projectedHomeValueUncapped, neighborhoodCeiling);
  const overImprovement = projectedHomeValueUncapped > neighborhoodCeiling;
  const overImprovementLoss = rawValueAdded - cappedValueAdded;

  // --- ROI + net ---------------------------------------------------------
  const netValueChange = cappedValueAdded - totalCost;
  const roiPct = (cappedValueAdded / totalCost) * 100;

  return {
    totalCost: round2(totalCost),
    rawValueAdded: round2(rawValueAdded),
    projectedHomeValueUncapped: round2(projectedHomeValueUncapped),
    cappedValueAdded: round2(cappedValueAdded),
    projectedHomeValue: round2(projectedHomeValue),
    netValueChange: round2(netValueChange),
    roiPct: round2(roiPct),
    overImprovement,
    overImprovementLoss: round2(overImprovementLoss),
    joyScore,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents / two decimals. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
