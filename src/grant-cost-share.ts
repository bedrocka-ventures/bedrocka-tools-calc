/**
 * Federal grant cost-share (matching) calculator — pure engine.
 *
 * Many federal grants do not cover 100% of a project. The Notice of Funding
 * Opportunity (NOFO) sets a FEDERAL SHARE — the percentage of the total project
 * cost the award covers — and the recipient must supply the remaining
 * non-federal share, called the "match" or "cost-share." Get that math wrong and
 * you risk audit findings or proportional clawback of federal funds.
 *
 * This is a PURE-MATH estimator. It computes the federal dollar amount, the
 * required non-federal match, how much match you have committed (cash plus
 * in-kind), and whether you are short — all from inputs you control. It is NOT a
 * compliance determination and NOT legal advice.
 *
 * The math, in one line:
 *
 *   federal amount = total project cost × federal share %
 *   required match = total project cost − federal amount
 *
 * Detail:
 *
 *   1. The federal award covers a percentage of the whole project:
 *        federalAmount = totalProjectCost × (federalSharePct / 100)
 *
 *   2. The required match is everything the federal award does NOT cover — the
 *      non-federal share:
 *        requiredMatch = totalProjectCost − federalAmount
 *      Equivalently, the effective match rate is just the complement of the
 *      federal share:
 *        effectiveMatchPct = 100 − federalSharePct
 *
 *   3. The match you have lined up is the sum of committed cash and the valued
 *      in-kind contributions (donated time, equipment, space):
 *        matchProvided = cashMatchAvailable + inKindMatchAvailable
 *
 *   4. The gap is what is still missing (positive = shortfall):
 *        matchGap = requiredMatch − matchProvided
 *        matchMet = matchProvided >= requiredMatch
 *
 *   5. The match ratio expresses federal dollars per non-federal dollar, reduced
 *      to ":1" form for the common way NOFOs state it (a $75k:$25k split is "3:1"
 *      federal:non-federal). With no required match the ratio is "n/a".
 *
 * On in-kind valuation: in-kind match must be allowable and verifiable per the
 * program rules and 2 CFR Part 200 (Uniform Guidance) § 200.306 — donated
 * services at fair-market rates, donated equipment/space at fair value, with
 * contemporaneous documentation. This engine takes whatever in-kind dollar
 * figure YOU supply at face value; it does not judge allowability.
 *
 * The indirect cost rate is accepted for context only (a negotiated indirect
 * rate applies to direct costs and is handled separately in a budget); it does
 * not enter the cost-share arithmetic here and is surfaced as informational.
 *
 * Sources (used as dated context, not as a compliance determination):
 *   - 2 CFR Part 200 — Uniform Administrative Requirements (Uniform Guidance):
 *       https://www.ecfr.gov/current/title-2/subtitle-A/chapter-II/part-200
 *   - 2 CFR § 200.306 — Cost Sharing or Matching:
 *       https://www.ecfr.gov/current/title-2/subtitle-A/chapter-II/part-200/subpart-D/section-200.306
 *   - Grants.gov — Federal Grant Opportunities:
 *       https://www.grants.gov/
 *
 * Disclaimer: this calculator is an estimate. Match requirements and allowable
 * in-kind valuation are PROGRAM-SPECIFIC — always verify the exact requirement,
 * how it is expressed (percent of federal award vs. percent of total project),
 * and what counts as match against your grant program's NOFO and 2 CFR Part 200.
 * Not legal advice.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface GrantCostShareInputs {
  /** Total project cost (federal + non-federal). Must be > 0. */
  totalProjectCost: number;
  /**
   * Federal share — the percentage of the total project cost the grant covers
   * (e.g. 75 for a 75% federal award). Must be in [0, 100].
   */
  federalSharePct: number;
  /**
   * Committed cash match you can supply from non-federal sources. Optional;
   * defaults to 0. Must be >= 0.
   */
  cashMatchAvailable?: number;
  /**
   * Valued in-kind match (donated time, equipment, space) you can supply.
   * Optional; defaults to 0. Must be >= 0. Allowability + valuation are
   * program-specific (see 2 CFR § 200.306) — this is the dollar figure you
   * assert, not a compliance check.
   */
  inKindMatchAvailable?: number;
  /**
   * Negotiated indirect cost rate applied to direct costs, in percent.
   * Optional; defaults to 0. Must be in [0, 100]. CONTEXT ONLY — it does not
   * enter the cost-share arithmetic; it is carried through for reference.
   */
  indirectCostRatePct?: number;
}

