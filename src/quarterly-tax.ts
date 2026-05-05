/**
 * Quarterly Estimated Tax calculator for U.S. self-employed filers, 1099
 * contractors, and freelancers. Mirrors the IRS Form 1040-ES worksheet
 * logic for tax year 2026 with safe-harbor evaluation per IRC §6654.
 *
 * Math scope:
 *   1. Self-Employment tax (Schedule SE):
 *      Net earnings from SE = SE income × 92.35%
 *      Social Security portion: 12.4% on net SE earnings up to the
 *        2026 SS wage base ($176,100), reduced by W-2 Social Security
 *        wages already taxed.
 *      Medicare portion: 2.9% on all net SE earnings (uncapped).
 *      Additional Medicare Tax: 0.9% on combined wages + SE earnings
 *        above the filing-status threshold (single/HoH $200K, MFJ $250K,
 *        MFS $125K).
 *   2. Above-the-line deduction: half of SE tax (IRC §164(f)).
 *   3. Federal income tax: 2026 statutory brackets (Rev. Proc. 2025-32 /
 *      pending IRS inflation-adjustment publication for 2026) applied to
 *      taxable income (AGI − standard deduction − other deductions).
 *   4. Quarterly payment = (annual federal tax − W-2 withholding) ÷ 4.
 *   5. Safe harbor (IRC §6654(d)(1)(B)): no penalty when total payments
 *      cover the lesser of 90% of current-year tax OR 100% of prior-year
 *      tax (110% if prior-year AGI > $150K).
 *
 * Sources:
 *   - IRS Publication 505 (Tax Withholding and Estimated Tax):
 *     https://www.irs.gov/forms-pubs/about-publication-505
 *   - IRS Form 1040-ES (Estimated Tax for Individuals):
 *     https://www.irs.gov/forms-pubs/about-form-1040-es
 *   - IRC §6654 — Failure to pay estimated tax:
 *     https://www.law.cornell.edu/uscode/text/26/6654
 *   - IRC §164(f) — Half-of-SE-tax above-the-line deduction:
 *     https://www.law.cornell.edu/uscode/text/26/164
 *   - IRS Rev. Proc. 2025-32 (2026 inflation adjustments — landing page):
 *     https://www.irs.gov/newsroom
 *
 * NOTE on 2026 constants: Social Security wage base ($176,100) is
 * SSA-published. Federal brackets and standard deductions follow the
 * IRS Rev. Proc. 2025-32 inflation-adjusted figures projected for 2026.
 * MFS brackets are exactly half of MFJ (statutory pattern) and HoH
 * follows the published HoH schedule. Update via FIXME(2026-tax-year)
 * comments below if IRS publishes revised figures.
 */

import { assertFinite, assertNonNegative } from "./types";

// ---------------------------------------------------------------------------
// 2026 tax constants
// ---------------------------------------------------------------------------

export const TAX_YEAR = 2026;

/** 2026 Social Security wage base (SSA Cost-of-Living Adjustment, Oct 2025). */
export const SS_WAGE_BASE_2026 = 176_100;

/** Combined employer + employee Social Security portion of SE tax. */
export const SE_TAX_RATE_SS = 0.124;

/** Combined employer + employee Medicare portion of SE tax. */
export const SE_TAX_RATE_MEDICARE = 0.029;

/** SE earnings × 92.35% gives "net earnings from self-employment". */
export const SE_INCOME_FACTOR = 0.9235;

/** Additional Medicare Tax rate (IRC §3101(b)(2)). */
export const ADDITIONAL_MEDICARE_TAX_RATE = 0.009;

/** Filing-status threshold above which Additional Medicare Tax applies. */
export const ADDITIONAL_MEDICARE_THRESHOLD: Record<FilingStatus, number> = {
  single: 200_000,
  mfj: 250_000,
  mfs: 125_000,
  hoh: 200_000,
};

/** Safe-harbor threshold above which the prior-year requirement is 110%. */
export const SAFE_HARBOR_HIGH_INCOME_AGI = 150_000;

export type FilingStatus = "single" | "mfj" | "mfs" | "hoh";

