/**
 * Renovation Project Budget Builder — line-item budget with contingency + band.
 *
 * Builds a complete renovation budget from a small set of user inputs. It is a
 * PURE-MATH estimator: it sums the categories you give it (base construction,
 * general-contractor markup, permits, design fees, temporary housing, other
 * soft costs, and a contingency reserve) into a single total, then puts a
 * symmetric uncertainty band around that total for a low / high range. It is
 * NOT a quote, NOT a make/model lookup, and NOT regional cost data — every
 * dollar comes from inputs you control.
 *
 * The math, in summary:
 *
 *   baseConstruction = squareFootage × costPerSqFt
 *   gcMarkup         = baseConstruction × (gcMarkupPct / 100)
 *   tempHousing      = tempHousingMonthly × tempHousingMonths
 *   contingency      = (baseConstruction + gcMarkup) × (contingencyPct / 100)
 *
 *   total            = baseConstruction
 *                    + gcMarkup
 *                    + permits
 *                    + designFees
 *                    + tempHousing
 *                    + otherSoftCosts
 *                    + contingency
 *
 *   low              = total × (1 − bandPct / 100)
 *   high             = total × (1 + bandPct / 100)
 *   costPerSqFtAllIn = total / squareFootage
 *
 * Detail:
 *
 *   1. Base construction is the labor + materials estimate for the work itself,
 *      expressed as a $/sqft figure the user picks for their project type and
 *      finish tier. This is the largest line and the one with the widest real-
 *      world range.
 *
 *   2. The GC markup is applied ONLY to base construction — it represents what
 *      a general contractor charges for coordinating subcontractors, project
 *      management, warranty, and risk. Set gcMarkupPct = 0 to model the owner-
 *      builder ("DIY GC") approach where you hire subs directly.
 *
 *   3. Soft costs (permits, design fees, temporary housing, "other") are the
 *      categories contractor bids routinely EXCLUDE. They are entered as flat
 *      dollar amounts (or, for housing, a monthly rate × a month count) and
 *      added on top — they are deliberately NOT marked up by the GC, because a
 *      GC does not coordinate your architect or your hotel bill.
 *
 *   4. Contingency is a reserve for unknown conditions discovered mid-project
 *      (asbestos, lead paint, knob-and-tube, rot, inadequate framing). It is
 *      applied to base construction + GC markup — the parts of the budget where
 *      surprises actually surface — and not to the soft costs you already know.
 *
 *   5. The band reflects estimate UNCERTAINTY, not a second contingency. A ±20%
 *      band on the total acknowledges that until bids come back the whole figure
 *      is a planning estimate, not a contract price.
 *
 * On the defaults: gcMarkupPct = 18, contingencyPct = 15, and bandPct = 20 are
 * TYPICAL PLANNING RANGES — exposed as user-overridable inputs, NOT asserted
 * facts about your project. The base costPerSqFt is always a user input with no
 * hardcoded "fact" default. Real renovation costs vary enormously by project
 * type, finish tier, home age, region, and market cycle. Typical published
 * ranges: GC markup commonly 15–25%; contingency commonly 10–15% for a known
 * post-1980 home and 15–30% for older / gut / historic work.
 *
 * Sources (used as dated context, not as a per-project quote):
 *   - Remodeling Magazine — Cost vs. Value Report (annual remodel cost &
 *     resale-value research by project type and region):
 *       https://www.remodeling.hw.net/cost-vs-value/
 *   - NAHB (National Association of Home Builders) — Construction Cost Survey
 *     (cost breakdowns and builder economics):
 *       https://www.nahb.org/research/housing-economics
 *   - RSMeans (Gordian) — Construction Cost Data (the unit-cost database
 *     estimators and GCs use to build line-item budgets):
 *       https://www.gordian.com/rsmeans/
 *
 * Disclaimer: this calculator is educational. It does not appraise a specific
 * project or guarantee a contract price. Get 3 itemized bids against the same
 * detailed scope and treat this builder as the planning baseline you check them
 * against.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface RenovationBudgetInputs {
  /** Square footage affected by the renovation. Must be > 0. */
  squareFootage: number;
  /**
   * Base construction cost per square foot (labor + materials for the work
   * itself), chosen by the user for their project type and finish tier. Must
   * be > 0. There is intentionally no default — this is always a user input,
   * never a hardcoded fact.
   */
  costPerSqFt: number;
  /**
   * General-contractor markup applied to base construction, in percent.
   * Optional; defaults to 18 — a typical planning figure, not a fact. Set to 0
   * for the owner-builder ("DIY GC") approach. Range [0, 50].
   */
  gcMarkupPct?: number;
  /** Permits and inspection fees, in dollars. Optional; defaults to 0. >= 0. */
  permitsCost?: number;
  /** Architectural / design fees, in dollars. Optional; defaults to 0. >= 0. */
  designFees?: number;
  /**
   * Temporary-housing rate per month, in dollars, while the home is
   * uninhabitable. Optional; defaults to 0. >= 0.
   */
  tempHousingMonthly?: number;
  /**
   * Number of months of temporary housing. Optional; defaults to 0. Integer
   * >= 0.
   */
  tempHousingMonths?: number;
  /**
   * Other soft costs (landscaping restoration, cleaning, furniture, move
   * costs, utility connection fees), in dollars. Optional; defaults to 0. >= 0.
   */
  otherSoftCosts?: number;
  /**
   * Contingency reserve, in percent, applied to base construction + GC markup.
   * Optional; defaults to 15 — a typical planning figure, not a fact. Range
   * [0, 50].
   */
  contingencyPct?: number;
  /**
   * Symmetric ± estimate-uncertainty band, in percent, applied to the total
   * for a low / high range. Optional; defaults to 20. Range [0, 100].
   */
  bandPct?: number;
}

