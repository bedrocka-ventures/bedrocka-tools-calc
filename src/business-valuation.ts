/**
 * Business valuation across the three textbook methods, run on the same
 * inputs and presented side-by-side. The point of the calculator isn't any
 * single method's number — it's the spread between them. SaaS multiples can
 * imply 10x revenue while DCF on the same projections shows 3x; both are
 * mathematically correct, and the spread IS the insight an M&A negotiation
 * has to span.
 *
 * v1 implements:
 *   1. DCF (Discounted Cash Flow) — explicit projection period + Gordon
 *      growth terminal value, after-tax operating cash flow, single discount
 *      rate. The standard McKinsey "Valuation" framing.
 *   2. Comparable Multiples — revenue and EBITDA multiples drawn from a
 *      built-in industry dataset (Damodaran NYU Stern + SaaS Capital + recent
 *      Pitchbook PE deal data). Caller can supply custom multiples.
 *   3. Comparable Transactions — caller supplies an array of recent comp
 *      deals (revenue + sale price); the calculator returns the median
 *      revenue-multiple ratio applied to the company's current revenue.
 *      Returns null when no comps are supplied.
 *
 * v1 explicitly does NOT model (TODO v2):
 *   - Sensitivity tables (DCF at multiple discount-rate scenarios)
 *   - Confidence/uncertainty bands on terminal value
 *   - Weighted blending across the three methods
 *   - Asset-based valuation (book value, liquidation value)
 *   - LBO / DCF-with-leverage modeling
 *   - Working-capital + capex adjustments inside the DCF (v1 uses operating
 *     margin × revenue × (1 − tax) as the cash-flow proxy; the rigorous
 *     formulation subtracts ΔNWC and capex from EBIT(1 − t))
 *
 * Sources (cited on the page):
 *   - Aswath Damodaran, NYU Stern — industry multiples database (annual
 *     refresh): https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html
 *   - SaaS Capital benchmarks (private SaaS multiples): https://www.saas-capital.com
 *   - Pitchbook PE deal data (cited by name; behind paywall): https://pitchbook.com
 *   - McKinsey, Koller / Goedhart / Wessels, Valuation: Measuring and Managing
 *     the Value of Companies (canonical DCF + multiples textbook).
 *   - Brad Feld + Jason Mendelson, Venture Deals (4th ed., Wiley) — for
 *     priced-round / SAFE valuation context.
 *
 * FIXME(annual-refresh): the INDUSTRY_MULTIPLES_2026 dataset is a snapshot of
 * 2026-Q1 medians for $5M–$50M revenue companies. Refresh annually against
 * Damodaran's January data drop + the most-recent SaaS Capital report. Track
 * the refresh in the methodology page.
 */

import { assertFinite } from "./types";

/**
 * Industry multiples — 2026 medians for $5M–$50M revenue companies.
 *
 * Sources synthesized:
 *   - Damodaran 2026-Q1 industry data (US private-company averages).
 *   - SaaS Capital 2025 Private SaaS Multiples report.
 *   - Pitchbook PE 2025 buyout data (median enterprise value / EBITDA).
 *
 * `null` for the `custom` industry signals that the caller MUST supply
 * `customRevenueMultiple` + `customEbitdaMultiple` instead.
 */
export const INDUSTRY_MULTIPLES_2026 = {
  saas_high_growth: { revenue: 8.0, ebitda: 35.0 },
  saas_mature: { revenue: 4.5, ebitda: 18.0 },
  ecommerce: { revenue: 1.5, ebitda: 8.0 },
  professional_services: { revenue: 1.2, ebitda: 6.0 },
  manufacturing: { revenue: 1.5, ebitda: 7.0 },
  marketplace: { revenue: 4.0, ebitda: 22.0 },
  real_estate_services: { revenue: 1.8, ebitda: 8.5 },
  consumer_brands: { revenue: 2.0, ebitda: 10.0 },
  fintech: { revenue: 5.5, ebitda: 25.0 },
  custom: { revenue: null, ebitda: null },
} as const;

export type BusinessValuationIndustry = keyof typeof INDUSTRY_MULTIPLES_2026;

export interface ComparableTransaction {
  /** Comp company's annual revenue at time of sale ($). */
  revenue: number;
  /** Comp company's actual sale price / enterprise value ($). */
  salePrice: number;
}

export interface BusinessValuationInputs {
  // ---- Current financials ---------------------------------------------------
  /** Current annual revenue ($). */
  currentRevenue: number;
  /**
   * Current EBITDA ($). May be negative for loss-making businesses, in which
   * case the EBITDA-multiple method returns 0 (loss-making businesses can't
   * be EBITDA-multipled).
   */
  currentEbitda: number;
  /**
   * Optional: current net income. v1 doesn't use this in the math; included
   * for output transparency / future tax-adjustment validation.
   */
  currentNetIncome?: number;