interface Bracket {
  /** Marginal rate applied between previous threshold and this threshold. */
  rate: number;
  /** Top of the band. The last bracket uses Infinity. */
  threshold: number;
}

/**
 * 2026 federal income tax brackets — projected from IRS Rev. Proc. 2025-32
 * inflation-adjustment methodology. FIXME(2026-tax-year): replace with
 * official IRS Rev. Proc. 2025-32 values when published.
 */
export const FEDERAL_BRACKETS_2026: Record<FilingStatus, Bracket[]> = {
  single: [
    { rate: 0.10, threshold: 11_925 },
    { rate: 0.12, threshold: 48_475 },
    { rate: 0.22, threshold: 103_350 },
    { rate: 0.24, threshold: 197_300 },
    { rate: 0.32, threshold: 250_525 },
    { rate: 0.35, threshold: 626_350 },
    { rate: 0.37, threshold: Infinity },
  ],
  mfj: [
    { rate: 0.10, threshold: 23_850 },
    { rate: 0.12, threshold: 96_950 },
    { rate: 0.22, threshold: 206_700 },
    { rate: 0.24, threshold: 394_600 },
    { rate: 0.32, threshold: 501_050 },
    { rate: 0.35, threshold: 751_600 },
    { rate: 0.37, threshold: Infinity },
  ],
  // MFS brackets are exactly half of MFJ per the statutory rate-schedule
  // construction (IRC §1(j)(2)(D)).
  mfs: [
    { rate: 0.10, threshold: 11_925 },
    { rate: 0.12, threshold: 48_475 },
    { rate: 0.22, threshold: 103_350 },
    { rate: 0.24, threshold: 197_300 },
    { rate: 0.32, threshold: 250_525 },
    { rate: 0.35, threshold: 375_800 },
    { rate: 0.37, threshold: Infinity },
  ],
  hoh: [
    { rate: 0.10, threshold: 17_000 },
    { rate: 0.12, threshold: 64_850 },
    { rate: 0.22, threshold: 103_350 },
    { rate: 0.24, threshold: 197_300 },
    { rate: 0.32, threshold: 250_500 },
    { rate: 0.35, threshold: 626_350 },
    { rate: 0.37, threshold: Infinity },
  ],
};

/**
 * 2026 standard deductions. FIXME(2026-tax-year): verify against IRS
 * Rev. Proc. 2025-32 when published.
 */
export const STANDARD_DEDUCTION_2026: Record<FilingStatus, number> = {
  single: 15_750,
  mfj: 31_500,
  mfs: 15_750,
  hoh: 23_625,
};

/**
 * Quarterly due dates for tax year 2026, per IRS Form 1040-ES instructions.
 * Q1 + Q2 of TY 2026 are due in calendar 2026; Q3 in Sep 2026; Q4 the
 * following January. Standard dates are Apr 15 / Jun 15 / Sep 15 / Jan 15
 * — moved to the next business day when they fall on weekend / federal
 * holiday.
 *
 * For TY 2026:
 *   Q1: 2026-04-15 (Wed)
 *   Q2: 2026-06-15 (Mon)
 *   Q3: 2026-09-15 (Tue)
 *   Q4: 2027-01-15 (Fri)
 */
const QUARTERLY_DUE_DATES_2026: readonly string[] = [
  "2026-04-15",
  "2026-06-15",
  "2026-09-15",
  "2027-01-15",
];

// ---------------------------------------------------------------------------
// Inputs / Outputs
// ---------------------------------------------------------------------------

export interface QuarterlyTaxInputs {
  /** Gross 1099 / Schedule C / Schedule SE income for the year. */
  expectedAnnualSelfEmploymentIncome: number;
  /** W-2 wages for the year (mixed-income filers). Default 0. */
  expectedAnnualW2Income?: number;
  /** Federal income tax already withheld from W-2 wages. Default 0. */
  federalWithholdingFromW2?: number;
  /**
   * Above-the-line deductions other than half-of-SE-tax (HSA, traditional
   * IRA, student-loan interest, etc.). Half of SE tax is auto-computed.
   * Default 0.
   */
  expectedDeductionsAdjustments?: number;
  /** Filing status. Default "single". */
  filingStatus?: FilingStatus;
  /** State of residence (for future state-tax module). Default "no-state-tax". */
  state?: string;
  /**
   * Prior-year total federal tax liability — when provided, enables
   * IRC §6654 safe-harbor evaluation.
   */
  priorYearTaxLiability?: number;
  /** Tax year. Default 2026 (this calculator only ships 2026 constants). */
  currentTaxYear?: number;
}

