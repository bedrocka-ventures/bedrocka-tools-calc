/**
 * Scholarship ROI calculator — expected-value-per-hour pipeline comparator.
 *
 * Scholarship hunting has a real opportunity cost. An application that takes
 * many hours to win a small, low-probability award can have a worse expected
 * return than spending the same hours on paid work, an internship, or a single
 * email to a financial-aid office. This is a PURE-MATH estimator: it computes an
 * expected dollar return per hour of effort for each scholarship from inputs you
 * supply, ranks the pipeline by that return, and flags which awards clear your
 * own opportunity-cost hurdle. It is not a prediction of whether you will win
 * any particular scholarship, and it does not look up real award rates.
 *
 * The math, per scholarship, in one line:
 *
 *   expected value per hour
 *     = (totalAward × probability × (1 − aidDisplacement)) / applicationHours
 *
 * Detail:
 *
 *   1. Total award. A renewable award pays out for each year you keep it, so
 *      its total value is the per-year award times the number of years. A
 *      non-renewable award pays out once, so `years` is ignored (treated as 1)
 *      regardless of what is entered:
 *        totalAward = awardAmount × (renewable ? years : 1)
 *
 *   2. Expected value. Multiply the total award by your estimated probability
 *      of winning it (a USER ESTIMATE — award rates are rarely published):
 *        expectedValue = totalAward × awardProbabilityPct / 100
 *
 *   3. Net expected value. Many schools reduce the need-based aid you would
 *      otherwise keep when you bring in an outside scholarship ("scholarship
 *      displacement"). The displacement haircut models the fraction of the
 *      award that does NOT increase your bottom line because it replaces aid you
 *      already had:
 *        netExpectedValue = expectedValue × (1 − aidDisplacementPct / 100)
 *      Displacement depends entirely on your school's policy — ask the aid
 *      office. Default is 0 (no displacement; the full award is net benefit).
 *
 *   4. Return per hour. Divide the net expected value by the hours the
 *      application takes:
 *        expectedValuePerHour = netExpectedValue / applicationHours
 *
 *   5. Decision. An award is worth your time when its expected return per hour
 *      meets or beats your opportunity cost (what your time is worth in paid
 *      work, or the value of activities you would otherwise defer):
 *        beatsOpportunityCost = expectedValuePerHour ≥ hourlyOpportunityCost
 *        recommendation       = beatsOpportunityCost ? "apply" : "skip"
 *
 *   6. Ranking + portfolio. Rows are sorted by expected value per hour,
 *      highest first (stable — ties keep their input order). The portfolio
 *      figures sum net expected value and application hours across every
 *      scholarship, give a blended expected-value-per-hour for the whole
 *      pipeline, and count how many awards cleared the hurdle.
 *
 * On the inputs: every dollar amount and probability is a USER INPUT. There are
 * no baked-in award rates or displacement factors — award rates are rarely
 * published and displacement policy varies school by school. The live page ships
 * dated example presets (a $2,000 award at 20% and a $500 award at 10%, against
 * a $25/hr opportunity cost) as a STARTING POINT, not asserted facts.
 *
 * Sources (used as framing context, not as a per-scholarship quote):
 *   - IRS Publication 970 — Scholarships and Fellowship Grants (Chapter 1),
 *     for how scholarship income is treated:
 *       https://www.irs.gov/publications/p970
 *   - Federal Student Aid — Scholarships (studentaid.gov), for how outside
 *     scholarships interact with a federal aid package:
 *       https://studentaid.gov/understand-aid/types/scholarships
 *   - College Board — Scholarship Search (BigFuture), for the scholarship
 *     landscape and applicant-pool framing:
 *       https://bigfuture.collegeboard.org/scholarship-search
 *
 * Disclaimer: this calculator is educational. Probabilities are your own
 * estimates, and the aid-displacement haircut depends on each school's policy —
 * confirm both with the school's financial-aid office before relying on the
 * ranking. It does not guarantee any award.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface ScholarshipEntry {
  /** Scholarship name. Must be non-empty (after trimming whitespace). */
  name: string;
  /** Per-year award amount in dollars. Must be >= 0. */
  awardAmount: number;
  /** Whether the award renews each year (multiplies the per-year amount by `years`). */
  renewable: boolean;
  /**
   * Number of years the award pays out. Integer in [1, 8]. Only applied when
   * `renewable` is true; a non-renewable award is treated as 1 year regardless.
   */
  years: number;
  /** Estimated probability of winning, in percent (0–100). A user estimate. */
  awardProbabilityPct: number;
  /** Hours the application takes. Must be > 0. */
  applicationHours: number;
  /**
   * Percent of the award that reduces aid you would otherwise keep — the
   * "scholarship displacement" haircut on net benefit (0–100). Optional;
   * defaults to 0 (no displacement). Depends on the school's policy.
   */
  aidDisplacementPct?: number;
}

export interface ScholarshipROIInputs {
  /** The scholarships to compare. Length must be in [1, 10]. */
  scholarships: ScholarshipEntry[];
  /**
   * Your hourly opportunity cost in dollars — what your time is worth in paid
   * work, or the value of activities you would otherwise defer. Must be >= 0.
   */
  hourlyOpportunityCost: number;
}

export interface ScholarshipROIRow {
  /** Scholarship name (as supplied). */
  name: string;
  /** Total award across the payout period: awardAmount × (renewable ? years : 1). */
  totalAward: number;
  /** Expected value before the displacement haircut: totalAward × probability. */
  expectedValue: number;
  /** Expected value after the displacement haircut: expectedValue × (1 − displacement). */
  netExpectedValue: number;
  /** Hours the application takes (echoed from input). */
  applicationHours: number;
  /** Net expected value per hour of effort: netExpectedValue / applicationHours. */
  expectedValuePerHour: number;
  /** True when expectedValuePerHour ≥ the portfolio's hourly opportunity cost. */
  beatsOpportunityCost: boolean;
  /** "apply" when it clears the hurdle, otherwise "skip". */
  recommendation: "apply" | "skip";
}

