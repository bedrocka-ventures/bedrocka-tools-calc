/**
 * State Business Grant ROI calculator — expected-value decision model for a
 * single grant application.
 *
 * State business grants range from $5,000 micro-grants to $500,000+ economic-
 * development awards, but the headline award is not the return. A grant has a
 * real, up-front cost (the hours spent preparing the application, plus any grant-
 * writer fees or filing costs), it is won only some of the time (a probability
 * you estimate, since most programs don't publish award rates), it is usually
 * TAXABLE income to the business, and it often carries an ongoing compliance and
 * reporting burden long after the award lands. This is a PURE-MATH estimator: it
 * turns those inputs into an expected net value, an expected value per hour of
 * effort, an ROI percentage, and the break-even win probability at which the
 * whole effort is worth zero. It is not a prediction that you will win any
 * particular grant, and it does not look up real award rates or tax rates.
 *
 * The math, in one line:
 *
 *   expected net value
 *     = afterTaxGrantValue × (awardProbability / 100) − totalApplicationCost
 *
 * Detail:
 *
 *   1. After-tax grant value. Grants are GENERALLY taxable income to a business
 *      under IRC §61 ("gross income means all income from whatever source
 *      derived") unless a specific statutory exclusion applies — so the value
 *      that actually reaches your bottom line is the award net of tax:
 *        afterTaxGrantValue = grantAmount × (1 − (taxable ? taxRatePct / 100 : 0))
 *      The `taxable` toggle and `taxRatePct` are both user inputs; if you have a
 *      specific exclusion, switch taxable off (or confirm with a tax pro).
 *
 *   2. Total application cost. The full cost of pursuing the grant is the time
 *      to prepare the application valued at your opportunity cost, plus any
 *      direct out-of-pocket costs (grant-writer fees, filing fees, financial-
 *      statement prep), plus the ongoing compliance / reporting burden across the
 *      years it lasts — a cost most people ignore entirely:
 *        totalApplicationCost
 *          = applicationHours × hourlyValue
 *          + directApplicationCosts
 *          + complianceHoursPerYear × complianceYears × hourlyValue
 *
 *   3. Expected net value. Scale the after-tax award by your estimated chance of
 *      winning, then subtract the cost (which you pay whether or not you win):
 *        expectedNetValue
 *          = afterTaxGrantValue × (awardProbability / 100) − totalApplicationCost
 *
 *   4. Expected value per hour. The expected after-tax award divided by the total
 *      hours invested (application + ongoing compliance), so you can compare the
 *      grant against any other use of those hours:
 *        expectedValuePerHour
 *          = (afterTaxGrantValue × awardProbability / 100)
 *            / (applicationHours + complianceHoursPerYear × complianceYears)
 *
 *   5. ROI. Expected net value as a percentage of the cost you put in:
 *        roiPct = expectedNetValue / totalApplicationCost × 100
 *
 *   6. Break-even probability. The win probability at which expected net value is
 *      exactly zero — i.e. the minimum chance of winning that justifies the
 *      effort:
 *        breakEvenProbabilityPct = totalApplicationCost / afterTaxGrantValue × 100
 *      The raw value is reported. If it exceeds 100, no probability makes the
 *      effort worthwhile — the cost is larger than the entire after-tax award, so
 *      it is "never worth it at any probability."
 *
 *   7. Decision. The grant is worth pursuing when its expected net value is
 *      positive:
 *        worthPursuing = expectedNetValue > 0
 *
 * On the inputs: every dollar amount, rate, and probability is a USER INPUT.
 * There are no baked-in award rates, tax rates, or geo factors — award rates are
 * rarely published and tax treatment depends on entity type and jurisdiction. The
 * default tax rate of 21% is the federal corporate rate as a STARTING POINT, not
 * an assertion about your situation; override it for your effective combined
 * federal + state rate or pass-through treatment.
 *
 * Sources (used as framing context, not as a per-grant quote):
 *   - SBA.gov — Small Business Grants Overview (program landscape):
 *       https://www.sba.gov/funding-programs/grants
 *   - Grants.gov — Federal and State Grant Opportunities:
 *       https://www.grants.gov/
 *   - 2 CFR Part 200 — Uniform Guidance (post-award compliance obligations):
 *       https://www.ecfr.gov/current/title-2/subtitle-A/chapter-II/part-200
 *   - IRS — gross income includes grants unless excluded (IRC §61):
 *       https://www.irs.gov/
 *
 * Disclaimer: this calculator is an estimate, not tax or legal advice. Grants
 * are generally taxable business income; probabilities are your own estimates,
 * and the compliance burden depends on the program. Verify the award amount,
 * tax treatment, and reporting obligations with the grant program and a tax
 * professional before relying on the result.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface StateGrantRoiInputs {
  /** Gross grant award if won, in dollars. Must be > 0. */
  grantAmount: number;
  /** Estimated chance of winning, in percent (0–100). A user estimate. */
  awardProbabilityPct: number;
  /** Hours to prepare the application. Must be > 0. */
  applicationHours: number;
  /** Your opportunity cost per hour, in dollars. Must be >= 0. */
  hourlyValue: number;
  /**
   * Direct out-of-pocket costs (grant-writer fees, filing costs), in dollars.
   * Optional; defaults to 0. Must be >= 0.
   */
  directApplicationCosts?: number;
  /**
   * Ongoing reporting / compliance burden in hours per year after the award.
   * Optional; defaults to 0. Must be >= 0.
   */
  complianceHoursPerYear?: number;
  /**
   * Number of years the compliance burden lasts. Integer >= 0. Optional;
   * defaults to 1.
   */
  complianceYears?: number;
  /**
   * Whether the grant is taxable income. Optional; defaults to true — most
   * business grants are taxable under IRC §61 unless a specific exclusion
   * applies.
   */
  taxable?: boolean;
  /**
   * Tax rate applied to the grant when taxable, in percent (0–50). Optional;
   * defaults to 21 (the federal corporate rate, as a starting point — override
   * for your effective combined rate).
   */
  taxRatePct?: number;
}

