/**
 * 529 plan growth & withdrawal calculator — accumulation + drawdown projection.
 *
 * Models a tax-advantaged 529 education-savings account across two phases:
 *
 *   1. ACCUMULATION — from today until enrollment. A starting balance plus a
 *      fixed monthly contribution compound at an expected annual return. The
 *      output is the projected balance the day the beneficiary enrolls.
 *
 *   2. WITHDRAWAL — across the enrollment years. Each year the balance grows
 *      one more year at the same return, qualified expenses are paid out of the
 *      account, and any remaining balance carries forward. Expenses inflate at
 *      a college-cost-inflation rate each year.
 *
 * This is a PURE-MATH estimator. It computes a projection from the inputs plus
 * the user-controllable rates. EVERY money figure and rate is a USER INPUT.
 * The defaults are clearly-labeled typical figures, NOT asserted facts and NOT
 * guarantees: investment returns and college-cost inflation are assumptions the
 * user supplies, and actual market returns vary year to year and can be
 * negative.
 *
 * --- Accumulation math (documented choice) -----------------------------------
 *
 * We use ANNUAL stepping with INTRA-YEAR MONTHLY COMPOUNDING of contributions.
 * Within each accumulation year the recurrence is:
 *
 *   monthlyRate = annualReturnPct / 100 / 12
 *   For each of the 12 months:
 *     balance = balance × (1 + monthlyRate) + monthlyContribution
 *
 * So the prior balance and every contribution earn the monthly rate for the
 * remainder of the year (contributions are treated as deposited at month-end —
 * an "ordinary annuity" within the year). The annual end balance is recorded as
 * one schedule row per year; the row's `growth` is end − start − contributions.
 * When annualReturnPct is 0 this degenerates to simple addition of 12×
 * monthlyContribution per year, which keeps the zero-return case exactly
 * hand-checkable.
 *
 * balanceAtEnrollment is the balance after `yearsUntilEnrollment` such years
 * (or the current balance when yearsUntilEnrollment === 0).
 *
 * --- Withdrawal math --------------------------------------------------------
 *
 * For each enrollment year (yearIndex 0-based):
 *
 *   growth     = startBalance × (annualReturnPct / 100)   (one year of growth)
 *   grown      = startBalance + growth
 *   expenses   = annualQualifiedExpenses × (1 + expenseGrowthPct/100) ^ yearIndex
 *   withdrawal = min(grown, expenses)
 *   shortfall  = max(0, expenses − grown)
 *   endBalance = grown − withdrawal           (>= 0)
 *
 * leftoverBalance is the balance after the final withdrawal year.
 *
 * --- Tax framing (estimates, not advice) ------------------------------------
 *
 * Inside a 529, earnings grow tax-deferred and qualified withdrawals are
 * federally tax-free per IRC § 529 — but ONLY for qualified education expenses.
 * We estimate two benefits, both clearly labeled as estimates:
 *
 *   totalGrowth            = balanceAtEnrollment − totalContributions
 *                            (tax-free earnings accrued during accumulation)
 *   estTaxSavingsVsTaxable = totalGrowth × capGainsRatePct / 100
 *                            (the capital-gains tax that WOULD have been owed had
 *                             the same earnings accrued in a taxable account —
 *                             a rough comparison, not a precise tax computation)
 *   totalStateDeductionValue = stateDeductionAnnualBenefit × yearsUntilEnrollment
 *                            (the $ value of a state income-tax deduction the
 *                             user reports receiving per contribution year)
 *
 * --- Roth rollover (SECURE Act 2.0) -----------------------------------------
 *
 * SECURE Act 2.0 allows rolling unused 529 funds into the beneficiary's Roth
 * IRA, capped at $35,000 over the beneficiary's lifetime, and only if the
 * account is at least 15 years old and the beneficiary has earned income.
 *
 *   rothRolloverEligibleAmount = min(leftoverBalance, 35000)
 *
 * This reports the dollar amount the lifetime cap would allow against the
 * leftover; it does not model the 15-year-account or earned-income conditions
 * (those are surfaced as assumptions in the UI).
 *
 * Sources (used as dated context, not as personalized tax advice):
 *   - Cornell Legal Information Institute — IRC § 529 (Qualified Tuition Programs):
 *       https://www.law.cornell.edu/uscode/text/26/529
 *   - IRS Publication 970 — Tax Benefits for Education:
 *       https://www.irs.gov/publications/p970
 *   - SECURE Act 2.0 (Pub. L. 117-328) — 529-to-Roth IRA rollover:
 *       https://www.congress.gov/bill/117th-congress/house-bill/2617/text
 *
 * Disclaimer: this calculator is educational and not tax, legal, or investment
 * advice. Tax-free treatment requires that withdrawals be used for qualified
 * education expenses as defined in IRC § 529(e)(3) / IRS Pub 970. Consult a tax
 * professional and your specific state's 529 rules.
 */

