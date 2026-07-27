/**
 * Roth Conversion Tax Impact estimator — federal (+ optional flat state) tax
 * cost of converting traditional IRA dollars to a Roth IRA in a single year.
 *
 * A Roth conversion is taxed as ORDINARY INCOME in the year of the conversion
 * (IRC §408A(d)(3)(A)(i)). This engine therefore takes the user's existing
 * ordinary taxable income, stacks the taxable portion of the conversion on top
 * of it, and reports the *incremental* tax the conversion causes — the
 * difference between the tax on (income + conversion) and the tax on income
 * alone. That incremental figure is what a conversion actually costs; the
 * average rate across the whole conversion is almost always lower than the
 * marginal rate on its last dollar, and the marginal rate is the number that
 * matters for "should I convert more or stop here?" decisions.
 *
 * The math, in one line:
 *
 *   federal tax on conversion = taxOn(income + taxableConversion) − taxOn(income)
 *
 * Detail:
 *
 *   1. taxableConversion = conversionAmount × taxableConversionFraction.
 *      The fraction (default 1.0 = fully taxable) comes from the pro-rata rule
 *      (IRC §408(d)(2)) when the IRA holds after-tax basis — see the companion
 *      Backdoor Roth Pro-Rata calculator. For a fully pre-tax IRA it is 1.0.
 *
 *   2. taxOn(income, brackets) is a standard progressive-bracket sum: each
 *      bracket taxes only the portion of income that falls inside its band
 *      (between the prior bracket's upper bound and this bracket's upper bound)
 *      at that bracket's rate. The last bracket has an open top (`upTo: null`).
 *
 *   3. The conversion's *marginal* rate is the rate of the bracket that the
 *      last dollar of (income + taxableConversion) lands in.
 *
 *   4. bracketSpans decompose the conversion: starting from `income`, each
 *      span records how many conversion dollars fall in each successive bracket
 *      and the tax on that slice. The spans always sum back to taxableConversion
 *      (dollars) and to federalTaxOnConversion (tax). This drives the
 *      "bracket-fill" visualization on the page.
 *
 *   5. State tax is a SIMPLE FLAT marginal overlay: taxableConversion ×
 *      stateTaxRatePct / 100. Real state treatment of conversions varies widely
 *      (conformity, graduated schedules, retirement-income exclusions); this is
 *      a single user-supplied flat rate, not a per-state model.
 *
 * On the brackets: FEDERAL_BRACKETS_2026_SINGLE / _MFJ are a DOCUMENTED,
 * YEAR-STAMPED constant the user can override. They use the seven TCJA rates
 * (10/12/22/24/32/35/37 — retained under OBBBA rather than sunsetting) with the
 * published 2025 IRS inflation-adjusted thresholds (Rev. Proc. 2024-40) as the
 * concrete baseline. Bracket *thresholds index annually* — VERIFY CURRENT-YEAR
 * IRS FIGURES before relying on the dollar amounts. The user can pass a custom
 * `brackets` array to model any year or any rate schedule.
 *
 * Scope / what this is NOT (simplified ordinary-income estimator):
 *   - Models ordinary-income tax on the conversion only. It does NOT model
 *     NIIT (3.8% net investment income tax), AMT, the 0.9% Additional Medicare
 *     Tax, capital-gains stacking, credits, phaseouts, the standard/itemized
 *     deduction, or IRMAA Medicare surcharges. "Taxable income" must already be
 *     net of deductions — it is the number the brackets apply to directly.
 *   - It is a single-year snapshot, not a multi-year conversion-ladder model.
 *
 * Sources (used as dated context, not as personalized tax advice):
 *   - IRC §408A — Roth IRAs (conversion taxed as ordinary income):
 *       https://www.law.cornell.edu/uscode/text/26/408A
 *   - IRC §86 — taxation of Social Security benefits (interacts with MAGI):
 *       https://www.law.cornell.edu/uscode/text/26/86
 *   - IRS Publication 590-B — Distributions from IRAs:
 *       https://www.irs.gov/publications/p590b
 *   - IRC §1 — Tax imposed (the rate schedule):
 *       https://www.law.cornell.edu/uscode/text/26/1
 *   - IRS Rev. Proc. 2024-40 — 2025 inflation-adjusted bracket thresholds
 *     (used here as the documented baseline; thresholds index annually):
 *       https://www.irs.gov/newsroom
 *
 * Disclaimer: this is an ESTIMATOR, not tax advice. A Roth conversion has
 * irreversible tax consequences. Consult a CPA or Enrolled Agent before
 * executing any conversion.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export type RothFilingStatus = "single" | "mfj";

/**
 * One progressive tax bracket.
 *   - rate:  marginal rate as a decimal (e.g. 0.22 for 22%).
 *   - upTo:  the UPPER bound of taxable income for this bracket (the band runs
 *            from the previous bracket's upTo to this one's). `null` marks the
 *            top, open-ended bracket.
 */
