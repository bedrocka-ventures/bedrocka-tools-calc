/**
 * Self-Employment Tax (Schedule SE) calculator.
 *
 * Computes the 15.3% combined Social Security + Medicare tax owed by
 * self-employed taxpayers (sole proprietors, single-member LLCs, partners,
 * gig workers, freelancers), the 0.9% Additional Medicare surtax for high
 * earners, and the half-of-SE-tax above-the-line deduction.
 *
 * Sources:
 * - IRS Schedule SE (Form 1040): https://www.irs.gov/forms-pubs/about-schedule-se-form-1040
 *   The canonical worksheet — line-by-line, this calculator mirrors Part I.
 * - 26 U.S.C. §1401 (Self-employment tax — rate of tax):
 *   https://www.law.cornell.edu/uscode/text/26/1401
 *   Defines the 12.4% OASDI portion and 2.9% Medicare portion.
 * - 26 U.S.C. §164(f) (Deduction for one-half of self-employment taxes):
 *   https://www.law.cornell.edu/uscode/text/26/164
 *   The "employer-half" above-the-line deduction. Note: the deduction is
 *   on the regular SE tax only; the 0.9% Additional Medicare surtax is
 *   NOT deductible (it's an employee-only tax).
 * - SSA Contribution & Benefit Base history: https://www.ssa.gov/oact/cola/cbb.html
 *   Source for the annual SS wage base ($176,100 for 2026).
 *
 * Why a dedicated module: SE tax is the single largest "surprise" tax
 * line for new sole proprietors and LLC members. They withhold income
 * tax expecting the W-2 experience and discover at filing time that
 * they owe an additional 15.3% on net earnings. The math is small but
 * the interactions (W-2 wages already paid, the 92.35% multiplier, the
 * additional Medicare threshold, half-deduction) are easy to get wrong.
 */

import { assertFinite, assertNonNegative } from "./types";

/**
 * 2026 Social Security wage base.
 * Per SSA OACT contribution-and-benefit-base table; verify annually.
 * 2025: $176,100 (announced Oct 2024). 2026: $176,100 (carrying forward
 * the SSA October 2025 announcement; update once published).
 */
const SS_WAGE_BASE_2026 = 176_100;

/**
 * The "employer-half exclusion" multiplier. Per IRC §1402(a)(12) and
 * Schedule SE Part I line 4, net earnings from self-employment are
 * computed as net SE profit × 92.35%. The 7.65% reduction approximates
 * the FICA the taxpayer would not have paid on their wages had they
 * been a W-2 employee — keeping the SE math comparable to W-2 + employer
 * FICA.
 */
const SE_INCOME_FACTOR = 0.9235;

/** OASDI (Social Security) portion. 6.2% × 2 = 12.4%. IRC §1401(a). */
const SS_TAX_RATE = 0.124;

/** HI (Medicare) portion. 1.45% × 2 = 2.9%. IRC §1401(b)(1). */
const MEDICARE_TAX_RATE = 0.029;

/** Additional Medicare surtax. 0.9% on combined SS-eligible earnings
 * above filing-status threshold. IRC §1401(b)(2). Not deductible. */
const ADDITIONAL_MEDICARE_RATE = 0.009;

/** Filing-status thresholds for the Additional Medicare surtax.
 * Static; not indexed for inflation. IRC §1401(b)(2)(A). */
const ADDITIONAL_MEDICARE_THRESHOLD: Record<FilingStatus, number> = {
  single: 200_000,
  mfj: 250_000,
  mfs: 125_000,
  hoh: 200_000,
};

/** SE-income floor below which no SE tax is owed. IRC §1402(b)(2). */
const SE_TAX_INCOME_FLOOR = 400;

/**
 * Federal filing status union. Not re-exported from this module — the
 * canonical export lives in `./quarterly-tax` (identical shape) and the
 * package barrel surfaces it once. Kept as a module-local alias here so
 * the rest of this file reads naturally.
 */
type FilingStatus = "single" | "mfj" | "mfs" | "hoh";

export interface SelfEmploymentTaxInputs {
  /**
   * Schedule C net profit — gross self-employment revenue minus
   * deductible business expenses. This is the number on Schedule C
   * line 31, NOT gross revenue. If the taxpayer has multiple Schedule
   * Cs, sum them. Negative = business loss.
   */
  netSelfEmploymentEarnings: number;

  /**
   * Wages already subject to Social Security tax (W-2 box 3) for the
   * year. Relevant because the SS portion of SE tax is capped at the
   * SS wage base, and W-2 SS wages eat into that cap first. Default 0
   * for pure SE / no W-2 income.
   */
  wagesSubjectToSS?: number;

