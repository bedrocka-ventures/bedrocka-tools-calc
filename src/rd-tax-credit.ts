/**
 * R&D Tax Credit Calculator (IRC §41) — Alternative Simplified Credit method.
 *
 * Scope: this v1 implements the Alternative Simplified Credit (ASC) only,
 * which is the method the overwhelming majority of startups and small
 * businesses use because it does not require the multi-year base-period
 * gross-receipts history that the Regular Credit Method (RCM) demands.
 * RCM is intentionally deferred to v2 — see TODO at the bottom of this file.
 *
 * What the calculator does:
 *
 *   1. Compute the ASC credit:
 *        - If 3 prior years of QREs are available, use the incremental
 *          formula:   credit = 14% × (current QREs − 50% × avg of prior 3)
 *        - If no usable prior 3-year history (all three are 0/undefined),
 *          use the startup formula: credit = 6% × current QREs
 *        - When the current-year QRE is below the 50%-base, the
 *          incremental amount goes negative; the credit floors at 0
 *          rather than producing a negative subsidy.
 *   2. Determine eligibility for the IRC §41(h) "qualified small business"
 *      payroll-tax election. A QSB can apply up to $500,000 of R&D credit
 *      against the employer's share of FICA payroll tax, instead of (or
 *      ahead of) income tax. To qualify the entity must:
 *        - have current-year gross receipts under $5,000,000, AND
 *        - have had gross receipts in 4 or fewer prior tax years.
 *      The cap was doubled from $250K to $500K by the 2022 Inflation
 *      Reduction Act, effective for tax years beginning in 2023.
 *   3. Split the credit between payroll tax (when elected and eligible)
 *      and income tax (the residual).
 *
 * Sources:
 *   - IRC §41 — Credit for Increasing Research Activities:
 *     https://www.law.cornell.edu/uscode/text/26/41
 *   - IRC §41(c)(5) — Election of Alternative Simplified Credit:
 *     https://www.law.cornell.edu/uscode/text/26/41
 *   - IRC §41(h) — Treatment of Credit for Qualified Small Businesses
 *     Electing Alternative Simplified Credit (the payroll-tax election):
 *     https://www.law.cornell.edu/uscode/text/26/41
 *   - IRS Form 6765 (Credit for Increasing Research Activities):
 *     https://www.irs.gov/forms-pubs/about-form-6765
 *   - IRS — Research Credit landing page:
 *     https://www.irs.gov/businesses/research-credit
 *   - Inflation Reduction Act of 2022 (Public Law 117-169) §13902 —
 *     doubled the payroll-tax-credit cap from $250K to $500K beginning
 *     2023 tax years.
 *
 * IMPORTANT: This calculator is a planning tool, not tax advice. The
 * statutory four-part test for what qualifies as a QRE (technological in
 * nature, permitted purpose, elimination of uncertainty, process of
 * experimentation) is a substantiation question outside the math layer.
 * Consult a CPA before claiming the credit on a return.
 */

import { assertFinite, assertNonNegative } from "./types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const RD_TAX_YEAR = 2026;

/** ASC incremental rate when 3 prior years of QREs exist. */
export const ASC_INCREMENTAL_RATE = 0.14;

/** ASC startup rate when no usable 3-year history exists. */
export const ASC_STARTUP_RATE = 0.06;

/** 50% of the average prior-3-year QRE establishes the ASC base amount. */
export const ASC_BASE_PERCENT = 0.5;

/**
 * IRC §41(h) payroll-tax-credit cap, post-IRA-2022. Doubled from $250K
 * (the original 2015 PATH Act figure) to $500K for tax years beginning
 * after Dec 31, 2022.
 */
export const PAYROLL_TAX_CREDIT_CAP_2026 = 500_000;

/** QSB gross-receipts ceiling for the current tax year. */
export const QSB_GROSS_RECEIPTS_LIMIT = 5_000_000;

/**
 * QSB "young company" ceiling — the entity may have had gross receipts
 * in at most 4 prior tax years. (i.e. the entity is in its 5th or earlier
 * year of generating receipts.)
 */
export const QSB_MAX_YEARS_WITH_RECEIPTS = 4;

// ---------------------------------------------------------------------------
// Inputs / outputs
// ---------------------------------------------------------------------------

export interface RdCreditInputs {
  /**
   * Current tax year's Qualified Research Expenses (QREs). The four
   * categories per Treas. Reg. §1.41-2: in-house wages of employees
   * directly performing/supporting/supervising research, supplies used
   * in research, contract research (65% inclusion for most third-party
   * contractors), and rental/lease costs of computers used in research.
   */
  currentYearQres: number;

  /**
   * Optional prior-3-year QREs. When all three are present (and at least
   * one is > 0), the calculator uses the incremental ASC formula.
   * When all are 0 / undefined, it uses the startup 6% formula.
   * Partial coverage (e.g. y-1 known, y-2 and y-3 missing) treats
   * missing years conservatively as 0 — reduces the base, which means
   * a larger incremental amount and a larger credit. The conservative
   * treatment for the taxpayer would be the opposite (assume historical
   * QRE existed); we choose the math-default-zero interpretation
   * because the user is the authoritative source for whether a year
   * had QRE activity at all.
   */
  yearMinus1Qres?: number;
  yearMinus2Qres?: number;
  yearMinus3Qres?: number;