export interface TaxBracket {
  rate: number;
  upTo: number | null;
}

export interface RothConversionTaxInputs {
  /** Existing ordinary taxable income BEFORE the conversion. Must be >= 0. */
  currentTaxableIncome: number;
  /** Amount being converted from a traditional IRA to a Roth IRA. Must be > 0. */
  conversionAmount: number;
  /**
   * Taxable fraction of the conversion (0..1). Default 1.0 (fully taxable).
   * Comes from the Backdoor Roth Pro-Rata calc when the IRA holds after-tax
   * basis (IRC §408(d)(2)).
   */
  taxableConversionFraction?: number;
  /** Filing status — selects the default federal bracket schedule. */
  filingStatus: RothFilingStatus;
  /**
   * Flat state marginal tax rate on the conversion, in percent (0..15).
   * Default 0. A single flat rate, NOT a per-state graduated model.
   */
  stateTaxRatePct?: number;
  /**
   * Override federal bracket schedule. Default: the documented year-stamped
   * schedule for `filingStatus`. Brackets must be ascending by `upTo` with
   * exactly one open-ended (`upTo: null`) top bracket.
   */
  brackets?: TaxBracket[];
}

/** One slice of the conversion as it fills successive brackets. */
export interface BracketSpan {
  /** Marginal rate of this bracket (decimal). */
  rate: number;
  /** Dollars of the conversion that fall inside this bracket. */
  amountInBracket: number;
  /** Tax on that slice (amountInBracket × rate). */
  taxInBracket: number;
}

export interface RothConversionTaxResult {
  /** conversionAmount × taxableConversionFraction. */
  taxableConversion: number;
  /** taxOn(income + taxableConversion) − taxOn(income). */
  federalTaxOnConversion: number;
  /** Rate of the top bracket the last conversion dollar lands in (percent). */
  marginalRatePct: number;
  /** federalTaxOnConversion / taxableConversion × 100. */
  effectiveFederalRatePct: number;
  /** taxableConversion × stateTaxRatePct / 100. */
  stateTax: number;
  /** federalTaxOnConversion + stateTax. */
  totalTax: number;
  /** totalTax / taxableConversion × 100. */
  totalEffectiveRatePct: number;
  /** currentTaxableIncome + taxableConversion. */
  afterConversionTaxableIncome: number;
  /** Per-bracket fill of the conversion, in ascending bracket order. */
  bracketSpans: BracketSpan[];
}

// ---------------------------------------------------------------------------
// Documented, year-stamped federal bracket schedules
// ---------------------------------------------------------------------------

/**
 * Year stamp for the bundled federal bracket schedules below. The seven TCJA
 * rates are retained under OBBBA; the dollar thresholds are the published 2025
 * IRS inflation-adjusted figures (Rev. Proc. 2024-40) used as a concrete,
 * documented baseline. Thresholds index annually — VERIFY CURRENT-YEAR IRS
 * FIGURES before relying on the dollar amounts, or pass a custom `brackets`.
 */
export const FEDERAL_BRACKETS_YEAR = 2025;

/**
 * Documented federal ordinary-income brackets — SINGLE filer, baseline year
 * {@link FEDERAL_BRACKETS_YEAR}. Rates 10/12/22/24/32/35/37 (TCJA, retained
 * under OBBBA). Thresholds = IRS Rev. Proc. 2024-40. VERIFY CURRENT-YEAR FIGURES;
 * thresholds index annually.
 */
export const FEDERAL_BRACKETS_2026_SINGLE: TaxBracket[] = [
  { rate: 0.1, upTo: 11_925 },
  { rate: 0.12, upTo: 48_475 },
  { rate: 0.22, upTo: 103_350 },
  { rate: 0.24, upTo: 197_300 },
  { rate: 0.32, upTo: 250_525 },
  { rate: 0.35, upTo: 626_350 },
  { rate: 0.37, upTo: null },
];

