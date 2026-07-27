/**
 * Resale Value Uplift Estimator — cumulative value added across renovation
 * projects, capped at the neighborhood ceiling.
 *
 * Answers the multi-project version of the question every renovating homeowner
 * asks: "if I do these N projects, what will my home be worth, and how much of
 * what I spend actually comes back as resale value?" Each project adds value at
 * its own recoup rate (the Remodeling Magazine Cost vs. Value figure the user
 * looks up for their project and region), the additions are summed, and the
 * cumulative total is capped at the neighborhood ceiling — because the market
 * will not pay more for any home on the block than the comparable sales support,
 * no matter how many projects you stack. This is a PURE-MATH estimator: it
 * computes value, net change, and a blended recoup rate from the inputs plus
 * user-entered recoup rates. It is not an appraisal and not a guaranteed sale
 * price.
 *
 * The math, in one line, per project:
 *
 *   value added = cost × (recoupRatePct / 100)
 *
 * Detail:
 *
 *   1. Per project, raw value added is the project cost times its recoup rate:
 *        valueAdded = cost × recoupRatePct / 100
 *      The recoup rate is a USER-ENTERED regional Cost vs. Value figure, never a
 *      hardcoded lookup (see note below). The range allows 0..250 because several
 *      curb-appeal projects (garage doors ~194%, entry doors) exceed cost in the
 *      CvV data.
 *
 *   2. Aggregate across all projects:
 *        totalCost          = Σ cost
 *        totalRawValueAdded = Σ valueAdded            (uncapped)
 *
 *   3. Over-improvement cap, applied at the CUMULATIVE level (not per project).
 *      A neighborhood has a ceiling — the most a buyer will pay for any home on
 *      the block, set by the comparable sales around you. The headroom is
 *      whatever is left between the current value and that ceiling, floored at
 *      zero. The stacked value added cannot exceed that headroom:
 *        cappedTotalValueAdded = min(totalRawValueAdded,
 *                                    max(0, neighborhoodCeiling − currentHomeValue))
 *        projectedHomeValue    = min(currentHomeValue + totalRawValueAdded,
 *                                    neighborhoodCeiling)
 *
 *   4. Net and blended recoup are computed against the market-creditable value
 *      and the cost you actually spend:
 *        netValueChange   = cappedTotalValueAdded − totalCost   (can be negative)
 *        blendedRecoupPct = totalRawValueAdded / totalCost × 100 (0 if no cost)
 *      Note: blendedRecoupPct is computed on the RAW (uncapped) value so it
 *      reflects the projects' intrinsic recoup mix, independent of how much
 *      headroom the neighborhood happens to have.
 *
 *   5. The over-improvement loss is the value that evaporated against the
 *      ceiling — the gap between what the stacked projects "should" add and what
 *      the neighborhood will support:
 *        overImprovementLoss = totalRawValueAdded − cappedTotalValueAdded
 *
 * On recoupRatePct: this is a USER-ENTERED regional figure, NOT a hardcoded
 * lookup. The Remodeling Magazine Cost vs. Value table changes every year and
 * varies by region (Pacific vs. East South Central, etc.) and by exact project
 * specification, so the calculator deliberately does not bake it in. The user
 * looks up the figure for each project and region in the current CvV report
 * (e.g. garage door ~194%, minor kitchen remodel ~85%) and enters it. There is
 * deliberately NO default geographic factor exported.
 *
 * Sources (used as dated context for the recoup rates the user enters, not as a
 * per-project quote):
 *   - Remodeling Magazine — Cost vs. Value Report (annual; regional ROI table):
 *       https://www.remodeling.hw.net/cost-vs-value/2024/
 *   - National Association of REALTORS® — Remodeling Impact Report (cost
 *     recovery + Joy Score):
 *       https://www.nar.realtor/reports/remodeling-impact
 *   - Uniform Standards of Professional Appraisal Practice (USPAP) — Sales
 *     Comparison Approach behind appraiser value-added adjustments:
 *       https://www.appraisalfoundation.org/imis/TAF/Standards/Appraisal_Standards/USPAP.aspx
 *
 * Disclaimer: this calculator is educational. The recoup rate is an
 * appraiser/agent OPINION of value added, not a guaranteed sale price. Stacking
 * multiple projects produces diminishing returns near the ceiling — the market
 * stops crediting value once the home reaches the top of the neighborhood. For a
 * property-specific number, consult a local appraiser or agent with comparable
 * sales.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface UpliftProject {
  /** Project name (non-empty). */
  name: string;
  /** Project cost. Must be >= 0. */
  cost: number;
  /**
   * Value recouped at resale, as a percent of this project's cost (0..250).
   * USER-ENTERED from the Remodeling Magazine Cost vs. Value report for the
   * specific project and region — NOT a hardcoded figure. Allows >100% because
   * several curb-appeal projects (garage doors, entry doors) exceed cost in the
   * CvV data.
   */
  recoupRatePct: number;
}

export interface ResaleUpliftInputs {
  /** Current home value (the over-improvement check is relative to this). Must be > 0. */
  currentHomeValue: number;
  /**
   * Maximum supportable value for the neighborhood — the ceiling a buyer will
   * pay for any home on the block, set by comparable sales. Caps the cumulative
   * value added (over-improvement protection). Must be > 0.
   */
  neighborhoodCeiling: number;
  /** One to six renovation projects, evaluated in input order. */
  projects: UpliftProject[];
}