  /**
   * Federal filing status. Determines the Additional Medicare surtax
   * threshold. Default "single".
   */
  filingStatus?: FilingStatus;

  /**
   * Tax year. Reserved for future multi-year support; today the math
   * uses 2026 constants regardless. Default 2026.
   */
  taxYear?: number;
}

export interface SelfEmploymentTaxResult {
  /** Net earnings from SE (Schedule SE line 4): profit × 92.35%. */
  netEarningsFromSE: number;
  /** SS portion of SE tax (12.4%, capped by remaining wage base). */
  socialSecurityPortion: number;
  /** Medicare portion of SE tax (2.9%, uncapped). */
  medicarePortion: number;
  /** 0.9% Additional Medicare surtax above filing-status threshold. */
  additionalMedicareTax: number;
  /** Total SE tax owed (SS + Medicare + Additional Medicare). */
  seTaxTotal: number;
  /** Above-the-line deduction (half of SS+Medicare, EXCLUDES surtax). */
  seTaxDeduction: number;
  /** SE tax ÷ net SE earnings (decimal). 0 when net SE earnings ≤ 0. */
  effectiveSeTaxRate: number;
  /** SS wage base used in the calculation (2026 = $176,100). */
  ssWageBase: number;
  /** Filing status used. */
  filingStatus: FilingStatus;
  /** Operator-context recommendations. 0–3 items. */
  recommendations: string[];
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

export function computeSelfEmploymentTax(
  inputs: SelfEmploymentTaxInputs,
): SelfEmploymentTaxResult {
  // --- Validate ----------------------------------------------------------
  // netSelfEmploymentEarnings can legally be negative (a business loss)
  // so we only check finiteness, not sign.
  assertFinite(inputs.netSelfEmploymentEarnings, "netSelfEmploymentEarnings");

  const wagesSubjectToSS = inputs.wagesSubjectToSS ?? 0;
  assertNonNegative(wagesSubjectToSS, "wagesSubjectToSS");

  const filingStatus: FilingStatus = inputs.filingStatus ?? "single";
  if (!(filingStatus in ADDITIONAL_MEDICARE_THRESHOLD)) {
    throw new RangeError(
      `filingStatus must be one of: single, mfj, mfs, hoh; got "${filingStatus}"`,
    );
  }

  const ssWageBase = SS_WAGE_BASE_2026;

  // --- Net earnings from self-employment (Schedule SE line 4) -----------
  // profit × 92.35%. If profit is zero or negative, net earnings = 0
  // (the loss is reported on Schedule C → Form 1040, but does not
  // produce a negative SE tax).
  const rawNetEarnings = inputs.netSelfEmploymentEarnings * SE_INCOME_FACTOR;
  const netEarningsFromSE = rawNetEarnings > 0 ? rawNetEarnings : 0;

  // --- $400 floor (IRC §1402(b)(2)) -------------------------------------
  // If net earnings from SE are below $400, no SE tax is owed at all.
  // Note: the threshold is on the post-92.35% net earnings, NOT on
  // gross profit — Schedule SE Part I line 4c.
  if (netEarningsFromSE < SE_TAX_INCOME_FLOOR) {
    return {
      netEarningsFromSE: round2(netEarningsFromSE),
      socialSecurityPortion: 0,
      medicarePortion: 0,
      additionalMedicareTax: 0,
      seTaxTotal: 0,
      seTaxDeduction: 0,
      effectiveSeTaxRate: 0,
      ssWageBase,
      filingStatus,
      recommendations:
        inputs.netSelfEmploymentEarnings <= 0
          ? [
              "Net SE earnings are zero or negative, so no SE tax is owed for the year. A business loss can offset other income on Form 1040 — see Schedule C line 31 → Form 1040.",
            ]
          : [
              `Net SE earnings of $${round2(netEarningsFromSE).toLocaleString()} fall below the $400 SE-tax floor (IRC §1402(b)(2)), so no SE tax is owed. You still file Schedule C if you had any business activity.`,
            ],
    };
  }

  // --- SS portion (12.4%, capped) ---------------------------------------
  // The SS wage base is shared across W-2 SS wages and SE SS earnings.
  // If W-2 wages already filled the cap, no SS portion of SE tax is owed.
  // Schedule SE Part I lines 8a–10.
  const remainingSsBase = Math.max(0, ssWageBase - wagesSubjectToSS);
  const ssEligibleSeEarnings = Math.min(netEarningsFromSE, remainingSsBase);
  const socialSecurityPortion = ssEligibleSeEarnings * SS_TAX_RATE;

  // --- Medicare portion (2.9%, uncapped) --------------------------------
  // Schedule SE Part I line 11.
  const medicarePortion = netEarningsFromSE * MEDICARE_TAX_RATE;

  // --- Additional Medicare surtax (0.9%, IRC §1401(b)(2)) ---------------
  // Combined Medicare-eligible earnings = W-2 Medicare wages + SE
  // net earnings, above filing-status threshold. We approximate W-2
  // Medicare wages with wagesSubjectToSS for this calculator (most
  // taxpayers have W-2 box 3 ≈ box 5 absent very high earners or
  // pretax-401(k)-deferred items with different SS/Medicare bases).
  const combinedMedicareEarnings = wagesSubjectToSS + netEarningsFromSE;
  const surtaxThreshold = ADDITIONAL_MEDICARE_THRESHOLD[filingStatus];
  const surtaxBase = Math.max(0, combinedMedicareEarnings - surtaxThreshold);
  // Per Form 8959, the surtax on SE income applies only to the portion
  // of net SE earnings that exceeds the (threshold − W-2 wages) tier.
  // Functionally equivalent to surtax on combined earnings above
  // threshold when W-2 wages alone don't yet exceed threshold; if W-2
  // wages already exceed threshold, full SE earnings get surtaxed.
  const seSurtaxBase =
    wagesSubjectToSS >= surtaxThreshold
      ? netEarningsFromSE
      : Math.max(0, surtaxBase);
  const additionalMedicareTax = seSurtaxBase * ADDITIONAL_MEDICARE_RATE;

  // --- Totals + deduction -----------------------------------------------
  // Half-deduction is on the SS+Medicare base only. The 0.9% surtax is
  // employee-only and not deductible. IRC §164(f)(2) limits the
  // deduction to half of taxes imposed under §1401(a)+(b)(1), explicitly
  // excluding §1401(b)(2). Schedule 1 line 15.
  const baseSeTax = socialSecurityPortion + medicarePortion;
  const seTaxTotal = baseSeTax + additionalMedicareTax;
  const seTaxDeduction = baseSeTax * 0.5;

  const effectiveSeTaxRate =
    inputs.netSelfEmploymentEarnings > 0
      ? seTaxTotal / inputs.netSelfEmploymentEarnings
      : 0;

  // --- Recommendations --------------------------------------------------
  const recommendations: string[] = [];
  if (netEarningsFromSE > ssWageBase * 1.5) {
    recommendations.push(
      "At this income level, an S-corp election can materially reduce SE tax — owners pay themselves a 'reasonable' W-2 salary (subject to FICA) and take the rest as distributions (no SE tax). Talk to a CPA before filing the S-election; the savings are real but the compliance overhead is not zero.",
    );
  }
  if (additionalMedicareTax > 0) {
    recommendations.push(
      `The 0.9% Additional Medicare surtax kicks in above $${surtaxThreshold.toLocaleString()} of combined wages + SE earnings (${filingStatus.toUpperCase()}). It is reported on Form 8959 and is NOT deductible — the half-of-SE-tax above-the-line deduction excludes this surtax (IRC §164(f)(2)).`,
    );
  }
  if (wagesSubjectToSS > 0 && wagesSubjectToSS < ssWageBase) {
    recommendations.push(
      `Your W-2 wages of $${wagesSubjectToSS.toLocaleString()} already filled $${wagesSubjectToSS.toLocaleString()} of the $${ssWageBase.toLocaleString()} SS wage base, so only $${remainingSsBase.toLocaleString()} of SE earnings is subject to the 12.4% SS portion. Above the cap, only the 2.9% Medicare portion (and possibly the 0.9% surtax) applies.`,
    );
  } else if (wagesSubjectToSS >= ssWageBase) {
    recommendations.push(
      `Your W-2 wages exceeded the $${ssWageBase.toLocaleString()} SS wage base, so the SS portion of SE tax is $0. Only the 2.9% Medicare portion (plus 0.9% surtax above threshold) applies to your SE earnings.`,
    );
  }

  return {
    netEarningsFromSE: round2(netEarningsFromSE),
    socialSecurityPortion: round2(socialSecurityPortion),
    medicarePortion: round2(medicarePortion),
    additionalMedicareTax: round2(additionalMedicareTax),
    seTaxTotal: round2(seTaxTotal),
    seTaxDeduction: round2(seTaxDeduction),
    effectiveSeTaxRate: round4(effectiveSeTaxRate),
    ssWageBase,
    filingStatus,
    recommendations: recommendations.slice(0, 3),
  };
}