import { assertFinite, assertNonNegative } from "./types";

export interface College529Inputs {
  /** Current 529 balance today. Must be >= 0. */
  currentBalance: number;
  /** Fixed monthly contribution during accumulation. Must be >= 0. */
  monthlyContribution: number;
  /** Whole years from today until enrollment. Integer in [0, 30]. */
  yearsUntilEnrollment: number;
  /** Expected annual investment return, percent. In [-20, 30]. User assumption. */
  annualReturnPct: number;
  /** Number of enrollment (withdrawal) years. Integer in [1, 8]. */
  enrollmentYears: number;
  /** Qualified expenses for the first enrollment year. Must be >= 0. */
  annualQualifiedExpenses: number;
  /**
   * College-cost inflation applied to expenses each enrollment year, percent.
   * Optional; defaults to 5 — a typical figure, not an asserted fact. In [0, 20].
   */
  expenseGrowthPct?: number;
  /**
   * Long-term capital-gains rate used ONLY for the tax-savings-vs-taxable
   * estimate, percent. Optional; defaults to 15 — a typical bracket, not a fact
   * about your return. In [0, 40].
   */
  capGainsRatePct?: number;
  /**
   * Dollar value of the state income-tax deduction the user receives per
   * contribution year. Optional; defaults to 0 (no state benefit). Must be >= 0.
   */
  stateDeductionAnnualBenefit?: number;
}

export interface College529AccumRow {
  /** 1-based accumulation year index. */
  year: number;
  /** Balance at the start of this year. */
  startBalance: number;
  /** Contributions added during this year (= 12 × monthlyContribution). */
  contributions: number;
  /** Investment growth credited this year (endBalance − startBalance − contributions). */
  growth: number;
  /** Balance at the end of this year. */
  endBalance: number;
}

export interface College529WithdrawRow {
  /** 1-based enrollment year index. */
  year: number;
  /** Balance at the start of this enrollment year. */
  startBalance: number;
  /** One year of investment growth credited before withdrawal. */
  growth: number;
  /** Qualified expenses due this year (inflated from year 1). */
  expenses: number;
  /** Amount actually withdrawn (min of grown balance and expenses). */
  withdrawal: number;
  /** Balance carried forward after the withdrawal (>= 0). */
  endBalance: number;
  /** Unmet expenses this year if the account ran short (>= 0). */
  shortfall: number;
}

export interface College529Result {
  /** Projected balance the day the beneficiary enrolls. */
  balanceAtEnrollment: number;
  /** Per-year accumulation schedule, length === yearsUntilEnrollment. */
  accumulation: College529AccumRow[];
  /** Per-year withdrawal schedule, length === enrollmentYears. */
  withdrawals: College529WithdrawRow[];
  /** currentBalance + sum of all monthly contributions made before enrollment. */
  totalContributions: number;
  /** Tax-free earnings accrued in accumulation (balanceAtEnrollment − totalContributions). */
  totalGrowth: number;
  /** Estimated cap-gains tax that a taxable account would have owed on totalGrowth. */
  estTaxSavingsVsTaxable: number;
  /** stateDeductionAnnualBenefit × yearsUntilEnrollment. */
  totalStateDeductionValue: number;
  /** Balance remaining after all withdrawals (>= 0). */
  leftoverBalance: number;
  /** Sum of unmet expenses across all enrollment years (>= 0). */
  totalShortfall: number;
  /** min(leftoverBalance, ROTH_ROLLOVER_LIFETIME_CAP) — SECURE Act 2.0 lifetime cap. */
  rothRolloverEligibleAmount: number;
}

