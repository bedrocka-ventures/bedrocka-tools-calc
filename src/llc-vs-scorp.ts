/**
 * LLC vs. S-Corp self-employment-tax decision estimator.
 *
 * Models the single most-pitched tax move for solo operators: electing
 * S-Corp status to shave self-employment (SE) tax. It compares two scenarios
 * on the SAME net business income and returns the net annual difference,
 * showing the break-even math rather than prescribing a choice.
 *
 *   1. LLC (sole proprietor / default single-member) scenario.
 *      The full net business income is subject to SE tax (Schedule SE): the
 *      12.4% Social Security portion (capped at the SS wage base) plus the
 *      2.9% Medicare portion (uncapped), both on a 92.35% basis per IRC
 *      §1402(a)(12) / Schedule SE line 4.
 *
 *   2. S-Corp scenario.
 *      The same income flows through Form 1120-S → Schedule K-1. Only the
 *      "reasonable salary" the owner pays themselves is W-2 wages subject to
 *      FICA (Social Security capped at the wage base + Medicare uncapped).
 *      The remaining distribution portion is NOT subject to SE/FICA tax. But
 *      the election carries real overhead: payroll service, extra filings
 *      (1120-S, K-1, W-2, 941, 940 + state equivalents), bookkeeping
 *      discipline, and state franchise/entity tax in some states (e.g. CA's
 *      $800 minimum). The estimator nets that overhead against the FICA
 *      savings.
 *
 * The comparison, in one line:
 *
 *   net annual savings = (LLC SE tax) − (S-Corp FICA on salary + overhead)
 *
 *   positive  → the S-Corp election would cost less per year at this
 *               income/salary, by that amount, after overhead
 *   negative  → the overhead exceeds the SE-tax savings at this salary/income
 *
 * The "reasonable salary" requirement is the load-bearing constraint that
 * LinkedIn-influencer "elect S-Corp and pay yourself nothing" pitches ignore:
 * an S-Corp shareholder performing services MUST pay themselves reasonable
 * compensation BEFORE taking distributions (IRC §3121; IRS Rev. Rul. 74-44).
 * Setting the salary too low invites the IRS to re-characterize distributions
 * as wages and assess back-FICA plus penalties. This estimator takes the
 * salary as an input — it does not pick a "reasonable" number for you.
 *
 * On the constants: the Social Security wage base, the 12.4% SS rate, and the
 * 2.9% Medicare rate are YEAR-STAMPED DEFAULTS, exposed as user-overridable
 * inputs — they are defaults, not asserted facts, and they change annually.
 * The default wage base is the 2025 figure; update it for your tax year.
 *
 * Sources (used as dated context, not as personalized tax advice):
 *   - 26 U.S.C. §1366 — Pass-thru of items to shareholders:
 *       https://www.law.cornell.edu/uscode/text/26/1366
 *   - 26 U.S.C. §3121 — Definitions (FICA / "wages" / reasonable comp):
 *       https://www.law.cornell.edu/uscode/text/26/3121
 *   - 26 U.S.C. §1401 — Self-employment tax (rate of tax):
 *       https://www.law.cornell.edu/uscode/text/26/1401
 *   - IRS Rev. Rul. 74-44 — S-corp shareholder reasonable compensation:
 *       https://www.irs.gov/pub/irs-drop/rr-74-44.pdf
 *   - IRS Rev. Proc. 2013-30 — Late S-corp election relief (Form 2553):
 *       https://www.irs.gov/pub/irs-drop/rp-13-30.pdf
 *   - SSA Contribution & Benefit Base history (SS wage base):
 *       https://www.ssa.gov/oact/cola/cbb.html
 *
 * Disclaimer: this is an ESTIMATE, NOT tax advice. It models federal SE/FICA
 * tax only — it deliberately ignores federal income tax, the §199A QBI
 * deduction interaction (use the QBI calculator for that), payroll-tax
 * mechanics beyond the headline rates, and the wide variation in state
 * treatment of S-corp income and franchise tax. Consult a licensed CPA or
 * Enrolled Agent before making an election. State treatment varies.
 */