export interface ScholarshipROIResult {
  /** Per-scholarship rows, sorted DESC by expectedValuePerHour (stable on ties). */
  rows: ScholarshipROIRow[];
  /** Sum of netExpectedValue across all scholarships. */
  totalNetExpectedValue: number;
  /** Sum of applicationHours across all scholarships. */
  totalApplicationHours: number;
  /** Blended pipeline return: totalNetExpectedValue / totalApplicationHours. */
  portfolioEvPerHour: number;
  /** Number of rows recommended "apply". */
  applyCount: number;
}

const MIN_SCHOLARSHIPS = 1;
const MAX_SCHOLARSHIPS = 10;
const MIN_YEARS = 1;
const MAX_YEARS = 8;

export function computeScholarshipROI(inputs: ScholarshipROIInputs): ScholarshipROIResult {
  const { scholarships, hourlyOpportunityCost } = inputs;

  // --- Validation --------------------------------------------------------
  if (!Array.isArray(scholarships)) {
    throw new TypeError(`scholarships must be an array; got ${String(scholarships)}`);
  }
  if (scholarships.length < MIN_SCHOLARSHIPS || scholarships.length > MAX_SCHOLARSHIPS) {
    throw new RangeError(
      `scholarships must contain between ${MIN_SCHOLARSHIPS} and ${MAX_SCHOLARSHIPS} entries; got ${scholarships.length}`,
    );
  }

  assertNonNegative(hourlyOpportunityCost, "hourlyOpportunityCost");

  // --- Per-scholarship rows ----------------------------------------------
  // Build with the original index so we can rank stably (ties preserve input
  // order) without relying on the engine's sort being stable.
  const indexed = scholarships.map((entry, index) => {
    const label = `scholarships[${index}]`;

    if (typeof entry.name !== "string" || entry.name.trim().length === 0) {
      throw new RangeError(`${label}.name must be a non-empty string`);
    }

    assertNonNegative(entry.awardAmount, `${label}.awardAmount`);

    if (typeof entry.renewable !== "boolean") {
      throw new TypeError(`${label}.renewable must be a boolean; got ${String(entry.renewable)}`);
    }

    assertFinite(entry.years, `${label}.years`);
    if (!Number.isInteger(entry.years) || entry.years < MIN_YEARS || entry.years > MAX_YEARS) {
      throw new RangeError(
        `${label}.years must be an integer between ${MIN_YEARS} and ${MAX_YEARS}; got ${entry.years}`,
      );
    }

    assertFinite(entry.awardProbabilityPct, `${label}.awardProbabilityPct`);
    if (entry.awardProbabilityPct < 0 || entry.awardProbabilityPct > 100) {
      throw new RangeError(
        `${label}.awardProbabilityPct must be between 0 and 100; got ${entry.awardProbabilityPct}`,
      );
    }

    assertPositive(entry.applicationHours, `${label}.applicationHours`);

    const aidDisplacementPct = entry.aidDisplacementPct ?? 0;
    assertFinite(aidDisplacementPct, `${label}.aidDisplacementPct`);
    if (aidDisplacementPct < 0 || aidDisplacementPct > 100) {
      throw new RangeError(
        `${label}.aidDisplacementPct must be between 0 and 100; got ${aidDisplacementPct}`,
      );
    }

    // --- The math ---------------------------------------------------------
    const payoutYears = entry.renewable ? entry.years : 1;
    const totalAward = entry.awardAmount * payoutYears;
    const expectedValue = totalAward * (entry.awardProbabilityPct / 100);
    const netExpectedValue = expectedValue * (1 - aidDisplacementPct / 100);
    const expectedValuePerHour = netExpectedValue / entry.applicationHours;
    const beatsOpportunityCost = expectedValuePerHour >= hourlyOpportunityCost;

    const row: ScholarshipROIRow = {
      name: entry.name,
      totalAward: round2(totalAward),
      expectedValue: round2(expectedValue),
      netExpectedValue: round2(netExpectedValue),
      applicationHours: entry.applicationHours,
      expectedValuePerHour: round2(expectedValuePerHour),
      beatsOpportunityCost,
      recommendation: beatsOpportunityCost ? "apply" : "skip",
    };

    // Carry the UNROUNDED per-hour value for a precise sort key, plus the
    // original index for a stable tiebreak.
    return { row, sortKey: expectedValuePerHour, index };
  });

  // --- Ranking (stable DESC by expectedValuePerHour) ---------------------
  indexed.sort((a, b) => {
    if (b.sortKey !== a.sortKey) return b.sortKey - a.sortKey;
    return a.index - b.index; // ties keep input order
  });

  const rows = indexed.map((entry) => entry.row);

  // --- Portfolio totals --------------------------------------------------
  const totalNetExpectedValue = rows.reduce((sum, row) => sum + row.netExpectedValue, 0);
  const totalApplicationHours = rows.reduce((sum, row) => sum + row.applicationHours, 0);
  const portfolioEvPerHour = totalNetExpectedValue / totalApplicationHours;
  const applyCount = rows.reduce((count, row) => count + (row.recommendation === "apply" ? 1 : 0), 0);

  return {
    rows,
    totalNetExpectedValue: round2(totalNetExpectedValue),
    totalApplicationHours: round2(totalApplicationHours),
    portfolioEvPerHour: round2(portfolioEvPerHour),
    applyCount,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