  /** Current-year gross receipts (top-line revenue, not net income). */
  currentYearGrossReceipts: number;

  /**
   * Number of prior tax years the entity had gross receipts > $0. To
   * qualify as a QSB the count must be ≤ 4 (the entity is in its 5th
   * year of receipts or earlier).
   */
  yearsWithGrossReceiptsAboveZero: number;

  /**
   * Whether the taxpayer elects to apply the credit against payroll
   * tax under IRC §41(h). When false, the entire credit (whether or
   * not eligible) goes to income tax. The election is irrevocable for
   * the year in which it is made.
   */
  electPayrollTaxCredit: boolean;
}

export type AscMethod = "startup-6pct" | "incremental-14pct";

export interface RdCreditResult {
  /** Total ASC credit in dollars. Floors at 0 (cannot be negative). */
  ascCreditAmount: number;
  /** Which ASC formula was applied. */
  ascMethod: AscMethod;
  /**
   * The 50%-of-average-prior-3-year base amount, in dollars. Zero when
   * the startup 6% method is used (no incremental base applies).
   */
  baseAmount: number;

  /** True iff the entity meets both QSB tests under IRC §41(h). */
  payrollTaxElectionEligible: boolean;
  /** Human-readable explanation of why eligibility passed or failed. */
  payrollTaxElectionEligibilityReason: string;

  /** Statutory cap on the payroll-tax-applicable credit, post-IRA. */
  payrollTaxCreditCap: number;
  /**
   * The portion of the credit actually applied against employer
   * payroll tax: min(credit, cap). Zero when not eligible OR when
   * the taxpayer did not elect.
   */
  payrollTaxCreditApplied: number;
  /**
   * The residual that goes against income tax. Equals the full credit
   * when there is no payroll-tax election, and credit − cap when the
   * credit exceeds the cap.
   */
  remainingCreditAgainstIncomeTax: number;

