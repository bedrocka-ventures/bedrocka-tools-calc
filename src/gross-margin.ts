/**
 * Gross margin calculator.
 *
 * Core formulas (basic managerial accounting; see Garrison/Noreen/Brewer
 * Managerial Accounting Ch. 1, FASB ASC 606 for revenue recognition,
 * and the Damodaran NYU Stern industry-margin dataset for benchmarks):
 *
 *   Gross Profit       = Revenue − COGS
 *   Gross Margin %     = Gross Profit ÷ Revenue          ← "margin"
 *   Markup %           = Gross Profit ÷ COGS             ← "markup"
 *
 * Margin and markup are NOT the same number. A 50% margin equals a 100%
 * markup. A 25% margin equals a 33.33% markup. Confusing the two is the
 * single most common pricing error in small business — the calculator
 * surfaces both explicitly and never lets the page show one without the
 * other.
 *
 * Reverse mode (target margin → required price), given target margin M
 * (decimal) and per-unit cost C:
 *
 *   Required Price = C / (1 − M)
 *
 * This calculator supports three input modes:
 *   1. Direct        — pass `revenue` and `cogs`
 *   2. Per-unit      — pass `pricePerUnit` and `costPerUnit` (and optional
 *                      `unitsSold` to roll up to dollar totals)
 *   3. Target margin — pass `costPerUnit` and `targetMarginPercent` (0–99);
 *                      we solve for the required price.
 *
 * Pricing-tier classification is intentionally generic. Margin is heavily
 * industry-dependent (SaaS in the 70s is normal; restaurants in the 70s
 * is exceptional; construction at 70% likely indicates miscoded COGS).
 * The optional `industry` parameter pulls a typical range from the built-in
 * preset table so the UI can display industry context next to the result.
 *
 * References:
 *   - Garrison, Noreen, Brewer — Managerial Accounting (17th ed.) Ch. 1
 *   - FASB ASC 606 — Revenue from Contracts with Customers
 *     https://asc.fasb.org/606
 *   - Damodaran, NYU Stern — Margin by Sector (US)
 *     https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/margin.html
 *   - SBA Small Business Resource Guide
 *     https://www.sba.gov/business-guide
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export type GrossMarginIndustry =
  | "saas"
  | "ecommerce"
  | "restaurants"
  | "professional-services"
  | "manufacturing"
  | "wholesale"
  | "retail"
  | "construction";

export interface GrossMarginIndustryContext {
  /** Stable identifier matching the input. */
  industry: GrossMarginIndustry;
  /** Human-readable label, e.g. "SaaS". */
  label: string;
  /** Lower bound of the typical gross-margin band (decimal). */
  lowPct: number;
  /** Upper bound of the typical gross-margin band (decimal). */
  highPct: number;
  /** One-line note about how the metric behaves in this industry. */
  note: string;
}

const INDUSTRY_PRESETS: Record<GrossMarginIndustry, GrossMarginIndustryContext> = {
  saas: {
    industry: "saas",
    label: "SaaS",
    lowPct: 0.7,
    highPct: 0.85,
    note:
      "Typical SaaS gross margin runs 70–85%. COGS is mostly hosting, payment processing, and per-seat third-party costs.",
  },
  ecommerce: {
    industry: "ecommerce",
    label: "E-commerce",
    lowPct: 0.25,
    highPct: 0.45,
    note:
      "E-commerce physical goods typically run 25–45% gross margin after product cost, freight-in, and payment processing.",
  },
  restaurants: {
    industry: "restaurants",
    label: "Restaurants",
    lowPct: 0.6,
    highPct: 0.7,
    note:
      "Restaurants run 60–70% gross margin on food cost specifically; operating margin is much lower after labor and rent.",
  },
  "professional-services": {
    industry: "professional-services",
    label: "Professional services / consulting",
    lowPct: 0.3,
    highPct: 0.5,
    note:
      "Professional services typically run 30–50% gross margin; direct delivery labor is the primary cost of revenue.",
  },
  manufacturing: {
    industry: "manufacturing",
    label: "Manufacturing",
    lowPct: 0.25,
    highPct: 0.35,
    note:
      "Manufacturing typically lands 25–35% gross margin, depending on input-cost volatility and product complexity.",
  },
  wholesale: {
    industry: "wholesale",
    label: "Wholesale distribution",
    lowPct: 0.15,
    highPct: 0.3,
    note:
      "Wholesale distribution runs 15–30% gross margin — the model is volume and turn, not unit margin.",
  },
  retail: {
    industry: "retail",
    label: "Retail (general)",
    lowPct: 0.3,
    highPct: 0.45,
    note:
      "General retail runs 30–45% gross margin, with grocery on the low end and specialty/apparel on the high end.",
  },
  construction: {
    industry: "construction",
    label: "Construction",
    lowPct: 0.15,
    highPct: 0.25,
    note:
      "Construction runs 15–25% gross margin; subcontractor pass-through and materials dominate cost of revenue.",
  },
};