  // ---- Industry classification ---------------------------------------------
  industry: BusinessValuationIndustry;
  /** Required when industry === "custom". */
  customRevenueMultiple?: number;
  /** Required when industry === "custom". */
  customEbitdaMultiple?: number;

  // ---- DCF inputs -----------------------------------------------------------
  /** Number of years in the explicit projection (typically 5). */
  projectionYears: number;
  /** Annual revenue growth rate as a percentage (25 = 25%). */
  revenueGrowthRate: number;
  /** Operating margin as a percentage of revenue (20 = 20%). */
  operatingMargin: number;
  /** Total effective tax rate as a percentage (21 = 21%). */
  taxRate: number;
  /** Discount rate / WACC as a percentage (12 = 12%). */
  discountRate: number;
  /** Terminal growth rate as a percentage (3 = 3%, ~ long-run GDP). */
  terminalGrowthRate: number;

  // ---- Comparable transactions (optional) ----------------------------------
  /**
   * Optional array of comparable acquisitions / prior rounds. When provided,
   * the calculator computes the median sale-price-÷-revenue ratio across the
   * comps and applies it to currentRevenue. Pass an empty array or omit
   * entirely to skip this method.
   */
  comparableTransactions?: ComparableTransaction[];
}

export interface DcfBreakdown {
  /** Present value of each projection year's cash flow, ordered y1..yN. */
  yearByYearPv: number[];
  /** Present value of the terminal value (Gordon growth). */
  pvTerminal: number;
  /** Sum of yearByYearPv (excludes terminal). */
  sumPvCashflows: number;
}

export interface BusinessValuationResult {
  // Three method valuations
  dcfValuation: number;
  revenueMultipleValuation: number;
  ebitdaMultipleValuation: number;
  /** null when no comparable transactions supplied. */
  comparableTransactionsValuation: number | null;

  // Cross-method aggregates
  averageValuation: number;
  medianValuation: number;
  rangeLow: number;
  rangeHigh: number;
  /** (high − low) ÷ median, expressed as a decimal (0.4 = 40%). */
  spread: number;

  // DCF breakdown (for the chart)
  dcfBreakdown: DcfBreakdown;

