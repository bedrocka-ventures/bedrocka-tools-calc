/**
 * Customer-economics unit math: CAC, LTV, LTV:CAC ratio, CAC Payback Period,
 * NRR-adjusted LTV, and magic number.
 *
 * Sources:
 * - David Skok, "SaaS Metrics 2.0" (2017): https://www.forentrepreneurs.com/saas-metrics-2/
 *   The canonical operator framing for these metrics.
 * - Bessemer Venture Partners, State of the Cloud reports (annual):
 *   https://www.bvp.com/atlas/state-of-the-cloud
 *   Supplied the LTV:CAC ≥ 3 and CAC payback ≤ 12-18 month tier thresholds
 *   we use.
 * - Tomasz Tunguz, "The Magic Number" (2014): https://tomtunguz.com/magic-number/
 *   Original public framing of the metric.
 *
 * Why combined: these four metrics share inputs (gross margin, monthly
 * recurring revenue, churn, S&M spend), and operators evaluate them as a
 * system — LTV:CAC alone misleads if NRR is dropping; CAC payback alone
 * misleads if LTV is genuinely much higher. One calculator, full picture.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface CustomerEconomicsInputs {
  /**
   * Total customer acquisition cost — typically computed as
   * (S&M spend over period) ÷ (new customers acquired in period).
   * Caller can pass either the per-customer CAC directly OR the inputs
   * to derive it (salesAndMarketingSpend + newCustomersAcquired).
   * If both, per-customer takes precedence.
   */
  cacPerCustomer?: number;
  salesAndMarketingSpend?: number;
  newCustomersAcquired?: number;

  /**
   * Average Revenue Per Customer per month (ARPC, sometimes called ARPU
   * for B2C). For SaaS this is monthly subscription price for the
   * average customer; for e-commerce this is monthly gross revenue per
   * customer net of refunds.
   */
  arpcMonthly: number;

  /**
   * Gross margin as a decimal (0.75 = 75%). For pure SaaS this is
   * typically 0.70-0.85; for e-commerce 0.30-0.45; for marketplaces
   * 0.55-0.75. Hardware businesses much lower.
   */
  grossMargin: number;

  /**
   * Monthly customer churn rate as a decimal (0.05 = 5% monthly).
   * For B2B SaaS expect 0.005-0.02 (sub-2%); B2C SaaS 0.03-0.08;
   * SMB SaaS 0.02-0.05. If you only have annual churn, divide by ~12
   * (or use 1 - (1 - annual)^(1/12) for compounded precision).
   */
  monthlyChurnRate: number;

  /**
   * Net Revenue Retention as a decimal (1.10 = 110%). Optional. When
   * provided, computes NRR-adjusted LTV which captures expansion
   * revenue from existing customers. >1.0 means you have negative
   * net churn — the cohort grows in revenue even as customers
   * leave.
   */
  netRevenueRetention?: number;

  /**
   * For the magic number metric only: net new ARR added in the period
   * (annualized). Typically the most recent quarter's new ARR × 4.
   * Magic number = (net new ARR) ÷ (S&M spend in same period × 4).
   */
  netNewArrAnnualized?: number;

  /**
   * For the magic number: S&M spend in the trailing period
   * (e.g. quarterly). Typically passed alongside salesAndMarketingSpend
   * but may differ if you want to compute magic number on a different
   * window than CAC.
   */
  sAndMSpendForMagicNumber?: number;
}

export type LtvToCacTier = "world-class" | "healthy" | "marginal" | "concerning" | "broken";
export type PaybackTier = "world-class" | "healthy" | "marginal" | "concerning" | "broken";
export type MagicNumberTier =
  | "growth-mode" // > 0.75 — invest more in S&M, the unit economics work
  | "healthy" // 0.5 – 0.75
  | "marginal" // 0.25 – 0.5
  | "concerning"; // < 0.25 — S&M is not generating proportional ARR

