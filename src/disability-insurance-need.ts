/**
 * Disability income-replacement gap + present-value-of-gap calculator.
 *
 * Computes the monthly income-replacement gap if the insured became disabled
 * today, then projects the present value of that gap over the remaining years
 * to retirement. This is a PURE-MATH estimator (DECISION-044, §7 Option A):
 * it computes a value from inputs + cited primary sources, with explicit
 * non-licensure disclosure and NO plan / carrier / coverage-amount
 * recommendations. It does not require a credentialed reviewer.
 *
 * The math, in one line:
 *
 *   target take-home proxy − after-tax covered benefit = the gap
 *
 * Detail:
 *
 *   1. Target monthly benefit = gross monthly income × target replacement %.
 *      The target-replacement share is applied to GROSS income as a take-home
 *      proxy — most households target ~60–70% of gross because a disability
 *      benefit that replaces 60% of gross (and is often tax-free) lands close
 *      to prior take-home pay once payroll taxes and work-related expenses fall
 *      away. The user controls the share.
 *
 *   2. Covered monthly benefit (after tax) = SSDI + employer LTD (taxed if the
 *      employer paid the premium, per IRC §105; tax-free if employee-paid) +
 *      individual DI (always tax-free per IRC §104). SSDI is kept at face value
 *      here — its taxability under IRC §86 is partial and income-dependent, so
 *      this estimator does not haircut it (noted in the result).
 *
 *   3. Monthly gap = max(0, target − after-tax covered benefit). The gap is the
 *      monthly income that disability coverage would need to make up.
 *
 *   4. Present value of the gap = annual gap × annuity present-value factor over
 *      the years to retirement, discounted at the real discount rate. This is
 *      the total lifetime exposure number a household can weigh against the cost
 *      of additional coverage.
 *
 * Why this matters: per the Council for Disability Income Awareness, more than
 * 51 million working adults have no private disability income protection beyond
 * Social Security, only about 36% have employer-provided disability coverage,
 * and the average disability absence runs roughly three years — long enough for
 * the cumulative gap to dominate a household's balance sheet.
 *
 * Sources:
 *   - SSA — Disability Benefits / SSDI (avg 2026 monthly benefit ~$1,630;
 *     max ~$4,152):
 *       https://www.ssa.gov/benefits/disability/
 *   - Council for Disability Income Awareness (51M+ working adults with no DI
 *     beyond Social Security; ~36% have employer DI; avg disability ~3 years):
 *       https://thecdia.org/how-disability-income-works/
 *   - IRC §104 — disability benefits exclusion (individual / employee-paid DI is
 *     tax-free):
 *       https://www.law.cornell.edu/uscode/text/26/104
 *   - IRC §105 — disability benefits inclusion (employer-paid DI is taxable):
 *       https://www.law.cornell.edu/uscode/text/26/105
 *   - IRC §86 — partial taxability of Social Security benefits:
 *       https://www.law.cornell.edu/uscode/text/26/86
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a licensed
 * insurance producer. It does NOT recommend a specific policy, carrier,
 * coverage amount, benefit period, or rider. For policy selection consult a
 * licensed disability insurance specialist (CLU/ChFC with DI focus, or RHU).
 */

import { assertFinite, assertNonNegative, assertPositive, type GapStatus } from "./types";

export interface DisabilityNeedInputs {
  /** Gross annual income before tax. Must be > 0. */
  grossAnnualIncome: number;
  /** Target replacement share of GROSS income, as a fraction (0–1). Typical: 0.6. */
  targetReplacementPct: number;
  /** Projected SSDI benefit, monthly. The user's SSA estimate (ssa.gov/myaccount). */
  monthlySSDI: number;
  /** Employer long-term disability (LTD) monthly benefit. 0 if none. */
  employerLTDMonthlyBenefit: number;
  /** True if the employer paid the LTD premium ⇒ benefit is taxable (IRC §105). */
  employerLTDTaxable: boolean;
  /** Individual disability-income (DI) monthly benefit. Tax-free per IRC §104. 0 if none. */
  individualDIMonthlyBenefit: number;
  /** Marginal (federal + state) tax rate, as a fraction (0–1). Typical: 0.22. */
  marginalTaxRate: number;
  /** Current age. Must be > 0. */
  currentAge: number;
  /** Retirement age. Must be > currentAge. */
  retirementAge: number;
  /** Real discount rate for the present-value calc, in percent (e.g. 3 = 3%). >= 0. */
  discountRatePct: number;
}