export interface GrantCostShareResult {
  /** Federal dollars: totalProjectCost × federalSharePct / 100. */
  federalAmount: number;
  /** Required non-federal match: totalProjectCost − federalAmount. */
  requiredMatch: number;
  /** Match you have committed: cashMatchAvailable + inKindMatchAvailable. */
  matchProvided: number;
  /** Shortfall: requiredMatch − matchProvided (positive = you are short). */
  matchGap: number;
  /** True when matchProvided >= requiredMatch. */
  matchMet: boolean;
  /**
   * Federal-to-non-federal ratio reduced to ":1" form (e.g. "3:1"), rounded to
   * 1 decimal. "n/a" when there is no required match.
   */
  matchRatioText: string;
  /** Effective match rate as a percent of total project (= 100 − federalSharePct). */
  effectiveMatchPct: number;
  /** Echo of the indirect cost rate input (context only; not used in the math). */
  indirectCostRatePct: number;
}

const MIN_PCT = 0;
const MAX_PCT = 100;

export function computeGrantCostShare(inputs: GrantCostShareInputs): GrantCostShareResult {
  const {
    totalProjectCost,
    federalSharePct,
    cashMatchAvailable = 0,
    inKindMatchAvailable = 0,
    indirectCostRatePct = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(totalProjectCost, "totalProjectCost");

  assertFinite(federalSharePct, "federalSharePct");
  if (federalSharePct < MIN_PCT || federalSharePct > MAX_PCT) {
    throw new RangeError(
      `federalSharePct must be between ${MIN_PCT} and ${MAX_PCT}; got ${federalSharePct}`,
    );
  }

  assertNonNegative(cashMatchAvailable, "cashMatchAvailable");
  assertNonNegative(inKindMatchAvailable, "inKindMatchAvailable");

  assertFinite(indirectCostRatePct, "indirectCostRatePct");
  if (indirectCostRatePct < MIN_PCT || indirectCostRatePct > MAX_PCT) {
    throw new RangeError(
      `indirectCostRatePct must be between ${MIN_PCT} and ${MAX_PCT}; got ${indirectCostRatePct}`,
    );
  }

  // --- Core math ---------------------------------------------------------
  const federalAmount = totalProjectCost * (federalSharePct / 100);
  const requiredMatch = totalProjectCost - federalAmount;
  const matchProvided = cashMatchAvailable + inKindMatchAvailable;
  const matchGap = requiredMatch - matchProvided;
  // Use the rounded required match to decide "met" so a sub-cent residual from
  // floating-point arithmetic never flips a truly-met match to short.
  const matchMet = round2(matchProvided) >= round2(requiredMatch);

  // Federal : non-federal, reduced to ":1" form. Guard the zero-match case so
  // we report "n/a" rather than dividing by zero.
  const matchRatioText =
    round2(requiredMatch) <= 0 ? "n/a" : `${round1(federalAmount / requiredMatch)}:1`;

  const effectiveMatchPct = 100 - federalSharePct;

  return {
    federalAmount: round2(federalAmount),
    requiredMatch: round2(requiredMatch),
    matchProvided: round2(matchProvided),
    matchGap: round2(matchGap),
    matchMet,
    matchRatioText,
    effectiveMatchPct: round2(effectiveMatchPct),
    indirectCostRatePct: round2(indirectCostRatePct),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Round to 1 dp (used for the match ratio). */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