import { assertNonNegative, assertPositive } from "./types";

/**
 * 2025 Social Security wage base (SSA contribution & benefit base).
 * Year-stamped default; the SS portion of both SE tax and FICA is capped at
 * this figure. Verify against SSA for your tax year and override as needed.
 * (Carries forward as the 2026 figure pending SSA's October announcement.)
 */
export const SS_WAGE_BASE_2025 = 176_100;

/**
 * The "employer-half exclusion" multiplier for SE tax. Per IRC §1402(a)(12)
 * and Schedule SE Part I line 4, net earnings from self-employment are net SE
 * profit × 92.35%. The 7.65% reduction approximates the FICA a W-2 employee
 * would not have paid on their own wages — keeping SE math comparable to
 * W-2 + employer FICA. NOTE: this basis applies to the SE-tax (LLC) side
 * only; W-2 FICA on an S-corp salary is computed on the FULL salary.
 */
export const SE_TAX_BASIS = 0.9235;

/** Default combined SS (OASDI) rate, percent. 6.2% employee + 6.2% employer. */
const DEFAULT_SS_RATE_PCT = 12.4;

/** Default combined Medicare (HI) rate, percent. 1.45% employee + 1.45% employer. */
const DEFAULT_MEDICARE_RATE_PCT = 2.9;

/** Default annual S-corp compliance overhead (payroll + filings + bookkeeping). */
const DEFAULT_ANNUAL_COMPLIANCE_COST = 2_000;

export interface LlcVsScorpInputs {
  /**
   * Annual net business income — Schedule C net (LLC) or projected S-corp
   * pass-through. Must be > 0. This is profit after deductible business
   * expenses, not gross revenue.
   */
  netBusinessIncome: number;
  /**
   * The W-2 "reasonable salary" the owner would pay themselves in the S-corp
   * scenario. Must be >= 0 and <= netBusinessIncome (you cannot pay a salary
   * larger than the business earned). The remainder is the distribution,
   * which is not subject to SE/FICA tax. See IRC §3121 / Rev. Rul. 74-44 —
   * the salary must be reasonable for the services performed; this estimator
   * does not pick a "reasonable" figure for you.
   */
  reasonableSalary: number;
  /**
   * Estimated annual S-corp compliance overhead: payroll service + extra
   * filings (1120-S, K-1, W-2, 941, 940 + state) + bookkeeping. Optional;
   * defaults to $2,000 — a midpoint operator estimate, not an asserted fact.
   * Must be >= 0.
   */
  annualComplianceCost?: number;
  /**
   * Annual state franchise / entity tax attributable to the S-corp election
   * (e.g. California's $800 minimum). Optional; defaults to 0. Must be >= 0.
   * State treatment varies widely; verify for your state.
   */
  stateFranchiseTax?: number;
  /**
   * Social Security wage base for the tax year. Optional; defaults to the
   * 2025 figure ($176,100). The SS portion of both SE tax and FICA is capped
   * at this amount. Must be > 0. User-overridable — it changes annually.
   */
  socialSecurityWageBase?: number;
  /**
   * Combined Social Security (OASDI) rate, percent. Optional; defaults to
   * 12.4 (6.2% × 2). User-overridable for year-to-year or what-if changes.
   * Must be >= 0.
   */
  socialSecurityRatePct?: number;
  /**
   * Combined Medicare (HI) rate, percent. Optional; defaults to 2.9
   * (1.45% × 2). User-overridable. Must be >= 0. (Note: the 0.9% Additional
   * Medicare surtax for high earners is intentionally NOT modeled here — it
   * applies to both scenarios on the relevant base and roughly washes out of
   * the comparison; use the self-employment-tax calculator for that detail.)
   */
  medicareRatePct?: number;
}