export interface DisabilityNeedResult {
  /** Target monthly benefit = grossAnnualIncome / 12 × targetReplacementPct. */
  targetMonthlyBenefit: number;
  /** Covered monthly benefit before any tax adjustment (face value of every source). */
  coveredMonthlyPreTax: number;
  /** Covered monthly benefit after tax (employer LTD haircut if taxable; SSDI at face value). */
  coveredMonthlyAfterTax: number;
  /** Monthly income-replacement gap = max(0, target − after-tax covered). */
  monthlyGap: number;
  /** Annual gap = monthlyGap × 12. */
  annualGap: number;
  /** Coverage ratio = after-tax covered ÷ target (guarded for /0). 0–1+; rounded to 4 dp. */
  coverageRatio: number;
  /** Tri-state status: green ≥ 0.9 ratio, yellow ≥ 0.6, else red. */
  gapStatus: GapStatus;
  /** Years to retirement = retirementAge − currentAge. */
  yearsToRetirement: number;
  /** Present value of the annual gap over years-to-retirement at the real discount rate. */
  presentValueOfGap: number;
  /** Operator-grade plain-English explanation of the gap + CDA context. */
  recommendation: string;
}

const GREEN_RATIO = 0.9;
const YELLOW_RATIO = 0.6;

export function computeDisabilityNeed(inputs: DisabilityNeedInputs): DisabilityNeedResult {
  const {
    grossAnnualIncome,
    targetReplacementPct,
    monthlySSDI,
    employerLTDMonthlyBenefit,
    employerLTDTaxable,
    individualDIMonthlyBenefit,
    marginalTaxRate,
    currentAge,
    retirementAge,
    discountRatePct,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(grossAnnualIncome, "grossAnnualIncome");
  assertFinite(targetReplacementPct, "targetReplacementPct");
  if (targetReplacementPct < 0 || targetReplacementPct > 1) {
    throw new RangeError(
      `targetReplacementPct must be between 0 and 1; got ${targetReplacementPct}`,
    );
  }
  assertNonNegative(monthlySSDI, "monthlySSDI");
  assertNonNegative(employerLTDMonthlyBenefit, "employerLTDMonthlyBenefit");
  assertNonNegative(individualDIMonthlyBenefit, "individualDIMonthlyBenefit");
  assertFinite(marginalTaxRate, "marginalTaxRate");
  if (marginalTaxRate < 0 || marginalTaxRate > 1) {
    throw new RangeError(`marginalTaxRate must be between 0 and 1; got ${marginalTaxRate}`);
  }
  assertPositive(currentAge, "currentAge");
  assertPositive(retirementAge, "retirementAge");
  if (retirementAge <= currentAge) {
    throw new RangeError(
      `retirementAge (${retirementAge}) must be greater than currentAge (${currentAge})`,
    );
  }
  assertNonNegative(discountRatePct, "discountRatePct");
  if (typeof employerLTDTaxable !== "boolean") {
    throw new TypeError(`employerLTDTaxable must be a boolean; got ${typeof employerLTDTaxable}`);
  }

  // --- Target take-home proxy --------------------------------------------
  const targetMonthlyBenefit = (grossAnnualIncome / 12) * targetReplacementPct;

  // --- Covered benefit, pre-tax and after-tax ----------------------------
  const coveredMonthlyPreTax = monthlySSDI + employerLTDMonthlyBenefit + individualDIMonthlyBenefit;

  // Employer-paid LTD is taxable (IRC §105): net it down by the marginal rate.
  // Employee-paid LTD and individual DI are tax-free (IRC §104): face value.
  // SSDI is kept at face value — IRC §86 taxability is partial and
  // income-dependent, so we do not haircut it in this estimator.
  const employerLTDAfterTax = employerLTDTaxable
    ? employerLTDMonthlyBenefit * (1 - marginalTaxRate)
    : employerLTDMonthlyBenefit;
  const coveredMonthlyAfterTax = monthlySSDI + employerLTDAfterTax + individualDIMonthlyBenefit;

  // --- Gap ---------------------------------------------------------------
  const monthlyGap = Math.max(0, targetMonthlyBenefit - coveredMonthlyAfterTax);
  const annualGap = monthlyGap * 12;

  // --- Coverage ratio + status -------------------------------------------
  // Guard /0: a zero target means nothing needs replacing — treat as fully
  // covered (ratio 1.0, green), not as a gap.
  const coverageRatio =
    targetMonthlyBenefit > 0 ? coveredMonthlyAfterTax / targetMonthlyBenefit : 1.0;
  const gapStatus: GapStatus =
    coverageRatio >= GREEN_RATIO ? "green" : coverageRatio >= YELLOW_RATIO ? "yellow" : "red";

  // --- Present value of the gap ------------------------------------------
  const yearsToRetirement = retirementAge - currentAge;
  const r = discountRatePct / 100;
  const n = yearsToRetirement;
  // Ordinary-annuity PV factor: r = 0 → n (no discounting);
  //   r > 0 → (1 − (1 + r)^−n) / r
  const annuityPVFactor = r === 0 ? n : (1 - Math.pow(1 + r, -n)) / r;
  const presentValueOfGap = annualGap * annuityPVFactor;

  // --- Recommendation copy -----------------------------------------------
  const recommendation = buildRecommendation({
    gapStatus,
    monthlyGap,
    annualGap,
    presentValueOfGap,
    coverageRatio,
    yearsToRetirement,
    employerLTDTaxable,
    employerLTDMonthlyBenefit,
  });

  return {
    targetMonthlyBenefit: round2(targetMonthlyBenefit),
    coveredMonthlyPreTax: round2(coveredMonthlyPreTax),
    coveredMonthlyAfterTax: round2(coveredMonthlyAfterTax),
    monthlyGap: round2(monthlyGap),
    annualGap: round2(annualGap),
    coverageRatio: round4(coverageRatio),
    gapStatus,
    yearsToRetirement,
    presentValueOfGap: round2(presentValueOfGap),
    recommendation,
  };
}

// ---------- helpers -----------------------------------------------------

function buildRecommendation(args: {
  gapStatus: GapStatus;
  monthlyGap: number;
  annualGap: number;
  presentValueOfGap: number;
  coverageRatio: number;
  yearsToRetirement: number;
  employerLTDTaxable: boolean;
  employerLTDMonthlyBenefit: number;
}): string {
  const {
    gapStatus,
    monthlyGap,
    annualGap,
    presentValueOfGap,
    coverageRatio,
    yearsToRetirement,
    employerLTDTaxable,
    employerLTDMonthlyBenefit,
  } = args;

  const ratioPct = `${Math.round(coverageRatio * 100)}%`;
  const taxNote =
    employerLTDMonthlyBenefit > 0 && employerLTDTaxable
      ? " Your employer-paid LTD benefit was netted down for tax (taxable under IRC §105); switching to an employee-paid or individual policy would make that benefit tax-free under IRC §104."
      : "";

  if (gapStatus === "green") {
    return (
      `Your existing coverage replaces about ${ratioPct} of your target benefit — a small or zero monthly gap (${usd(monthlyGap)}/mo). ` +
      `This clears the ~90% take-home-proxy threshold. The Council for Disability Income Awareness notes the average disability absence runs about three years, so re-check this whenever your income, SSDI estimate, or employer LTD terms change.` +
      taxNote
    );
  }

  if (gapStatus === "yellow") {
    return (
      `Your existing coverage replaces about ${ratioPct} of your target benefit, leaving a monthly gap of ${usd(monthlyGap)} (${usd(annualGap)}/yr). ` +
      `Over ${yearsToRetirement} years to retirement that is a present-value exposure of roughly ${usd(presentValueOfGap)}. ` +
      `Most working adults underestimate this: only about 36% have employer disability coverage, and SSDI alone typically replaces a fraction of pre-disability income. Bring this gap number to a licensed disability specialist — this tool does not recommend a policy or amount.` +
      taxNote
    );
  }

  return (
    `Your existing coverage replaces only about ${ratioPct} of your target benefit, leaving a material monthly gap of ${usd(monthlyGap)} (${usd(annualGap)}/yr). ` +
    `Over ${yearsToRetirement} years to retirement that is a present-value exposure of roughly ${usd(presentValueOfGap)} — for most households the single largest uninsured risk on the balance sheet. ` +
    `Per the Council for Disability Income Awareness, more than 51 million working adults carry no disability income protection beyond Social Security. This calculator surfaces the dollar gap so you walk into a licensed-specialist conversation informed; it does not recommend a specific policy, carrier, or coverage amount.` +
    taxNote
  );
}

function usd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