/** Typical default for college-cost inflation (percent). User-overridable. */
export const DEFAULT_EXPENSE_GROWTH_PCT = 5;
/** Typical default long-term capital-gains rate for the comparison estimate (percent). */
export const DEFAULT_CAP_GAINS_RATE_PCT = 15;
/** SECURE Act 2.0 lifetime cap on 529-to-Roth IRA rollovers (USD). */
export const ROTH_ROLLOVER_LIFETIME_CAP = 35_000;

const MIN_YEARS_UNTIL = 0;
const MAX_YEARS_UNTIL = 30;
const MIN_ENROLLMENT_YEARS = 1;
const MAX_ENROLLMENT_YEARS = 8;
const MIN_RETURN_PCT = -20;
const MAX_RETURN_PCT = 30;
const MIN_EXPENSE_GROWTH_PCT = 0;
const MAX_EXPENSE_GROWTH_PCT = 20;
const MIN_CAP_GAINS_PCT = 0;
const MAX_CAP_GAINS_PCT = 40;

export function compute529Growth(inputs: College529Inputs): College529Result {
  const {
    currentBalance,
    monthlyContribution,
    yearsUntilEnrollment,
    annualReturnPct,
    enrollmentYears,
    annualQualifiedExpenses,
    expenseGrowthPct = DEFAULT_EXPENSE_GROWTH_PCT,
    capGainsRatePct = DEFAULT_CAP_GAINS_RATE_PCT,
    stateDeductionAnnualBenefit = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(currentBalance, "currentBalance");
  assertNonNegative(monthlyContribution, "monthlyContribution");
  assertNonNegative(annualQualifiedExpenses, "annualQualifiedExpenses");
  assertNonNegative(stateDeductionAnnualBenefit, "stateDeductionAnnualBenefit");

  assertFinite(yearsUntilEnrollment, "yearsUntilEnrollment");
  if (
    !Number.isInteger(yearsUntilEnrollment) ||
    yearsUntilEnrollment < MIN_YEARS_UNTIL ||
    yearsUntilEnrollment > MAX_YEARS_UNTIL
  ) {
    throw new RangeError(
      `yearsUntilEnrollment must be an integer between ${MIN_YEARS_UNTIL} and ${MAX_YEARS_UNTIL}; got ${yearsUntilEnrollment}`,
    );
  }

  assertFinite(enrollmentYears, "enrollmentYears");
  if (
    !Number.isInteger(enrollmentYears) ||
    enrollmentYears < MIN_ENROLLMENT_YEARS ||
    enrollmentYears > MAX_ENROLLMENT_YEARS
  ) {
    throw new RangeError(
      `enrollmentYears must be an integer between ${MIN_ENROLLMENT_YEARS} and ${MAX_ENROLLMENT_YEARS}; got ${enrollmentYears}`,
    );
  }

  assertFinite(annualReturnPct, "annualReturnPct");
  if (annualReturnPct < MIN_RETURN_PCT || annualReturnPct > MAX_RETURN_PCT) {
    throw new RangeError(
      `annualReturnPct must be between ${MIN_RETURN_PCT} and ${MAX_RETURN_PCT}; got ${annualReturnPct}`,
    );
  }

  assertFinite(expenseGrowthPct, "expenseGrowthPct");
  if (expenseGrowthPct < MIN_EXPENSE_GROWTH_PCT || expenseGrowthPct > MAX_EXPENSE_GROWTH_PCT) {
    throw new RangeError(
      `expenseGrowthPct must be between ${MIN_EXPENSE_GROWTH_PCT} and ${MAX_EXPENSE_GROWTH_PCT}; got ${expenseGrowthPct}`,
    );
  }

  assertFinite(capGainsRatePct, "capGainsRatePct");
  if (capGainsRatePct < MIN_CAP_GAINS_PCT || capGainsRatePct > MAX_CAP_GAINS_PCT) {
    throw new RangeError(
      `capGainsRatePct must be between ${MIN_CAP_GAINS_PCT} and ${MAX_CAP_GAINS_PCT}; got ${capGainsRatePct}`,
    );
  }

  // --- Accumulation (annual steps, intra-year monthly compounding) -------
  const monthlyRate = annualReturnPct / 100 / 12;
  const annualContributions = monthlyContribution * 12;

  const accumulation: College529AccumRow[] = [];
  let balance = currentBalance;

  for (let year = 1; year <= yearsUntilEnrollment; year++) {
    const startBalance = balance;
    let working = startBalance;
    for (let month = 0; month < 12; month++) {
      working = working * (1 + monthlyRate) + monthlyContribution;
    }
    const endBalance = working;
    const growth = endBalance - startBalance - annualContributions;

    accumulation.push({
      year,
      startBalance: round2(startBalance),
      contributions: round2(annualContributions),
      growth: round2(growth),
      endBalance: round2(endBalance),
    });

    balance = endBalance;
  }

  // `balance` now holds the unrounded balance at enrollment.
  const balanceAtEnrollmentRaw = balance;

  const totalContributionsRaw = currentBalance + annualContributions * yearsUntilEnrollment;
  const totalGrowthRaw = balanceAtEnrollmentRaw - totalContributionsRaw;
  const estTaxSavingsVsTaxableRaw = totalGrowthRaw * (capGainsRatePct / 100);
  const totalStateDeductionValueRaw = stateDeductionAnnualBenefit * yearsUntilEnrollment;

  // --- Withdrawal phase --------------------------------------------------
  const annualReturn = annualReturnPct / 100;
  const expenseFactor = 1 + expenseGrowthPct / 100;

  const withdrawals: College529WithdrawRow[] = [];
  let withdrawBalance = balanceAtEnrollmentRaw;
  let totalShortfallRaw = 0;

  for (let i = 0; i < enrollmentYears; i++) {
    const startBalance = withdrawBalance;
    const growth = startBalance * annualReturn;
    const grown = startBalance + growth;
    const expenses = annualQualifiedExpenses * Math.pow(expenseFactor, i);
    const withdrawal = Math.min(grown, expenses);
    const shortfall = Math.max(0, expenses - grown);
    const endBalance = grown - withdrawal;

    withdrawals.push({
      year: i + 1,
      startBalance: round2(startBalance),
      growth: round2(growth),
      expenses: round2(expenses),
      withdrawal: round2(withdrawal),
      endBalance: round2(endBalance),
      shortfall: round2(shortfall),
    });

    totalShortfallRaw += shortfall;
    withdrawBalance = endBalance;
  }

  const leftoverBalanceRaw = Math.max(0, withdrawBalance);
  const rothRolloverEligibleRaw = Math.min(leftoverBalanceRaw, ROTH_ROLLOVER_LIFETIME_CAP);

  return {
    balanceAtEnrollment: round2(balanceAtEnrollmentRaw),
    accumulation,
    withdrawals,
    totalContributions: round2(totalContributionsRaw),
    totalGrowth: round2(totalGrowthRaw),
    estTaxSavingsVsTaxable: round2(estTaxSavingsVsTaxableRaw),
    totalStateDeductionValue: round2(totalStateDeductionValueRaw),
    leftoverBalance: round2(leftoverBalanceRaw),
    totalShortfall: round2(totalShortfallRaw),
    rothRolloverEligibleAmount: round2(rothRolloverEligibleRaw),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