export interface LlcVsScorpResult {
  /**
   * SE tax under the LLC / sole-prop scenario: 12.4% SS (on a 92.35% basis,
   * capped at the wage base) + 2.9% Medicare (on the 92.35% basis, uncapped),
   * on the full net business income.
   */
  llcSeTax: number;
  /**
   * FICA owed on the S-corp reasonable salary: 12.4% SS (capped at the wage
   * base) + 2.9% Medicare (uncapped), on the FULL salary (no 92.35% basis —
   * W-2 wages are taxed in full; employee + employer halves combined equal
   * the same headline rates).
   */
  scorpFicaOnSalary: number;
  /**
   * Total annual cost of the S-corp scenario:
   * scorpFicaOnSalary + annualComplianceCost + stateFranchiseTax.
   */
  scorpTotalOverhead: number;
  /**
   * Net annual difference: llcSeTax − scorpTotalOverhead. Positive means the
   * S-corp scenario costs less per year (a saving) after overhead; negative
   * means the overhead exceeds the SE-tax savings.
   */
  netAnnualSavings: number;
  /** Plain-text note describing the SE-tax-free distribution portion. */
  breakEvenSalaryNote: string;
  /** The distribution portion: netBusinessIncome − reasonableSalary. */
  distributionAmount: number;
  /**
   * A DESCRIPTIVE, non-prescriptive sentence summarizing the result. It
   * states the math (would save ~$X / overhead exceeds savings by $Y) and
   * never tells the reader what to elect.
   */
  recommendation: string;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function usd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

/**
 * Compute the LLC-vs-S-Corp SE/FICA-tax comparison.
 *
 * @throws TypeError   if any numeric input is non-finite.
 * @throws RangeError  if netBusinessIncome <= 0, any overhead/rate is < 0,
 *                      the wage base is <= 0, or reasonableSalary exceeds
 *                      netBusinessIncome.
 */
export function computeLlcVsScorp(inputs: LlcVsScorpInputs): LlcVsScorpResult {
  const {
    netBusinessIncome,
    reasonableSalary,
    annualComplianceCost = DEFAULT_ANNUAL_COMPLIANCE_COST,
    stateFranchiseTax = 0,
    socialSecurityWageBase = SS_WAGE_BASE_2025,
    socialSecurityRatePct = DEFAULT_SS_RATE_PCT,
    medicareRatePct = DEFAULT_MEDICARE_RATE_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(netBusinessIncome, "netBusinessIncome");
  assertNonNegative(reasonableSalary, "reasonableSalary");
  assertNonNegative(annualComplianceCost, "annualComplianceCost");
  assertNonNegative(stateFranchiseTax, "stateFranchiseTax");
  assertPositive(socialSecurityWageBase, "socialSecurityWageBase");
  assertNonNegative(socialSecurityRatePct, "socialSecurityRatePct");
  assertNonNegative(medicareRatePct, "medicareRatePct");

  // A salary larger than the business income is nonsensical — you cannot pay
  // out more in W-2 wages than the entity earned. This is the load-bearing
  // domain constraint (IRC §3121 reasonable-comp framing assumes salary is a
  // portion of, not in excess of, business profit).
  if (reasonableSalary > netBusinessIncome) {
    throw new RangeError(
      `reasonableSalary (${reasonableSalary}) must be <= netBusinessIncome (${netBusinessIncome}); ` +
        "you cannot pay a W-2 salary larger than the business earned.",
    );
  }

  const ssRate = socialSecurityRatePct / 100;
  const medicareRate = medicareRatePct / 100;
  const wageBase = socialSecurityWageBase;

  // --- LLC (sole-prop) SE tax -------------------------------------------
  // SE tax is computed on a 92.35% basis (IRC §1402(a)(12) / Schedule SE
  // line 4). The SS portion is capped at the wage base; Medicare is uncapped.
  const seBase = netBusinessIncome * SE_TAX_BASIS;
  const llcSsPortion = Math.min(seBase, wageBase) * ssRate;
  const llcMedicarePortion = seBase * medicareRate;
  const llcSeTax = llcSsPortion + llcMedicarePortion;

  // --- S-corp FICA on the reasonable salary ------------------------------
  // W-2 FICA is on the FULL salary (no 92.35% basis). The SS portion is
  // capped at the wage base; Medicare is uncapped. Employee + employer halves
  // combine to the same headline 12.4% / 2.9% rates the SE side uses, so the
  // comparison is apples-to-apples on rate.
  const scorpSsPortion = Math.min(reasonableSalary, wageBase) * ssRate;
  const scorpMedicarePortion = reasonableSalary * medicareRate;
  const scorpFicaOnSalary = scorpSsPortion + scorpMedicarePortion;

  // --- S-corp total overhead + comparison --------------------------------
  const scorpTotalOverhead =
    scorpFicaOnSalary + annualComplianceCost + stateFranchiseTax;
  const netAnnualSavings = llcSeTax - scorpTotalOverhead;

  const distributionAmount = netBusinessIncome - reasonableSalary;

  const breakEvenSalaryNote =
    `Distribution = net business income − reasonable salary = ${usd(netBusinessIncome)} − ` +
    `${usd(reasonableSalary)} = ${usd(distributionAmount)}. That distribution is the portion ` +
    "that escapes self-employment / FICA tax under the S-corp election — but only because the " +
    `${usd(reasonableSalary)} salary first carried its own FICA. A lower salary increases the ` +
    "SE-tax-free distribution, which is exactly why the IRS requires the salary to be reasonable " +
    "for the services performed (IRC §3121; Rev. Rul. 74-44).";

  // --- Descriptive, non-prescriptive recommendation ---------------------
  // States the math; never says "you should elect." Sign of netAnnualSavings
  // determines the framing.
  let recommendation: string;
  if (round2(netAnnualSavings) > 0) {
    recommendation =
      `At ${usd(netBusinessIncome)} of net business income and a ${usd(reasonableSalary)} reasonable ` +
      `salary, the S-corp election would cost about ${usd(netAnnualSavings)}/yr less than the LLC ` +
      `default after overhead — ${usd(llcSeTax)} of LLC SE tax versus ${usd(scorpTotalOverhead)} of ` +
      "S-corp FICA-plus-overhead. This is an estimate of federal SE/FICA tax only, not tax advice; " +
      "confirm the reasonable-salary figure and your state's treatment with a CPA or Enrolled Agent.";
  } else if (round2(netAnnualSavings) < 0) {
    recommendation =
      `At ${usd(netBusinessIncome)} of net business income and a ${usd(reasonableSalary)} reasonable ` +
      `salary, the S-corp overhead exceeds the SE-tax savings by about ${usd(Math.abs(netAnnualSavings))}/yr ` +
      `— ${usd(scorpTotalOverhead)} of S-corp FICA-plus-overhead versus ${usd(llcSeTax)} of LLC SE tax. ` +
      "A higher income or a lower (still-reasonable) salary would move this. This is an estimate of " +
      "federal SE/FICA tax only, not tax advice; confirm with a CPA or Enrolled Agent.";
  } else {
    recommendation =
      `At ${usd(netBusinessIncome)} of net business income and a ${usd(reasonableSalary)} reasonable ` +
      "salary, the S-corp FICA-plus-overhead and the LLC SE tax are roughly equal — this scenario sits " +
      "near the break-even point. This is an estimate of federal SE/FICA tax only, not tax advice; " +
      "confirm with a CPA or Enrolled Agent.";
  }

  return {
    llcSeTax: round2(llcSeTax),
    scorpFicaOnSalary: round2(scorpFicaOnSalary),
    scorpTotalOverhead: round2(scorpTotalOverhead),
    netAnnualSavings: round2(netAnnualSavings),
    breakEvenSalaryNote,
    distributionAmount: round2(distributionAmount),
    recommendation,
  };
}