/**
 * Documented federal ordinary-income brackets — MARRIED FILING JOINTLY, baseline
 * year {@link FEDERAL_BRACKETS_YEAR}. Rates 10/12/22/24/32/35/37 (TCJA, retained
 * under OBBBA). Thresholds = IRS Rev. Proc. 2024-40. VERIFY CURRENT-YEAR FIGURES;
 * thresholds index annually.
 */
export const FEDERAL_BRACKETS_2026_MFJ: TaxBracket[] = [
  { rate: 0.1, upTo: 23_850 },
  { rate: 0.12, upTo: 96_950 },
  { rate: 0.22, upTo: 206_700 },
  { rate: 0.24, upTo: 394_600 },
  { rate: 0.32, upTo: 501_050 },
  { rate: 0.35, upTo: 751_600 },
  { rate: 0.37, upTo: null },
];

const MAX_STATE_RATE_PCT = 15;

// ---------------------------------------------------------------------------
// Core math
// ---------------------------------------------------------------------------

/**
 * Progressive (marginal) tax on `income` using `brackets`.
 *
 * Each bracket taxes only the slice of income that falls inside its band — from
 * the prior bracket's upper bound to this bracket's `upTo` — at that bracket's
 * `rate`. The final bracket (`upTo: null`) taxes everything above the prior
 * bound. Income at or below 0 owes 0.
 *
 * Example (single, baseline thresholds), income = $60,000:
 *   10% × 11,925                 = 1,192.50
 *   12% × (48,475 − 11,925)      = 4,386.00
 *   22% × (60,000 − 48,475)      = 2,535.50
 *   total                        = 8,114.00
 */
export function taxOn(income: number, brackets: TaxBracket[]): number {
  if (income <= 0) return 0;
  let tax = 0;
  let lowerBound = 0;
  for (const bracket of brackets) {
    const upper = bracket.upTo ?? Infinity;
    if (income <= lowerBound) break;
    const slice = Math.min(income, upper) - lowerBound;
    if (slice > 0) tax += slice * bracket.rate;
    lowerBound = upper;
  }
  return tax;
}

/** The marginal rate (decimal) that applies to the last dollar of `income`. */
function marginalRateAt(income: number, brackets: TaxBracket[]): number {
  // The bracket whose band contains `income`: the first bracket whose upper
  // bound is >= income (the open-ended top bracket has upper = Infinity).
  for (const bracket of brackets) {
    const upper = bracket.upTo ?? Infinity;
    if (income <= upper) return bracket.rate;
  }
  // Unreachable when the schedule has an open-ended top bracket.
  return brackets[brackets.length - 1]?.rate ?? 0;
}

/**
 * Decompose the conversion into the brackets it fills, starting from `income`.
 * The slices always sum to (afterIncome − income) dollars and to
 * taxOn(afterIncome) − taxOn(income) in tax.
 */
function buildBracketSpans(
  income: number,
  afterIncome: number,
  brackets: TaxBracket[],
): BracketSpan[] {
  const spans: BracketSpan[] = [];
  if (afterIncome <= income) return spans;

  let lowerBound = 0;
  for (const bracket of brackets) {
    const upper = bracket.upTo ?? Infinity;
    // The conversion occupies the income range (income, afterIncome]. The slice
    // of THIS bracket the conversion fills is the overlap of (income, afterIncome]
    // with this bracket's band (lowerBound, upper].
    const sliceStart = Math.max(income, lowerBound);
    const sliceEnd = Math.min(afterIncome, upper);
    const amountInBracket = sliceEnd - sliceStart;
    if (amountInBracket > 0) {
      spans.push({
        rate: bracket.rate,
        amountInBracket: round2(amountInBracket),
        taxInBracket: round2(amountInBracket * bracket.rate),
      });
    }
    lowerBound = upper;
    if (lowerBound >= afterIncome) break;
  }
  return spans;
}

function defaultBrackets(filingStatus: RothFilingStatus): TaxBracket[] {
  return filingStatus === "mfj"
    ? FEDERAL_BRACKETS_2026_MFJ
    : FEDERAL_BRACKETS_2026_SINGLE;
}

