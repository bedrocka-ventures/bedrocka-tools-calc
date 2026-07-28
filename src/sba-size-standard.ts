/**
 * SBA size-standard eligibility checker — deterministic pass/fail against a
 * single, user-supplied size standard.
 *
 * SBA "size standards" (13 CFR Part 121) define the ceiling below which a
 * business counts as "small" for federal procurement, grant, and loan
 * programs. The ceiling is set per NAICS code and expressed as EITHER a
 * maximum average annual receipts figure (most service, retail, and
 * construction industries) OR a maximum employee count (most manufacturing
 * and mining industries) — never both for the same NAICS.
 *
 * This is a PURE-MATH checker. It does NOT contain the NAICS-by-NAICS size
 * standards table — that table runs to hundreds of rows, is revised
 * periodically (most recently on the SBA's five-year review cycle), and is the
 * one number the user must look up themselves from the SBA Table of Size
 * Standards for their specific 6-digit NAICS code. The checker takes that
 * looked-up threshold as an INPUT and answers a single deterministic
 * question: is the relevant metric at or below the threshold?
 *
 * The math, in one line:
 *
 *   qualifies as small  ⇔  metricValue ≤ sizeStandardThreshold
 *
 * Detail:
 *
 *   1. Pick the metric the NAICS uses:
 *        metricValue = standardType === "receipts"
 *                        ? avgAnnualReceipts      // 3-yr average, all affiliates
 *                        : employeeCount          // 12-mo average, all affiliates
 *
 *   2. Compare it to the threshold (inclusive — exactly at the line still
 *      qualifies):
 *        qualifiesAsSmall = metricValue ≤ sizeStandardThreshold
 *
 *   3. Report the slack:
 *        headroom       = sizeStandardThreshold − metricValue   (negative if over)
 *        pctOfThreshold = metricValue / sizeStandardThreshold × 100
 *
 * On the inputs — what the user is responsible for getting right:
 *   - sizeStandardThreshold is read off the SBA Table of Size Standards for the
 *     business's primary 6-digit NAICS code (13 CFR Part 121). It is
 *     year-stamped; SBA revises the table, so use the version current as of the
 *     opportunity you are pursuing.
 *   - avgAnnualReceipts is the AVERAGE of the three most recently completed
 *     fiscal years' receipts per 13 CFR § 121.104 (total income plus cost of
 *     goods sold — essentially gross revenue), INCLUDING the receipts of all
 *     affiliates per 13 CFR § 121.103. For firms in business under three years,
 *     average over the years in existence. Never use projected or current-year
 *     receipts.
 *   - employeeCount is the AVERAGE number of employees (full-time, part-time,
 *     temporary) over the preceding 12 months, INCLUDING all affiliates' employees.
 *
 * Affiliation (13 CFR § 121.103) is what trips up most applicants: SBA combines
 * the receipts and/or employees of every affiliate before measuring size, so
 * the metric you enter must already be the COMBINED figure across the controlled
 * group — not the applicant entity alone.
 *
 * Program note: this checker covers the PRIMARY size standard (the per-NAICS
 * ceiling). Some programs differ — notably SBIR/STTR uses a 500-employee
 * standard universally regardless of NAICS, and SBA's 7(a)/504 loan programs
 * offer an alternative net-worth/net-income standard. Pick the standardType and
 * threshold that match the program you are checking.
 *
 * Sources (used as dated regulatory context, not as legal advice):
 *   - 13 CFR Part 121 — Small Business Size Standards (full regulation):
 *       https://www.ecfr.gov/current/title-13/chapter-I/part-121
 *   - SBA — Qualify as a small business (size standards tool):
 *       https://www.sba.gov/federal-contracting/contracting-guide/qualify-as-small-business
 *   - SBA — Table of Size Standards (NAICS-by-NAICS):
 *       https://www.sba.gov/document/support-table-size-standards
 *
 * Disclaimer: this is an ESTIMATE for planning purposes, not a formal size
 * determination and NOT legal advice. Look up your NAICS size standard at the
 * SBA. Self-certification of small-business status at SAM.gov is your legal
 * responsibility; misrepresentation carries False Claims Act exposure
 * (31 USC § 3729). When the result is close to the line, or affiliation is
 * complex, consult counsel or request a formal SBA size determination.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** Which metric a NAICS size standard is expressed in. */
export type SizeStandardType = "receipts" | "employees";

export interface SbaSizeStandardInputs {
  /** Does this NAICS use a receipts ceiling or an employee-count ceiling? */
  standardType: SizeStandardType;
  /**
   * The SBA size standard for this NAICS — a dollar receipts ceiling OR an
   * employee-count ceiling, read off the SBA Table of Size Standards
   * (13 CFR Part 121) for your primary 6-digit NAICS code. Must be > 0.
   */
  sizeStandardThreshold: number;
  /**
   * Average annual receipts: 3-year average per 13 CFR § 121.104, INCLUDING
   * all affiliates. Used when standardType === "receipts". Must be >= 0.
   */
  avgAnnualReceipts: number;
  /**
   * Employee count: 12-month average, INCLUDING all affiliates. Used when
   * standardType === "employees". Must be >= 0.
   */
  employeeCount: number;
}

export interface SbaSizeStandardResult {
  /** Echoes which metric the standard uses. */
  standardType: SizeStandardType;
  /** The relevant metric value (receipts dollars OR employee count). */
  metricValue: number;
  /** The size-standard threshold the metric was compared against. */
  threshold: number;
  /** True when metricValue <= threshold (inclusive — exactly at the line qualifies). */
  qualifiesAsSmall: boolean;
  /** threshold − metricValue. Negative when the business is over the standard. */
  headroom: number;
  /** metricValue / threshold × 100 — how much of the ceiling is used (2 dp). */
  pctOfThreshold: number;
}

export function checkSbaSizeStandard(inputs: SbaSizeStandardInputs): SbaSizeStandardResult {
  const { standardType, sizeStandardThreshold, avgAnnualReceipts, employeeCount } = inputs;

  // --- Validation --------------------------------------------------------
  if (standardType !== "receipts" && standardType !== "employees") {
    throw new RangeError(
      `standardType must be "receipts" or "employees"; got ${String(standardType)}`,
    );
  }

  // Threshold must be a positive number regardless of which metric is used —
  // a zero or negative ceiling is meaningless and would make pctOfThreshold
  // divide by zero.
  assertPositive(sizeStandardThreshold, "sizeStandardThreshold");

  // Both metrics are validated even though only one is used, so a malformed
  // unused field can't silently slip through (and the contract stays honest).
  assertNonNegative(avgAnnualReceipts, "avgAnnualReceipts");
  assertNonNegative(employeeCount, "employeeCount");
  assertFinite(sizeStandardThreshold, "sizeStandardThreshold");

  // --- Comparison --------------------------------------------------------
  const metricValue = standardType === "receipts" ? avgAnnualReceipts : employeeCount;
  const qualifiesAsSmall = metricValue <= sizeStandardThreshold;
  const headroom = sizeStandardThreshold - metricValue;
  const pctOfThreshold = (metricValue / sizeStandardThreshold) * 100;

  return {
    standardType,
    metricValue: round2(metricValue),
    threshold: round2(sizeStandardThreshold),
    qualifiesAsSmall,
    headroom: round2(headroom),
    pctOfThreshold: round2(pctOfThreshold),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to 2 dp (cents for money; harmless for whole employee counts). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