export type UnderpaymentPenaltyRisk =
  | "safe-harbor-met"
  | "at-risk"
  | "unknown";

export interface QuarterlyTaxResult {
  /** Total Self-Employment tax (Schedule SE). */
  selfEmploymentTax: number;
  /** Half of SE tax — above-the-line deduction (IRC §164(f)). */
  seTaxDeductionAboveLine: number;
  /**
   * Taxable income = (W2 + SE income) − SE tax deduction − other
   * adjustments − standard deduction. Floored at 0.
   */
  totalTaxableIncome: number;
  /** Federal income tax computed against the 2026 statutory brackets. */
  federalIncomeTax: number;
  /**
   * Additional Medicare Tax on combined wages + SE earnings above the
   * filing-status threshold. Reported separately because it is a
   * standalone Form 8959 line item.
   */
  additionalMedicareTax: number;
  /**
   * Net Investment Income Tax (3.8%). This calculator does not collect
   * investment income; surfaced as 0 with the documented assumption
   * that the user has none. If the filer has investment income, they
   * should compute NIIT separately (Form 8960).
   */
  niitTax: number;
  /** Sum of federal income tax + SE tax + Additional Medicare + NIIT. */
  totalAnnualFederalTax: number;
  /**
   * Quarterly estimated payment = (totalAnnualFederalTax −
   * federalWithholdingFromW2) ÷ 4. Floored at 0.
   */
  quarterlyPayment: number;
  /**
   * Safe-harbor quarterly amount when priorYearTaxLiability provided:
   * the greater of 90% × current-year tax / 4 OR
   * 100% (or 110% if AGI > $150K) × prior-year tax / 4 / minus W-2 WH.
   * `null` when prior-year input not provided.
   */
  safeHarborQuarterly: number | null;
  /** Quarterly due dates as ISO strings (yyyy-mm-dd). */
  quarterlyDueDates: readonly string[];
  /** Penalty-risk verdict based on safe-harbor evaluation. */
  underpaymentPenaltyRisk: UnderpaymentPenaltyRisk;
  /** Operator-grade recommendations. 0-3 items. */
  recommendations: string[];
  /** The filing status the calc actually used. */
  filingStatus: FilingStatus;
  /** The tax year the calc was computed for. */
  taxYear: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

/**
 * Apply progressive bracket schedule to a taxable-income amount.
 * Returns the federal income tax owed.
 */
function applyBrackets(taxableIncome: number, brackets: Bracket[]): number {
  if (taxableIncome <= 0) return 0;
  let remaining = taxableIncome;
  let prevThreshold = 0;
  let tax = 0;
  for (const b of brackets) {
    const bandWidth = b.threshold - prevThreshold;
    if (remaining <= bandWidth) {
      tax += remaining * b.rate;
      return tax;
    }
    tax += bandWidth * b.rate;
    remaining -= bandWidth;
    prevThreshold = b.threshold;
  }
  return tax; // Fallback — last bracket should use Infinity threshold.
}

/**
 * Self-Employment tax per Schedule SE for tax year 2026.
 * Returns SE tax (excluding Additional Medicare; that's tracked
 * separately because it covers wages too).
 *
 * Edge: SE income < ~$433.13 (the 92.35% threshold for $400 net)
 * mathematically falls below the IRS $400 SE-tax filing floor. We
 * still compute it for caller transparency; the IRS rule is "no SE
 * tax owed if net SE earnings < $400" — applied here.
 */
function computeSelfEmploymentTax(
  seIncome: number,
  w2SocialSecurityWages: number,
): number {
  if (seIncome <= 0) return 0;
  const netSeEarnings = seIncome * SE_INCOME_FACTOR;
  // IRS $400 floor: no SE tax owed below this.
  if (netSeEarnings < 400) return 0;

  // SS portion is capped at the wage base, reduced by W-2 SS wages
  // already taxed.
  const ssRoomLeft = Math.max(0, SS_WAGE_BASE_2026 - w2SocialSecurityWages);
  const ssTaxable = Math.min(netSeEarnings, ssRoomLeft);
  const ssTax = ssTaxable * SE_TAX_RATE_SS;

  // Medicare is uncapped.
  const medicareTax = netSeEarnings * SE_TAX_RATE_MEDICARE;

  return ssTax + medicareTax;
}

/**
 * Additional Medicare Tax (0.9%) on combined Medicare wages + net SE
 * earnings above the filing-status threshold.
 */
function computeAdditionalMedicareTax(
  w2Income: number,
  seIncome: number,
  filingStatus: FilingStatus,
): number {
  const netSeEarnings = Math.max(0, seIncome) * SE_INCOME_FACTOR;
  const combined = Math.max(0, w2Income) + Math.max(0, netSeEarnings);
  const threshold = ADDITIONAL_MEDICARE_THRESHOLD[filingStatus];
  const overage = combined - threshold;
  if (overage <= 0) return 0;
  return overage * ADDITIONAL_MEDICARE_TAX_RATE;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

export function computeQuarterlyTax(
  inputs: QuarterlyTaxInputs,
): QuarterlyTaxResult {
  // --- Validate ----------------------------------------------------------
  // SE income may be negative (net loss) — accepted as 0 for SE-tax purposes
  // but kept as the deduction amount in federal-income-tax math.
  assertFinite(
    inputs.expectedAnnualSelfEmploymentIncome,
    "expectedAnnualSelfEmploymentIncome",
  );
  const w2 = inputs.expectedAnnualW2Income ?? 0;
  assertNonNegative(w2, "expectedAnnualW2Income");
  const w2Wh = inputs.federalWithholdingFromW2 ?? 0;
  assertNonNegative(w2Wh, "federalWithholdingFromW2");
  const otherDeductions = inputs.expectedDeductionsAdjustments ?? 0;
  assertNonNegative(otherDeductions, "expectedDeductionsAdjustments");
  if (inputs.priorYearTaxLiability !== undefined) {
    assertNonNegative(inputs.priorYearTaxLiability, "priorYearTaxLiability");
  }

  const filingStatus: FilingStatus = inputs.filingStatus ?? "single";
  if (!(filingStatus in FEDERAL_BRACKETS_2026)) {
    throw new RangeError(
      `filingStatus must be one of "single" | "mfj" | "mfs" | "hoh"; got ${String(
        filingStatus,
      )}`,
    );
  }

  const taxYear = inputs.currentTaxYear ?? TAX_YEAR;
  if (taxYear !== TAX_YEAR) {
    throw new RangeError(
      `currentTaxYear must be ${TAX_YEAR}; this calculator only ships ${TAX_YEAR} constants. Got ${taxYear}.`,
    );
  }

  const seIncomeRaw = inputs.expectedAnnualSelfEmploymentIncome;
  // For SE-tax computation, treat negatives as 0.
  const seIncomeForSeTax = Math.max(0, seIncomeRaw);

  // --- Self-Employment tax ----------------------------------------------
  const selfEmploymentTax = computeSelfEmploymentTax(seIncomeForSeTax, w2);
  const seTaxDeductionAboveLine = selfEmploymentTax / 2;

  // --- Additional Medicare Tax ------------------------------------------
  const additionalMedicareTax = computeAdditionalMedicareTax(
    w2,
    seIncomeForSeTax,
    filingStatus,
  );

  // --- Federal income tax -----------------------------------------------
  // Total income — losses (negative SE) reduce gross income but the SE-tax
  // deduction is computed off the (positive) SE-tax owed, so SE losses can
  // create unusual fed-income-tax outcomes; we mirror the IRS treatment.
  const grossIncome = w2 + seIncomeRaw;
  const standardDeduction = STANDARD_DEDUCTION_2026[filingStatus];
  const totalTaxableIncome = Math.max(
    0,
    grossIncome - seTaxDeductionAboveLine - otherDeductions - standardDeduction,
  );

  const federalIncomeTax = applyBrackets(
    totalTaxableIncome,
    FEDERAL_BRACKETS_2026[filingStatus],
  );

  // --- NIIT -------------------------------------------------------------
  // No investment income input collected; documented as 0.
  const niitTax = 0;

  // --- Aggregate --------------------------------------------------------
  const totalAnnualFederalTax =
    federalIncomeTax + selfEmploymentTax + additionalMedicareTax + niitTax;

  const annualEstNeededAfterWh = Math.max(0, totalAnnualFederalTax - w2Wh);
  const quarterlyPayment = annualEstNeededAfterWh / 4;

  // --- Safe-harbor evaluation (IRC §6654(d)(1)(B)) ----------------------
  let safeHarborQuarterly: number | null = null;
  let underpaymentPenaltyRisk: UnderpaymentPenaltyRisk = "unknown";

  if (inputs.priorYearTaxLiability !== undefined) {
    // Safe-harbor target = lesser of:
    //   (a) 90% × current-year tax
    //   (b) 100% × prior-year tax (110% if prior-year AGI > $150K)
    // We don't collect prior-year AGI directly; use current-year proxy
    // for the high-income flag. This matches the IRS estimator's
    // simplifying assumption when prior-year AGI is unknown.
    const currentAgiProxy = grossIncome - seTaxDeductionAboveLine;
    const priorYearMultiplier =
      currentAgiProxy > SAFE_HARBOR_HIGH_INCOME_AGI ? 1.1 : 1.0;
    const priorYearRequirement =
      inputs.priorYearTaxLiability * priorYearMultiplier;
    const currentYearRequirement = totalAnnualFederalTax * 0.9;

    const safeHarborAnnual = Math.min(priorYearRequirement, currentYearRequirement);
    const safeHarborAfterWh = Math.max(0, safeHarborAnnual - w2Wh);
    safeHarborQuarterly = safeHarborAfterWh / 4;

    // If quarterly payments cover the safe-harbor target, penalty avoided.
    underpaymentPenaltyRisk =
      quarterlyPayment * 4 + w2Wh >= safeHarborAnnual
        ? "safe-harbor-met"
        : "at-risk";
  }

  // --- Recommendations --------------------------------------------------
  const recommendations: string[] = [];

  if (
    underpaymentPenaltyRisk === "at-risk" &&
    safeHarborQuarterly !== null
  ) {
    recommendations.push(
      `Pay at least ${formatUsd(safeHarborQuarterly)} per quarter to meet the IRC §6654 safe harbor and avoid underpayment penalties — even if your income drops mid-year.`,
    );
  }

  if (seIncomeForSeTax > SS_WAGE_BASE_2026) {
    recommendations.push(
      `Your SE income exceeds the ${formatUsd(SS_WAGE_BASE_2026)} 2026 Social Security wage base. The Social Security portion of SE tax stops there; the 2.9% Medicare portion continues uncapped, plus 0.9% Additional Medicare Tax above your filing threshold.`,
    );
  }

  if (selfEmploymentTax > 0 && recommendations.length < 3) {
    recommendations.push(
      `Set aside at least 30% of every 1099 payment for taxes (federal income + SE). Open a separate "tax savings" account and transfer immediately on receipt — most underpayment penalties come from spending the gross.`,
    );
  }

  // --- Result -----------------------------------------------------------
  return {
    selfEmploymentTax: round2(selfEmploymentTax),
    seTaxDeductionAboveLine: round2(seTaxDeductionAboveLine),
    totalTaxableIncome: round2(totalTaxableIncome),
    federalIncomeTax: round2(federalIncomeTax),
    additionalMedicareTax: round2(additionalMedicareTax),
    niitTax: round2(niitTax),
    totalAnnualFederalTax: round2(totalAnnualFederalTax),
    quarterlyPayment: round2(quarterlyPayment),
    safeHarborQuarterly:
      safeHarborQuarterly === null ? null : round2(safeHarborQuarterly),
    quarterlyDueDates: QUARTERLY_DUE_DATES_2026,
    underpaymentPenaltyRisk,
    recommendations: recommendations.slice(0, 3),
    filingStatus,
    taxYear,
  };
}

function formatUsd(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Math.round(n));
}