  // Multiples actually used (so the page can show them)
  revenueMultipleUsed: number;
  ebitdaMultipleUsed: number;
  /** null when no comparable transactions supplied. */
  comparableTransactionsMultiple: number | null;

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

/** Median of a non-empty numeric array. Caller guarantees length > 0. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  if (n % 2 === 0) {
    // Both indices safely in range because n >= 2.
    return ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  }
  return sorted[mid] as number;
}

export function computeBusinessValuation(
  inputs: BusinessValuationInputs,
): BusinessValuationResult {
  // ---- Validate -----------------------------------------------------------
  assertFinite(inputs.currentRevenue, "currentRevenue");
  if (inputs.currentRevenue < 0) {
    throw new RangeError(
      `currentRevenue must be ≥ 0; got ${inputs.currentRevenue}`,
    );
  }
  assertFinite(inputs.currentEbitda, "currentEbitda");
  if (inputs.currentNetIncome !== undefined) {
    assertFinite(inputs.currentNetIncome, "currentNetIncome");
  }

  if (!(inputs.industry in INDUSTRY_MULTIPLES_2026)) {
    throw new RangeError(
      `industry must be one of ${Object.keys(INDUSTRY_MULTIPLES_2026).join(", ")}; got ${String(inputs.industry)}`,
    );
  }

  assertFinite(inputs.projectionYears, "projectionYears");
  if (inputs.projectionYears <= 0 || !Number.isInteger(inputs.projectionYears)) {
    throw new RangeError(
      `projectionYears must be a positive integer; got ${inputs.projectionYears}`,
    );
  }
  assertFinite(inputs.revenueGrowthRate, "revenueGrowthRate");
  assertFinite(inputs.operatingMargin, "operatingMargin");
  assertFinite(inputs.taxRate, "taxRate");
  if (inputs.taxRate < 0 || inputs.taxRate > 100) {
    throw new RangeError(
      `taxRate must be in [0, 100]; got ${inputs.taxRate}`,
    );
  }
  assertFinite(inputs.discountRate, "discountRate");
  assertFinite(inputs.terminalGrowthRate, "terminalGrowthRate");

  // Gordon-growth terminal value is undefined when discountRate ≤ growth.
  if (inputs.discountRate <= inputs.terminalGrowthRate) {
    throw new RangeError(
      `discountRate (${inputs.discountRate}%) must be > terminalGrowthRate (${inputs.terminalGrowthRate}%); the Gordon-growth terminal value is otherwise undefined.`,
    );
  }

  // ---- Resolve industry multiples ----------------------------------------
  let revenueMultipleUsed: number;
  let ebitdaMultipleUsed: number;

  if (inputs.industry === "custom") {
    if (
      inputs.customRevenueMultiple === undefined ||
      inputs.customEbitdaMultiple === undefined
    ) {
      throw new RangeError(
        `industry === "custom" requires both customRevenueMultiple and customEbitdaMultiple to be supplied.`,
      );
    }
    assertFinite(inputs.customRevenueMultiple, "customRevenueMultiple");
    assertFinite(inputs.customEbitdaMultiple, "customEbitdaMultiple");
    if (inputs.customRevenueMultiple < 0) {
      throw new RangeError(
        `customRevenueMultiple must be ≥ 0; got ${inputs.customRevenueMultiple}`,
      );
    }
    if (inputs.customEbitdaMultiple < 0) {
      throw new RangeError(
        `customEbitdaMultiple must be ≥ 0; got ${inputs.customEbitdaMultiple}`,
      );
    }
    revenueMultipleUsed = inputs.customRevenueMultiple;
    ebitdaMultipleUsed = inputs.customEbitdaMultiple;
  } else {
    const preset = INDUSTRY_MULTIPLES_2026[inputs.industry];
    // TS narrows preset.revenue to number for non-custom industries; assert
    // for safety (non-null because the preset table is curated).
    revenueMultipleUsed = preset.revenue as number;
    ebitdaMultipleUsed = preset.ebitda as number;
  }

  // ---- Method 1: DCF ------------------------------------------------------
  // For each projection year y in [1..N]:
  //   revenue_y    = currentRevenue × (1 + g)^y
  //   cashflow_y   = revenue_y × operatingMargin × (1 − tax)
  //   pv_y         = cashflow_y ÷ (1 + r)^y
  //
  // Terminal value (Gordon growth):
  //   tv           = cashflow_N × (1 + g_terminal) ÷ (r − g_terminal)
  //   pv_tv        = tv ÷ (1 + r)^N
  //
  // dcfValuation = Σ pv_y + pv_tv
  //
  // Note: this uses operating margin × revenue × (1 − tax) as the cash-flow
  // proxy. The rigorous "Free Cash Flow to the Firm" formulation also
  // subtracts ΔNWC and capex from EBIT(1 − t). v1 punts on those for
  // simplicity; v2 should expose them as inputs.
  const g = inputs.revenueGrowthRate / 100;
  const r = inputs.discountRate / 100;
  const gT = inputs.terminalGrowthRate / 100;
  const om = inputs.operatingMargin / 100;
  const t = inputs.taxRate / 100;

  const yearByYearPv: number[] = [];
  let lastCashflow = 0;

  for (let y = 1; y <= inputs.projectionYears; y++) {
    const revenueY = inputs.currentRevenue * Math.pow(1 + g, y);
    const cashflowY = revenueY * om * (1 - t);
    const pvY = cashflowY / Math.pow(1 + r, y);
    yearByYearPv.push(pvY);
    lastCashflow = cashflowY;
  }

  const sumPvCashflows = yearByYearPv.reduce((acc, v) => acc + v, 0);
  // Gordon growth terminal value, computed off the FINAL year's cash flow
  // grown by one terminal-rate year, then capitalized at (r − gT).
  const terminalCashflow = lastCashflow * (1 + gT);
  const terminalValue = terminalCashflow / (r - gT);
  const pvTerminal = terminalValue / Math.pow(1 + r, inputs.projectionYears);

  const dcfValuation = sumPvCashflows + pvTerminal;

  // ---- Method 2: Comparable Multiples ------------------------------------
  // revenueMultipleValuation = currentRevenue × industryRevenueMultiple
  // ebitdaMultipleValuation  = currentEbitda × industryEbitdaMultiple
  // Negative or zero EBITDA → method returns 0 (loss-making businesses can't
  // be EBITDA-multipled; the recommendation surfaces this).
  const revenueMultipleValuation = inputs.currentRevenue * revenueMultipleUsed;
  const ebitdaMultipleValuation =
    inputs.currentEbitda > 0
      ? inputs.currentEbitda * ebitdaMultipleUsed
      : 0;

  // ---- Method 3: Comparable Transactions ----------------------------------
  // Caller supplies an array of {revenue, salePrice}; we compute each comp's
  // sale-price-÷-revenue ratio, take the median, and apply to the company's
  // current revenue. Returns null when no comps supplied (NOT 0 — null
  // signals "method not used" so the median/average aggregates skip it).
  let comparableTransactionsMultiple: number | null = null;
  let comparableTransactionsValuation: number | null = null;

  if (
    inputs.comparableTransactions !== undefined &&
    inputs.comparableTransactions.length > 0
  ) {
    const ratios: number[] = [];
    for (const comp of inputs.comparableTransactions) {
      assertFinite(comp.revenue, "comparableTransactions[].revenue");
      assertFinite(comp.salePrice, "comparableTransactions[].salePrice");
      if (comp.revenue <= 0) {
        throw new RangeError(
          `comparableTransactions[].revenue must be > 0; got ${comp.revenue}`,
        );
      }
      if (comp.salePrice < 0) {
        throw new RangeError(
          `comparableTransactions[].salePrice must be ≥ 0; got ${comp.salePrice}`,
        );
      }
      ratios.push(comp.salePrice / comp.revenue);
    }
    comparableTransactionsMultiple = median(ratios);
    comparableTransactionsValuation =
      comparableTransactionsMultiple * inputs.currentRevenue;
  }

  // ---- Cross-method aggregates -------------------------------------------
  // Average + median + range over the methods that actually produced a
  // value. EBITDA method counts even when it's 0 (loss-making businesses
  // legitimately have $0 EBITDA-multiple value). Comparable transactions
  // ONLY counts when supplied (null skips).
  const usedValuations: number[] = [
    dcfValuation,
    revenueMultipleValuation,
    ebitdaMultipleValuation,
  ];
  if (comparableTransactionsValuation !== null) {
    usedValuations.push(comparableTransactionsValuation);
  }

  const averageValuation =
    usedValuations.reduce((acc, v) => acc + v, 0) / usedValuations.length;
  const medianValuation = median(usedValuations);
  const rangeLow = Math.min(...usedValuations);
  const rangeHigh = Math.max(...usedValuations);
  const spread =
    medianValuation === 0 ? 0 : (rangeHigh - rangeLow) / medianValuation;

  // ---- Recommendations ----------------------------------------------------
  const recommendations: string[] = [];

  if (inputs.currentEbitda <= 0) {
    recommendations.push(
      "EBITDA multiple is meaningless when current EBITDA is negative or near-zero — loss-making businesses can't be EBITDA-multipled. Lean on revenue multiple (for high-growth) or DCF (which can value a path to profitability) instead.",
    );
  }

  if (
    revenueMultipleValuation > 0 &&
    dcfValuation > 0 &&
    revenueMultipleValuation > 0 // guard
  ) {
    const dcfVsRevMultPct =
      ((revenueMultipleValuation - dcfValuation) / revenueMultipleValuation) *
      100;
    if (dcfVsRevMultPct > 20) {
      recommendations.push(
        `DCF valuation is ${Math.round(dcfVsRevMultPct)}% lower than revenue-multiple — typical for high-growth companies where multiples imply terminal optimism the DCF doesn't fully credit. Buyers will lean on DCF; sellers will lean on multiples. Plan for that gap in negotiation.`,
      );
    } else if (dcfVsRevMultPct < -20) {
      recommendations.push(
        `DCF valuation is ${Math.round(Math.abs(dcfVsRevMultPct))}% higher than revenue-multiple — your projected cash flows imply more value than peer multiples credit. Verify the growth + margin assumptions; the DCF may be optimistic relative to the comp set.`,
      );
    }
  }

  if (spread > 0.5 && medianValuation > 0) {
    recommendations.push(
      `Spread between methods is ${Math.round(spread * 100)}% of the median — the buyer/seller gap is real here. Expect long negotiations; the side picking the favorable method usually has to concede something elsewhere.`,
    );
  }

  if (g > 0.4 && r < 0.1) {
    recommendations.push(
      "DCF math is highly sensitive at growth > 40% and discount < 10% — small input changes swing valuation 30–50%. Stress-test by halving growth or adding 200bps to the discount rate before anchoring on a number.",
    );
  }

  // ---- Pack the result ---------------------------------------------------
  return {
    dcfValuation: round2(dcfValuation),
    revenueMultipleValuation: round2(revenueMultipleValuation),
    ebitdaMultipleValuation: round2(ebitdaMultipleValuation),
    comparableTransactionsValuation:
      comparableTransactionsValuation === null
        ? null
        : round2(comparableTransactionsValuation),
    averageValuation: round2(averageValuation),
    medianValuation: round2(medianValuation),
    rangeLow: round2(rangeLow),
    rangeHigh: round2(rangeHigh),
    spread: round4(spread),
    dcfBreakdown: {
      yearByYearPv: yearByYearPv.map((v) => round2(v)),
      pvTerminal: round2(pvTerminal),
      sumPvCashflows: round2(sumPvCashflows),
    },
    revenueMultipleUsed: round4(revenueMultipleUsed),
    ebitdaMultipleUsed: round4(ebitdaMultipleUsed),
    comparableTransactionsMultiple:
      comparableTransactionsMultiple === null
        ? null
        : round4(comparableTransactionsMultiple),
    recommendations: recommendations.slice(0, 3),
  };
}