export type GrossMarginInputs =
  | {
      mode: "direct";
      revenue: number;
      cogs: number;
      industry?: GrossMarginIndustry | null;
    }
  | {
      mode: "per-unit";
      pricePerUnit: number;
      costPerUnit: number;
      /** Optional — if provided, output dollar totals are scaled by this. */
      unitsSold?: number;
      industry?: GrossMarginIndustry | null;
    }
  | {
      mode: "target-margin";
      costPerUnit: number;
      /** Target gross margin as a percentage, 0–99 (e.g. 60 = 60%). */
      targetMarginPercent: number;
      industry?: GrossMarginIndustry | null;
    };

export type GrossMarginPricingTier =
  | "premium"
  | "standard"
  | "competitive"
  | "thin"
  | "loss-leading"
  | "zero"
  | "negative";

export type GrossMarginInputMode = "direct" | "per-unit" | "target-margin";

export interface GrossMarginResult {
  mode: GrossMarginInputMode;
  /** Total revenue in dollars (per unit × units in per-unit mode; required price × 1 in target mode). */
  revenue: number;
  /** Total COGS in dollars. */
  cogs: number;
  /** Revenue − COGS, in dollars. */
  grossProfit: number;
  /** Gross profit ÷ revenue, decimal (e.g. 0.6 = 60%). */
  grossMarginPct: number;
  /**
   * Gross profit ÷ COGS, decimal (e.g. 1.0 = 100% markup).
   * Infinity when COGS is 0 (selling pure profit; flagged separately).
   */
  markupPct: number;
  /** The price at which margin = 0, i.e. cost itself (per-unit mode) or COGS (direct mode). */
  breakEvenPriceForCost: number;
  /** Industry-relative classification — couch with industry context. */
  pricingTier: GrossMarginPricingTier;
  /** Industry context object when `industry` was passed; otherwise null. */
  industryContext: GrossMarginIndustryContext | null;
  /**
   * In target-margin mode, the price required to hit the target margin.
   * Null in other modes.
   */
  requiredPrice: number | null;
  /** True when COGS is exactly 0 — margin = 100%, markup is Infinity. */
  zeroCogs: boolean;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function classifyPricingTier(marginPct: number): GrossMarginPricingTier {
  if (!Number.isFinite(marginPct)) {
    return marginPct > 0 ? "premium" : "negative";
  }
  if (marginPct < 0) return "negative";
  if (marginPct === 0) return "zero";
  if (marginPct < 0.05) return "loss-leading";
  if (marginPct < 0.2) return "thin";
  if (marginPct < 0.4) return "competitive";
  if (marginPct < 0.6) return "standard";
  return "premium";
}

function getIndustryContext(
  industry: GrossMarginIndustry | null | undefined,
): GrossMarginIndustryContext | null {
  if (!industry) return null;
  return INDUSTRY_PRESETS[industry] ?? null;
}

/**
 * Convenience: convert a gross margin (decimal) to its equivalent markup
 * (decimal). Margin 0.5 → markup 1.0; margin 0.25 → markup 0.3333...
 * Throws RangeError if margin >= 1 (the markup is then infinite/undefined).
 */
export function marginToMarkup(marginDecimal: number): number {
  assertFinite(marginDecimal, "marginDecimal");
  if (marginDecimal >= 1) {
    throw new RangeError(
      `marginDecimal must be < 1 (i.e. < 100%); got ${marginDecimal}`,
    );
  }
  return marginDecimal / (1 - marginDecimal);
}

/**
 * Convenience: convert a markup (decimal) to its equivalent gross margin
 * (decimal). Markup 1.0 → margin 0.5; markup 0.3333 → margin 0.25.
 */
export function markupToMargin(markupDecimal: number): number {
  assertFinite(markupDecimal, "markupDecimal");
  if (markupDecimal <= -1) {
    throw new RangeError(
      `markupDecimal must be > -1; got ${markupDecimal}`,
    );
  }
  return markupDecimal / (1 + markupDecimal);
}

export function computeGrossMargin(inputs: GrossMarginInputs): GrossMarginResult {
  const industryContext = getIndustryContext(inputs.industry);

  if (inputs.mode === "direct") {
    const { revenue, cogs } = inputs;
    assertNonNegative(revenue, "revenue");
    assertNonNegative(cogs, "cogs");
    if (revenue === 0) {
      // Avoid divide-by-zero when computing margin %.
      throw new RangeError(
        "revenue must be > 0 in direct mode (margin is undefined when revenue is 0)",
      );
    }

    const grossProfit = revenue - cogs;
    const grossMarginPct = grossProfit / revenue;
    const zeroCogs = cogs === 0;
    const markupPct = zeroCogs ? Infinity : grossProfit / cogs;
    const breakEvenPriceForCost = cogs;

    return {
      mode: "direct",
      revenue: round2(revenue),
      cogs: round2(cogs),
      grossProfit: round2(grossProfit),
      grossMarginPct: round4(grossMarginPct),
      markupPct: Number.isFinite(markupPct) ? round4(markupPct) : markupPct,
      breakEvenPriceForCost: round2(breakEvenPriceForCost),
      pricingTier: classifyPricingTier(grossMarginPct),
      industryContext,
      requiredPrice: null,
      zeroCogs,
    };
  }

  if (inputs.mode === "per-unit") {
    const { pricePerUnit, costPerUnit, unitsSold } = inputs;
    assertPositive(pricePerUnit, "pricePerUnit");
    assertNonNegative(costPerUnit, "costPerUnit");
    if (unitsSold !== undefined) {
      assertNonNegative(unitsSold, "unitsSold");
    }

    const units = unitsSold ?? 1;
    const revenue = pricePerUnit * units;
    const cogs = costPerUnit * units;
    const grossProfit = revenue - cogs;
    // Margin & markup are unit-level concepts; identical at any quantity.
    const grossMarginPct = (pricePerUnit - costPerUnit) / pricePerUnit;
    const zeroCogs = costPerUnit === 0;
    const markupPct = zeroCogs
      ? Infinity
      : (pricePerUnit - costPerUnit) / costPerUnit;
    const breakEvenPriceForCost = costPerUnit;

    return {
      mode: "per-unit",
      revenue: round2(revenue),
      cogs: round2(cogs),
      grossProfit: round2(grossProfit),
      grossMarginPct: round4(grossMarginPct),
      markupPct: Number.isFinite(markupPct) ? round4(markupPct) : markupPct,
      breakEvenPriceForCost: round2(breakEvenPriceForCost),
      pricingTier: classifyPricingTier(grossMarginPct),
      industryContext,
      requiredPrice: null,
      zeroCogs,
    };
  }

  // target-margin
  const { costPerUnit, targetMarginPercent } = inputs;
  assertNonNegative(costPerUnit, "costPerUnit");
  assertFinite(targetMarginPercent, "targetMarginPercent");
  if (targetMarginPercent < 0 || targetMarginPercent >= 100) {
    throw new RangeError(
      `targetMarginPercent must be 0 ≤ x < 100; got ${targetMarginPercent}`,
    );
  }

  const targetMarginDecimal = targetMarginPercent / 100;
  // Required Price = Cost / (1 − Margin). When margin = 0, price = cost.
  const requiredPrice =
    targetMarginDecimal === 0 ? costPerUnit : costPerUnit / (1 - targetMarginDecimal);
  const grossProfit = requiredPrice - costPerUnit;
  const grossMarginPct = targetMarginDecimal;
  const zeroCogs = costPerUnit === 0;
  const markupPct = zeroCogs ? Infinity : grossProfit / costPerUnit;
  const breakEvenPriceForCost = costPerUnit;

  return {
    mode: "target-margin",
    revenue: round2(requiredPrice),
    cogs: round2(costPerUnit),
    grossProfit: round2(grossProfit),
    grossMarginPct: round4(grossMarginPct),
    markupPct: Number.isFinite(markupPct) ? round4(markupPct) : markupPct,
    breakEvenPriceForCost: round2(breakEvenPriceForCost),
    pricingTier: classifyPricingTier(grossMarginPct),
    industryContext,
    requiredPrice: round2(requiredPrice),
    zeroCogs,
  };
}