export interface StateGrantRoiResult {
  /** Award net of tax: grantAmount × (1 − (taxable ? taxRatePct/100 : 0)). */
  afterTaxGrantValue: number;
  /**
   * Full cost of pursuing the grant: application hours valued at your hourly
   * rate + direct costs + the ongoing compliance burden valued at the same rate.
   */
  totalApplicationCost: number;
  /** afterTaxGrantValue × probability − totalApplicationCost. May be negative. */
  expectedNetValue: number;
  /**
   * Expected after-tax award per hour of total effort (application + compliance):
   * (afterTaxGrantValue × probability) / total hours.
   */
  expectedValuePerHour: number;
  /** expectedNetValue / totalApplicationCost × 100. May be negative. */
  roiPct: number;
  /**
   * Win probability (percent) at which expectedNetValue = 0. Raw value: may
   * exceed 100, which means the effort is never worth it at any probability.
   */
  breakEvenProbabilityPct: number;
  /** True when expectedNetValue > 0. */
  worthPursuing: boolean;
}

/**
 * Default tax rate applied to a taxable grant (percent). The federal corporate
 * rate as a starting point — NOT a fact about your situation. User-overridable.
 */
export const DEFAULT_GRANT_TAX_RATE_PCT = 21;

const MAX_TAX_RATE_PCT = 50;

export function computeStateGrantRoi(inputs: StateGrantRoiInputs): StateGrantRoiResult {
  const {
    grantAmount,
    awardProbabilityPct,
    applicationHours,
    hourlyValue,
    directApplicationCosts = 0,
    complianceHoursPerYear = 0,
    complianceYears = 1,
    taxable = true,
    taxRatePct = DEFAULT_GRANT_TAX_RATE_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(grantAmount, "grantAmount");

  assertFinite(awardProbabilityPct, "awardProbabilityPct");
  if (awardProbabilityPct < 0 || awardProbabilityPct > 100) {
    throw new RangeError(
      `awardProbabilityPct must be between 0 and 100; got ${awardProbabilityPct}`,
    );
  }

  assertPositive(applicationHours, "applicationHours");
  assertNonNegative(hourlyValue, "hourlyValue");
  assertNonNegative(directApplicationCosts, "directApplicationCosts");
  assertNonNegative(complianceHoursPerYear, "complianceHoursPerYear");

  assertFinite(complianceYears, "complianceYears");
  if (!Number.isInteger(complianceYears) || complianceYears < 0) {
    throw new RangeError(
      `complianceYears must be an integer >= 0; got ${complianceYears}`,
    );
  }

  if (typeof taxable !== "boolean") {
    throw new TypeError(`taxable must be a boolean; got ${String(taxable)}`);
  }

  assertFinite(taxRatePct, "taxRatePct");
  if (taxRatePct < 0 || taxRatePct > MAX_TAX_RATE_PCT) {
    throw new RangeError(
      `taxRatePct must be between 0 and ${MAX_TAX_RATE_PCT}; got ${taxRatePct}`,
    );
  }

  // --- The math ----------------------------------------------------------
  const effectiveTaxRate = taxable ? taxRatePct / 100 : 0;
  const afterTaxGrantValue = grantAmount * (1 - effectiveTaxRate);

  const complianceHours = complianceHoursPerYear * complianceYears;
  const totalHours = applicationHours + complianceHours;

  const totalApplicationCost =
    applicationHours * hourlyValue + directApplicationCosts + complianceHours * hourlyValue;

  const probability = awardProbabilityPct / 100;
  const expectedAfterTaxAward = afterTaxGrantValue * probability;

  const expectedNetValue = expectedAfterTaxAward - totalApplicationCost;

  // totalHours >= applicationHours > 0, so this is always finite.
  const expectedValuePerHour = expectedAfterTaxAward / totalHours;

  // afterTaxGrantValue > 0 whenever grantAmount > 0 and tax < 100% (capped at
  // 50%), so the break-even is always finite.
  const breakEvenProbabilityPct = (totalApplicationCost / afterTaxGrantValue) * 100;

  // totalApplicationCost can be 0 (zero hourly value + zero direct + zero
  // compliance). Guard the division so ROI is reported as 0 rather than NaN /
  // Infinity in that edge case.
  const roiPct = totalApplicationCost > 0 ? (expectedNetValue / totalApplicationCost) * 100 : 0;

  const worthPursuing = expectedNetValue > 0;

  return {
    afterTaxGrantValue: round2(afterTaxGrantValue),
    totalApplicationCost: round2(totalApplicationCost),
    expectedNetValue: round2(expectedNetValue),
    expectedValuePerHour: round2(expectedValuePerHour),
    roiPct: round2(roiPct),
    breakEvenProbabilityPct: round2(breakEvenProbabilityPct),
    worthPursuing,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents / hundredths (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