export interface UpliftProjectRow {
  /** Project name, echoed from input. */
  name: string;
  /** Project cost, echoed from input. */
  cost: number;
  /** Recoup rate (percent), echoed from input. */
  recoupRatePct: number;
  /** cost × recoupRatePct / 100 — this project's raw (uncapped) value added. */
  valueAdded: number;
}

export interface ResaleUpliftResult {
  /** Per-project rows, in input order. */
  rows: UpliftProjectRow[];
  /** Sum of project costs. */
  totalCost: number;
  /** Sum of per-project valueAdded — uncapped. */
  totalRawValueAdded: number;
  /** currentHomeValue + totalRawValueAdded (before the ceiling cap). */
  projectedValueUncapped: number;
  /** min(totalRawValueAdded, max(0, neighborhoodCeiling − currentHomeValue)). */
  cappedTotalValueAdded: number;
  /** min(projectedValueUncapped, neighborhoodCeiling). */
  projectedHomeValue: number;
  /** cappedTotalValueAdded − totalCost (can be negative). */
  netValueChange: number;
  /** True when projectedValueUncapped exceeds the neighborhood ceiling. */
  overImprovement: boolean;
  /** totalRawValueAdded − cappedTotalValueAdded — value lost to the ceiling. */
  overImprovementLoss: number;
  /** totalRawValueAdded / totalCost × 100, on the raw value (0 if totalCost is 0). */
  blendedRecoupPct: number;
}

const MIN_PROJECTS = 1;
const MAX_PROJECTS = 6;
const MAX_RECOUP_RATE_PCT = 250;

export function computeResaleUplift(inputs: ResaleUpliftInputs): ResaleUpliftResult {
  const { currentHomeValue, neighborhoodCeiling, projects } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(currentHomeValue, "currentHomeValue");
  assertPositive(neighborhoodCeiling, "neighborhoodCeiling");

  if (!Array.isArray(projects) || projects.length < MIN_PROJECTS || projects.length > MAX_PROJECTS) {
    throw new RangeError(
      `projects must contain between ${MIN_PROJECTS} and ${MAX_PROJECTS} entries; got ${
        Array.isArray(projects) ? projects.length : String(projects)
      }`,
    );
  }

  projects.forEach((project, i) => {
    if (typeof project.name !== "string" || project.name.trim().length === 0) {
      throw new RangeError(`projects[${i}].name must be a non-empty string`);
    }

    assertNonNegative(project.cost, `projects[${i}].cost`);

    // recoupRatePct allows up to 250 so >100% curb-appeal projects (e.g. garage
    // doors ~194% per the Cost vs. Value report) are representable. It is a
    // user-entered regional figure, never a hardcoded lookup.
    assertFinite(project.recoupRatePct, `projects[${i}].recoupRatePct`);
    if (project.recoupRatePct < 0 || project.recoupRatePct > MAX_RECOUP_RATE_PCT) {
      throw new RangeError(
        `projects[${i}].recoupRatePct must be between 0 and ${MAX_RECOUP_RATE_PCT}; got ${project.recoupRatePct}`,
      );
    }
  });

  // --- Per-project value added -------------------------------------------
  const rows: UpliftProjectRow[] = projects.map((project) => ({
    name: project.name,
    cost: round2(project.cost),
    recoupRatePct: round2(project.recoupRatePct),
    valueAdded: round2(project.cost * (project.recoupRatePct / 100)),
  }));

  // Aggregate from the UNROUNDED source figures to avoid compounding rounding.
  const totalCost = projects.reduce((sum, p) => sum + p.cost, 0);
  const totalRawValueAdded = projects.reduce(
    (sum, p) => sum + p.cost * (p.recoupRatePct / 100),
    0,
  );
  const projectedValueUncapped = currentHomeValue + totalRawValueAdded;

  // --- Over-improvement cap (cumulative) ---------------------------------
  // The neighborhood ceiling limits how much value the market will credit. The
  // headroom is whatever is left between the current value and the ceiling,
  // floored at zero (a home already at/above the ceiling adds nothing).
  const headroom = Math.max(0, neighborhoodCeiling - currentHomeValue);
  const cappedTotalValueAdded = Math.min(totalRawValueAdded, headroom);
  const projectedHomeValue = Math.min(projectedValueUncapped, neighborhoodCeiling);
  const overImprovement = projectedValueUncapped > neighborhoodCeiling;
  const overImprovementLoss = totalRawValueAdded - cappedTotalValueAdded;

  // --- Net + blended recoup ----------------------------------------------
  const netValueChange = cappedTotalValueAdded - totalCost;
  const blendedRecoupPct = totalCost > 0 ? (totalRawValueAdded / totalCost) * 100 : 0;

  return {
    rows,
    totalCost: round2(totalCost),
    totalRawValueAdded: round2(totalRawValueAdded),
    projectedValueUncapped: round2(projectedValueUncapped),
    cappedTotalValueAdded: round2(cappedTotalValueAdded),
    projectedHomeValue: round2(projectedHomeValue),
    netValueChange: round2(netValueChange),
    overImprovement,
    overImprovementLoss: round2(overImprovementLoss),
    blendedRecoupPct: round2(blendedRecoupPct),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents / two decimals. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