function validateBrackets(brackets: TaxBracket[]): void {
  if (!Array.isArray(brackets) || brackets.length === 0) {
    throw new RangeError("brackets must be a non-empty array");
  }
  let prevUpper = 0;
  let sawOpenTop = false;
  brackets.forEach((b, i) => {
    assertFinite(b.rate, `brackets[${i}].rate`);
    if (b.rate < 0 || b.rate > 1) {
      throw new RangeError(
        `brackets[${i}].rate must be a decimal between 0 and 1; got ${b.rate}`,
      );
    }
    if (b.upTo === null) {
      sawOpenTop = true;
      if (i !== brackets.length - 1) {
        throw new RangeError(
          "only the final bracket may have upTo: null (open-ended top bracket)",
        );
      }
    } else {
      assertPositive(b.upTo, `brackets[${i}].upTo`);
      if (b.upTo <= prevUpper) {
        throw new RangeError(
          `brackets must be ascending by upTo; brackets[${i}].upTo (${b.upTo}) <= previous (${prevUpper})`,
        );
      }
      prevUpper = b.upTo;
    }
  });
  if (!sawOpenTop) {
    throw new RangeError(
      "the final bracket must be open-ended (upTo: null) so income above the top threshold is taxed",
    );
  }
}

export function computeRothConversionTax(
  inputs: RothConversionTaxInputs,
): RothConversionTaxResult {
  const {
    currentTaxableIncome,
    conversionAmount,
    taxableConversionFraction = 1.0,
    filingStatus,
    stateTaxRatePct = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(currentTaxableIncome, "currentTaxableIncome");
  assertPositive(conversionAmount, "conversionAmount");

  assertFinite(taxableConversionFraction, "taxableConversionFraction");
  if (taxableConversionFraction < 0 || taxableConversionFraction > 1) {
    throw new RangeError(
      `taxableConversionFraction must be between 0 and 1; got ${taxableConversionFraction}`,
    );
  }

  if (filingStatus !== "single" && filingStatus !== "mfj") {
    throw new RangeError(
      `filingStatus must be "single" or "mfj"; got ${String(filingStatus)}`,
    );
  }

  assertFinite(stateTaxRatePct, "stateTaxRatePct");
  if (stateTaxRatePct < 0 || stateTaxRatePct > MAX_STATE_RATE_PCT) {
    throw new RangeError(
      `stateTaxRatePct must be between 0 and ${MAX_STATE_RATE_PCT}; got ${stateTaxRatePct}`,
    );
  }

  const brackets = inputs.brackets ?? defaultBrackets(filingStatus);
  validateBrackets(brackets);

  // --- Taxable conversion ------------------------------------------------
  const taxableConversion = conversionAmount * taxableConversionFraction;
  const afterConversionTaxableIncome = currentTaxableIncome + taxableConversion;

  // --- Incremental federal tax on the conversion -------------------------
  const taxBefore = taxOn(currentTaxableIncome, brackets);
  const taxAfter = taxOn(afterConversionTaxableIncome, brackets);
  const federalTaxOnConversion = taxAfter - taxBefore;

  // --- Marginal + effective rates ---------------------------------------
  const marginalRatePct = marginalRateAt(afterConversionTaxableIncome, brackets) * 100;
  const effectiveFederalRatePct =
    taxableConversion > 0 ? (federalTaxOnConversion / taxableConversion) * 100 : 0;

  // --- State overlay -----------------------------------------------------
  const stateTax = taxableConversion * (stateTaxRatePct / 100);

  // --- Totals ------------------------------------------------------------
  const totalTax = federalTaxOnConversion + stateTax;
  const totalEffectiveRatePct =
    taxableConversion > 0 ? (totalTax / taxableConversion) * 100 : 0;

  // --- Bracket fill ------------------------------------------------------
  const bracketSpans = buildBracketSpans(
    currentTaxableIncome,
    afterConversionTaxableIncome,
    brackets,
  );

  return {
    taxableConversion: round2(taxableConversion),
    federalTaxOnConversion: round2(federalTaxOnConversion),
    marginalRatePct: round2(marginalRatePct),
    effectiveFederalRatePct: round2(effectiveFederalRatePct),
    stateTax: round2(stateTax),
    totalTax: round2(totalTax),
    totalEffectiveRatePct: round2(totalEffectiveRatePct),
    afterConversionTaxableIncome: round2(afterConversionTaxableIncome),
    bracketSpans,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