export interface RenovationBudgetLineItem {
  /** Human-readable category label. */
  label: string;
  /** Dollar amount for this category (2 dp). */
  amount: number;
}

export interface RenovationBudgetResult {
  /** squareFootage × costPerSqFt. */
  baseConstruction: number;
  /** baseConstruction × gcMarkupPct / 100. */
  gcMarkup: number;
  /** Permits and inspection fees passed through. */
  permits: number;
  /** Design / architectural fees passed through. */
  designFees: number;
  /** tempHousingMonthly × tempHousingMonths. */
  tempHousing: number;
  /** Other soft costs passed through. */
  otherSoftCosts: number;
  /** (baseConstruction + gcMarkup) × contingencyPct / 100. */
  contingency: number;
  /** Ordered breakdown of every category above (only non-implicit categories). */
  lineItems: RenovationBudgetLineItem[];
  /** Sum of all line items. */
  total: number;
  /** total × (1 − bandPct / 100). */
  low: number;
  /** total × (1 + bandPct / 100). */
  high: number;
  /** total / squareFootage. */
  costPerSqFtAllIn: number;
}

/** Typical planning default for general-contractor markup (percent). */
export const DEFAULT_GC_MARKUP_PCT = 18;
/** Typical planning default for the contingency reserve (percent). */
export const DEFAULT_RENO_CONTINGENCY_PCT = 15;
/** Default symmetric ± estimate-uncertainty band (percent). */
export const DEFAULT_RENO_BAND_PCT = 20;

const MAX_MARKUP_PCT = 50;
const MAX_CONTINGENCY_PCT = 50;
const MAX_BAND_PCT = 100;

export function computeRenovationBudget(
  inputs: RenovationBudgetInputs,
): RenovationBudgetResult {
  const {
    squareFootage,
    costPerSqFt,
    gcMarkupPct = DEFAULT_GC_MARKUP_PCT,
    permitsCost = 0,
    designFees = 0,
    tempHousingMonthly = 0,
    tempHousingMonths = 0,
    otherSoftCosts = 0,
    contingencyPct = DEFAULT_RENO_CONTINGENCY_PCT,
    bandPct = DEFAULT_RENO_BAND_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(squareFootage, "squareFootage");
  assertPositive(costPerSqFt, "costPerSqFt");

  assertFinite(gcMarkupPct, "gcMarkupPct");
  if (gcMarkupPct < 0 || gcMarkupPct > MAX_MARKUP_PCT) {
    throw new RangeError(
      `gcMarkupPct must be between 0 and ${MAX_MARKUP_PCT}; got ${gcMarkupPct}`,
    );
  }

  assertNonNegative(permitsCost, "permitsCost");
  assertNonNegative(designFees, "designFees");
  assertNonNegative(tempHousingMonthly, "tempHousingMonthly");

  assertFinite(tempHousingMonths, "tempHousingMonths");
  if (!Number.isInteger(tempHousingMonths) || tempHousingMonths < 0) {
    throw new RangeError(
      `tempHousingMonths must be a non-negative integer; got ${tempHousingMonths}`,
    );
  }

  assertNonNegative(otherSoftCosts, "otherSoftCosts");

  assertFinite(contingencyPct, "contingencyPct");
  if (contingencyPct < 0 || contingencyPct > MAX_CONTINGENCY_PCT) {
    throw new RangeError(
      `contingencyPct must be between 0 and ${MAX_CONTINGENCY_PCT}; got ${contingencyPct}`,
    );
  }

  assertFinite(bandPct, "bandPct");
  if (bandPct < 0 || bandPct > MAX_BAND_PCT) {
    throw new RangeError(`bandPct must be between 0 and ${MAX_BAND_PCT}; got ${bandPct}`);
  }

  // --- Build (all math on unrounded values, round only at the end) -------
  const baseConstruction = squareFootage * costPerSqFt;
  const gcMarkup = baseConstruction * (gcMarkupPct / 100);
  const tempHousing = tempHousingMonthly * tempHousingMonths;
  const contingency = (baseConstruction + gcMarkup) * (contingencyPct / 100);

  const total =
    baseConstruction +
    gcMarkup +
    permitsCost +
    designFees +
    tempHousing +
    otherSoftCosts +
    contingency;

  const low = total * (1 - bandPct / 100);
  const high = total * (1 + bandPct / 100);
  const costPerSqFtAllIn = total / squareFootage;

  // --- Ordered line-item breakdown ---------------------------------------
  const lineItems: RenovationBudgetLineItem[] = [
    { label: "Base construction", amount: round2(baseConstruction) },
    { label: "General-contractor markup", amount: round2(gcMarkup) },
    { label: "Permits & inspections", amount: round2(permitsCost) },
    { label: "Design & architectural fees", amount: round2(designFees) },
    { label: "Temporary housing", amount: round2(tempHousing) },
    { label: "Other soft costs", amount: round2(otherSoftCosts) },
    { label: "Contingency reserve", amount: round2(contingency) },
  ];

  return {
    baseConstruction: round2(baseConstruction),
    gcMarkup: round2(gcMarkup),
    permits: round2(permitsCost),
    designFees: round2(designFees),
    tempHousing: round2(tempHousing),
    otherSoftCosts: round2(otherSoftCosts),
    contingency: round2(contingency),
    lineItems,
    total: round2(total),
    low: round2(low),
    high: round2(high),
    costPerSqFtAllIn: round2(costPerSqFtAllIn),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