  /** 2026. */
  taxYear: number;
  /** $500,000 — exposed so the UI can label the cap consistently. */
  payrollTaxCap: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

/**
 * Build the prior-3-year average. Treats missing years as 0 — see the
 * RdCreditInputs.yearMinus*Qres comment for why. Returns the count of
 * years that had a meaningful (defined and >= 0) value, which we use to
 * decide between the incremental and startup formulas.
 */
function priorThreeYearAverage(
  y1: number | undefined,
  y2: number | undefined,
  y3: number | undefined,
): { average: number; meaningfulYears: number } {
  const values = [y1, y2, y3];
  // For "meaningful" we want years where the user supplied a value > 0.
  // Three undefineds OR three zeros → no usable history → startup method.
  const meaningfulYears = values.filter(
    (v) => v !== undefined && v > 0,
  ).length;
  const sum = values.reduce<number>((acc, v) => acc + (v ?? 0), 0);
  // Average across the full 3-year window. Missing years count as 0,
  // which suppresses the base and is favorable to the taxpayer — the
  // user is the authoritative source for whether a year existed at all.
  const average = sum / 3;
  return { average, meaningfulYears };
}

// ---------------------------------------------------------------------------
// Main calculator
// ---------------------------------------------------------------------------

export function computeRdCredit(inputs: RdCreditInputs): RdCreditResult {
  // --- Validate ----------------------------------------------------------
  assertNonNegative(inputs.currentYearQres, "currentYearQres");
  assertNonNegative(
    inputs.currentYearGrossReceipts,
    "currentYearGrossReceipts",
  );
  assertFinite(
    inputs.yearsWithGrossReceiptsAboveZero,
    "yearsWithGrossReceiptsAboveZero",
  );
  if (inputs.yearsWithGrossReceiptsAboveZero < 0) {
    throw new RangeError(
      `yearsWithGrossReceiptsAboveZero must be >= 0; got ${inputs.yearsWithGrossReceiptsAboveZero}`,
    );
  }
  if (inputs.yearsWithGrossReceiptsAboveZero > 100) {
    throw new RangeError(
      `yearsWithGrossReceiptsAboveZero must be <= 100; got ${inputs.yearsWithGrossReceiptsAboveZero}`,
    );
  }
  if (inputs.yearMinus1Qres !== undefined) {
    assertNonNegative(inputs.yearMinus1Qres, "yearMinus1Qres");
  }
  if (inputs.yearMinus2Qres !== undefined) {
    assertNonNegative(inputs.yearMinus2Qres, "yearMinus2Qres");
  }
  if (inputs.yearMinus3Qres !== undefined) {
    assertNonNegative(inputs.yearMinus3Qres, "yearMinus3Qres");
  }

  // --- ASC credit --------------------------------------------------------
  const { average, meaningfulYears } = priorThreeYearAverage(
    inputs.yearMinus1Qres,
    inputs.yearMinus2Qres,
    inputs.yearMinus3Qres,
  );

  let ascMethod: AscMethod;
  let baseAmount: number;
  let ascCreditAmount: number;

  if (meaningfulYears === 0) {
    // No usable 3-year history — startup formula.
    ascMethod = "startup-6pct";
    baseAmount = 0;
    ascCreditAmount = ASC_STARTUP_RATE * inputs.currentYearQres;
  } else {
    // Incremental ASC: 14% × (current QREs − 50% × avg prior 3).
    ascMethod = "incremental-14pct";
    baseAmount = ASC_BASE_PERCENT * average;
    const incremental = inputs.currentYearQres - baseAmount;
    ascCreditAmount = ASC_INCREMENTAL_RATE * Math.max(incremental, 0);
  }

  // --- Payroll-tax-election eligibility ---------------------------------
  // Two-part test under IRC §41(h):
  //   (i)  current-year gross receipts < $5M
  //   (ii) the entity has had gross receipts in ≤ 4 prior years
  // Both must be satisfied. If either fails the cap is $0 — the credit
  // can still be claimed against income tax (subject to AMT/§38(c) limits
  // not modeled here).
  const tooMuchRevenue =
    inputs.currentYearGrossReceipts >= QSB_GROSS_RECEIPTS_LIMIT;
  const tooOld =
    inputs.yearsWithGrossReceiptsAboveZero > QSB_MAX_YEARS_WITH_RECEIPTS;

  let payrollTaxElectionEligible: boolean;
  let payrollTaxElectionEligibilityReason: string;

  if (tooMuchRevenue && tooOld) {
    payrollTaxElectionEligible = false;
    payrollTaxElectionEligibilityReason = `Not eligible: current-year gross receipts of $${inputs.currentYearGrossReceipts.toLocaleString()} exceed the $5M QSB limit, and the entity has had gross receipts in ${inputs.yearsWithGrossReceiptsAboveZero} prior years (max 4).`;
  } else if (tooMuchRevenue) {
    payrollTaxElectionEligible = false;
    payrollTaxElectionEligibilityReason = `Not eligible: current-year gross receipts of $${inputs.currentYearGrossReceipts.toLocaleString()} exceed the $5M QSB limit under IRC §41(h)(3).`;
  } else if (tooOld) {
    payrollTaxElectionEligible = false;
    payrollTaxElectionEligibilityReason = `Not eligible: the entity has had gross receipts in ${inputs.yearsWithGrossReceiptsAboveZero} prior tax years; QSB status requires no more than 4 prior years of receipts.`;
  } else {
    payrollTaxElectionEligible = true;
    payrollTaxElectionEligibilityReason = `Eligible: current-year gross receipts of $${inputs.currentYearGrossReceipts.toLocaleString()} are under the $5M QSB limit, and the entity has had gross receipts in only ${inputs.yearsWithGrossReceiptsAboveZero} prior tax years.`;
  }

  // --- Apply election --------------------------------------------------
  const payrollTaxCreditCap = payrollTaxElectionEligible
    ? PAYROLL_TAX_CREDIT_CAP_2026
    : 0;

  let payrollTaxCreditApplied: number;
  let remainingCreditAgainstIncomeTax: number;

  if (
    inputs.electPayrollTaxCredit &&
    payrollTaxElectionEligible &&
    ascCreditAmount > 0
  ) {
    payrollTaxCreditApplied = Math.min(ascCreditAmount, payrollTaxCreditCap);
    remainingCreditAgainstIncomeTax =
      ascCreditAmount - payrollTaxCreditApplied;
  } else {
    payrollTaxCreditApplied = 0;
    remainingCreditAgainstIncomeTax = ascCreditAmount;
  }

  return {
    ascCreditAmount: round2(ascCreditAmount),
    ascMethod,
    baseAmount: round2(baseAmount),
    payrollTaxElectionEligible,
    payrollTaxElectionEligibilityReason,
    payrollTaxCreditCap,
    payrollTaxCreditApplied: round2(payrollTaxCreditApplied),
    remainingCreditAgainstIncomeTax: round2(
      remainingCreditAgainstIncomeTax,
    ),
    taxYear: RD_TAX_YEAR,
    payrollTaxCap: PAYROLL_TAX_CREDIT_CAP_2026,
  };
}

// ---------------------------------------------------------------------------
// TODO (v2)
// ---------------------------------------------------------------------------
// - Regular Credit Method (RCM): 20% × (current QREs − base amount), where
//   base = greater of (fixed-base % × avg gross receipts last 4 yrs) or
//   50% of QREs. Requires the fixed-base percentage from the 1984-1988
//   start-up window or the start-up rules in IRC §41(c)(3)(B). Out of v1
//   scope because the data demand is high and most of our audience uses
//   ASC. Add as a parallel method with a side-by-side comparison.
// - AMT / IRC §38(c) ordering of the residual income-tax credit (after the
//   payroll-tax election absorbs $500K). The §38(c) limit on general
//   business credits caps the income-tax usage in any given year; the
//   excess is carried back 1 year / forward 20.
// - State R&D credit overlay (CA, NY, MA, TX have meaningful state credits
//   that stack on top of the federal §41 credit, often at lower rates).