export interface CustomerEconomicsResult {
  /** The fully-loaded CAC per customer the calculation actually used. */
  cac: number;
  /** Monthly customer-lifetime value (gross-margin-adjusted), undiscounted. */
  ltvMonthly: number;
  /** Implied customer lifetime in months given the churn rate (1/churn). */
  customerLifetimeMonths: number;
  /** LTV ÷ CAC ratio. The "is this sustainable" headline number. */
  ltvToCacRatio: number;
  ltvToCacTier: LtvToCacTier;
  /** Months until cumulative gross-margin contribution exceeds CAC. */
  cacPaybackMonths: number;
  paybackTier: PaybackTier;
  /** NRR-adjusted LTV when NRR provided, otherwise null. */
  ltvAdjustedForNrr: number | null;
  /** NRR-adjusted LTV:CAC when NRR provided, otherwise null. */
  ltvToCacRatioAdjustedForNrr: number | null;
  /** Tomasz Tunguz magic number when both inputs provided, otherwise null. */
  magicNumber: number | null;
  magicNumberTier: MagicNumberTier | null;
  /** Operator-context recommendations based on the result. 0-3 items. */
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

export function computeCustomerEconomics(
  inputs: CustomerEconomicsInputs,
): CustomerEconomicsResult {
  // --- Resolve CAC -------------------------------------------------------
  let cac: number;
  if (inputs.cacPerCustomer !== undefined) {
    assertNonNegative(inputs.cacPerCustomer, "cacPerCustomer");
    cac = inputs.cacPerCustomer;
  } else if (
    inputs.salesAndMarketingSpend !== undefined &&
    inputs.newCustomersAcquired !== undefined
  ) {
    assertNonNegative(inputs.salesAndMarketingSpend, "salesAndMarketingSpend");
    assertPositive(inputs.newCustomersAcquired, "newCustomersAcquired");
    cac = inputs.salesAndMarketingSpend / inputs.newCustomersAcquired;
  } else {
    throw new RangeError(
      "Provide either cacPerCustomer, or both salesAndMarketingSpend and newCustomersAcquired.",
    );
  }

  // --- Validate the rest -------------------------------------------------
  assertPositive(inputs.arpcMonthly, "arpcMonthly");
  assertNonNegative(inputs.grossMargin, "grossMargin");
  if (inputs.grossMargin > 1) {
    throw new RangeError(`grossMargin must be ≤ 1; got ${inputs.grossMargin}`);
  }
  assertNonNegative(inputs.monthlyChurnRate, "monthlyChurnRate");
  if (inputs.monthlyChurnRate > 1) {
    throw new RangeError(
      `monthlyChurnRate must be ≤ 1; got ${inputs.monthlyChurnRate}`,
    );
  }
  if (inputs.netRevenueRetention !== undefined) {
    assertFinite(inputs.netRevenueRetention, "netRevenueRetention");
    if (inputs.netRevenueRetention < 0) {
      throw new RangeError(
        `netRevenueRetention must be ≥ 0; got ${inputs.netRevenueRetention}`,
      );
    }
  }

  // --- Headline LTV ------------------------------------------------------
  // LTV = ARPC × Gross Margin × (1 / churn) — the standard SaaS Metrics 2.0
  // formula. When churn is 0 the lifetime is mathematically infinite; we
  // surface that as Infinity so the UI can show "∞" rather than a bogus
  // huge number.
  const customerLifetimeMonths =
    inputs.monthlyChurnRate === 0
      ? Infinity
      : 1 / inputs.monthlyChurnRate;
  const ltvMonthly =
    inputs.monthlyChurnRate === 0
      ? Infinity
      : (inputs.arpcMonthly * inputs.grossMargin) / inputs.monthlyChurnRate;

  const ltvToCacRatio =
    cac === 0
      ? Infinity
      : ltvMonthly === Infinity
        ? Infinity
        : ltvMonthly / cac;

  // --- LTV:CAC tiering ---------------------------------------------------
  // Bessemer 2021 thresholds, broadly consistent with David Skok's "Three
  // is the magic number" framing.
  const ltvToCacTier: LtvToCacTier = (() => {
    if (!Number.isFinite(ltvToCacRatio)) return "world-class";
    if (ltvToCacRatio >= 5) return "world-class";
    if (ltvToCacRatio >= 3) return "healthy";
    if (ltvToCacRatio >= 2) return "marginal";
    if (ltvToCacRatio >= 1) return "concerning";
    return "broken";
  })();

  // --- CAC Payback Period -----------------------------------------------
  // Months until cumulative gross-margin contribution covers CAC.
  // Payback = CAC / (ARPC × Gross Margin). Edge: if the per-month
  // gross profit is 0 (e.g. zero gross margin on a free product), payback
  // is mathematically infinite.
  const monthlyGrossProfit = inputs.arpcMonthly * inputs.grossMargin;
  const cacPaybackMonths =
    monthlyGrossProfit === 0 ? Infinity : cac / monthlyGrossProfit;

  const paybackTier: PaybackTier = (() => {
    if (!Number.isFinite(cacPaybackMonths)) return "broken";
    if (cacPaybackMonths <= 6) return "world-class";
    if (cacPaybackMonths <= 12) return "healthy";
    if (cacPaybackMonths <= 18) return "marginal";
    if (cacPaybackMonths <= 24) return "concerning";
    return "broken";
  })();

  // --- NRR-adjusted LTV --------------------------------------------------
  // When NRR > 1, LTV grows over time even as customers churn. The
  // textbook formulation: LTV = ARPC × GM ÷ (churn − netExpansion), where
  // netExpansion = (NRR − 1) on a monthly basis. If churn ≤ netExpansion,
  // the cohort revenue grows forever — Infinity.
  let ltvAdjustedForNrr: number | null = null;
  let ltvToCacRatioAdjustedForNrr: number | null = null;
  if (inputs.netRevenueRetention !== undefined && Number.isFinite(ltvMonthly)) {
    // Convert NRR (annualized) to monthly net expansion rate.
    // Approximation: monthlyNetExp = NRR^(1/12) − 1
    const monthlyNetExp =
      Math.pow(inputs.netRevenueRetention, 1 / 12) - 1;
    const effectiveChurn = inputs.monthlyChurnRate - monthlyNetExp;
    if (effectiveChurn <= 0) {
      ltvAdjustedForNrr = Infinity;
      ltvToCacRatioAdjustedForNrr = Infinity;
    } else {
      ltvAdjustedForNrr =
        (inputs.arpcMonthly * inputs.grossMargin) / effectiveChurn;
      ltvToCacRatioAdjustedForNrr = cac === 0 ? Infinity : ltvAdjustedForNrr / cac;
    }
  }

  // --- Magic Number ------------------------------------------------------
  // (Net New ARR over a period) ÷ (S&M spend in same period × 4 to annualize
  // when the inputs are quarterly). This calculator just uses whatever
  // inputs you pass; if you pass an annualized net new ARR + an annualized
  // S&M figure, the ratio is direct.
  let magicNumber: number | null = null;
  let magicNumberTier: MagicNumberTier | null = null;
  if (
    inputs.netNewArrAnnualized !== undefined &&
    inputs.sAndMSpendForMagicNumber !== undefined &&
    inputs.sAndMSpendForMagicNumber > 0
  ) {
    assertNonNegative(inputs.netNewArrAnnualized, "netNewArrAnnualized");
    assertPositive(
      inputs.sAndMSpendForMagicNumber,
      "sAndMSpendForMagicNumber",
    );
    magicNumber = inputs.netNewArrAnnualized / inputs.sAndMSpendForMagicNumber;
    magicNumberTier = ((): MagicNumberTier => {
      if (magicNumber! >= 0.75) return "growth-mode";
      if (magicNumber! >= 0.5) return "healthy";
      if (magicNumber! >= 0.25) return "marginal";
      return "concerning";
    })();
  }

  // --- Recommendations ---------------------------------------------------
  const recommendations: string[] = [];
  if (ltvToCacTier === "broken") {
    recommendations.push(
      "LTV:CAC < 1 means each customer loses money over their lifetime. Three levers: (1) cut CAC by 30%+, (2) lift ARPC or gross margin, or (3) reduce churn. Selling more at this LTV:CAC accelerates the loss.",
    );
  } else if (ltvToCacTier === "concerning") {
    recommendations.push(
      "LTV:CAC between 1 and 2 means you're barely covering acquisition cost over the customer's lifetime. Operators in this band should freeze paid acquisition and double-down on retention until the unit economics inflect.",
    );
  } else if (ltvToCacTier === "world-class") {
    recommendations.push(
      "LTV:CAC ≥ 5 is excellent. Common gotcha: this often means you're under-investing in S&M and leaving growth on the table. If your magic number is also > 0.75, you should be spending more, not less.",
    );
  }

  if (paybackTier === "concerning" || paybackTier === "broken") {
    recommendations.push(
      `CAC payback of ${round2(cacPaybackMonths)} months means each customer takes that long to break even on acquisition cost. Above 18 months in SaaS, you need exceptional retention for the LTV math to actually pay out — verify your churn assumption is conservative.`,
    );
  }

  if (
    inputs.netRevenueRetention !== undefined &&
    inputs.netRevenueRetention < 1.0
  ) {
    recommendations.push(
      "NRR below 100% means existing customers are net-shrinking. Acquisition will not save you — fix the retention/expansion engine first. Best-in-class SaaS targets NRR ≥ 110%.",
    );
  }

  return {
    cac: round2(cac),
    ltvMonthly: Number.isFinite(ltvMonthly) ? round2(ltvMonthly) : ltvMonthly,
    customerLifetimeMonths: Number.isFinite(customerLifetimeMonths)
      ? round2(customerLifetimeMonths)
      : customerLifetimeMonths,
    ltvToCacRatio: Number.isFinite(ltvToCacRatio)
      ? round4(ltvToCacRatio)
      : ltvToCacRatio,
    ltvToCacTier,
    cacPaybackMonths: Number.isFinite(cacPaybackMonths)
      ? round2(cacPaybackMonths)
      : cacPaybackMonths,
    paybackTier,
    ltvAdjustedForNrr:
      ltvAdjustedForNrr === null
        ? null
        : Number.isFinite(ltvAdjustedForNrr)
          ? round2(ltvAdjustedForNrr)
          : ltvAdjustedForNrr,
    ltvToCacRatioAdjustedForNrr:
      ltvToCacRatioAdjustedForNrr === null
        ? null
        : Number.isFinite(ltvToCacRatioAdjustedForNrr)
          ? round4(ltvToCacRatioAdjustedForNrr)
          : ltvToCacRatioAdjustedForNrr,
    magicNumber: magicNumber === null ? null : round4(magicNumber),
    magicNumberTier,
    recommendations: recommendations.slice(0, 3),
  };
}
