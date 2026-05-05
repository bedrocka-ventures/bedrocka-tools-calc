/**
 * Invoice factoring calculator.
 *
 * Invoice factoring is the sale of accounts receivable to a third-party
 * (the factor) at a discount in exchange for immediate cash. It is not a
 * loan — title to the receivable transfers — but it is functionally a form
 * of working-capital financing, and the relevant comparison is to a line
 * of credit at the same effective annualized rate.
 *
 * Cost mechanics (per International Factoring Association practitioner
 * material and CFPB guidance on small-business financing transparency):
 *
 *   Cash Advanced            = Invoice × Advance Rate
 *   Reserve Held             = Invoice × (1 − Advance Rate)
 *   Factoring Fee            = Invoice × Fee Rate × (Days Outstanding ÷ Period)
 *                              (fee is charged on full invoice face value, not advance)
 *   Net Reserve Returned     = Reserve Held − Factoring Fee
 *   Total Cost of Factoring  = Factoring Fee
 *   Effective APR            = (Fee ÷ Cash Advanced) × (365 ÷ Days Outstanding)
 *
 * The fee is typically quoted as a per-30-day rate (some trucking factors
 * quote per-15-day). The advance rate is typically 80–95% depending on
 * industry and customer creditworthiness. Recourse vs non-recourse changes
 * who absorbs default risk; non-recourse is typically priced 50–150 bps
 * higher.
 *
 * The headline number is the effective APR, because factoring is sold on
 * the per-period rate ("just 2.5% per month") which obscures the
 * annualized cost. The classification tiers below force the comparison
 * onto an APR scale, where a 2.5%/30-day fee on a 30-day invoice is ~36%
 * APR — well above any bank line of credit.
 *
 * References:
 *   International Factoring Association — https://www.factoring.org
 *   CFPB on small-business financing — https://www.consumerfinance.gov
 *   SBA Lending Guide — https://www.sba.gov
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface InvoiceFactoringInputs {
  /** Face value of the invoice in USD. */
  invoiceAmount: number;
  /** Advance rate as a decimal (0–1). E.g. 0.85 = 85%. */
  advanceRate: number;
  /** Factor's fee per period as a decimal (0–1). E.g. 0.025 = 2.5% per period. */
  factoringFeeRate: number;
  /** How long until the customer pays the factor. Positive integer, max 180. */
  daysOutstanding: number;
  /** Length of one fee period in days — typically 30 (some trucking factors use 15). Default 30. */
  feePeriodDays?: number;
  /** Recourse (business liable on default) or non-recourse (factor absorbs). Default true. */
  recourse?: boolean;
  /** For batch comparison — applies the same per-invoice math N times. Default 1. */
  numberOfInvoices?: number;
  /** Optional: annual APR of an alternative line of credit, as a decimal. Used for comparison block. */
  comparisonLineOfCreditRate?: number;
}

export type InvoiceFactoringTier =
  /** Effective APR ≤ 15%. Cheap relative to factoring industry; rare. */
  | "competitive"
  /** 15% < APR ≤ 30%. Standard for blue-chip-customer factoring. */
  | "moderate"
  /** 30% < APR ≤ 50%. Most small-business factoring lands here. */
  | "expensive"
  /** APR > 50%. Common for short-dated, small-invoice, or high-risk factoring. */
  | "predatory";

export interface InvoiceFactoringLOCComparison {
  /** Annual APR of the LOC, as a decimal. */
  locRate: number;
  /** Cost of borrowing the cash-advanced amount over daysOutstanding at locRate. */
  locCost: number;
  /** Positive when LOC saves money; negative when factoring would have been cheaper. */
  savingsVsFactoring: number;
  /** "loc" if LOC is cheaper; "factoring" if factoring is cheaper; "tie" within $1. */
  cheaperOption: "loc" | "factoring" | "tie";
}

export interface InvoiceFactoringResult {
  /** Cash transferred to the business at funding (per invoice or aggregate; see numberOfInvoices). */
  cashAdvanced: number;
  /** Reserve held by the factor pending customer payment. */
  reserveHeld: number;
  /** Total fee charged by the factor over daysOutstanding. */
  factoringFee: number;
  /** Reserve − fee. What the business gets back when the customer pays. */
  netReserveReturned: number;
  /** Alias for factoringFee, surfaced separately for UI labeling. */
  totalCostOfFactoring: number;
  /** Annualized cost of the cash actually received, as a decimal. E.g. 0.36 = 36% APR. */
  effectiveApr: number;
  /** Fee as a percent of invoice face value, as a decimal. */
  costAsPercentOfInvoice: number;
  tier: InvoiceFactoringTier;
  /** Optional comparison to an alternative line of credit; null when comparison rate not provided. */
  comparisonLOC: InvoiceFactoringLOCComparison | null;
  /** 1–3 plain-English suggestions tailored to the inputs/tier. */
  recommendations: string[];
}

const MAX_DAYS_OUTSTANDING = 180;
const DEFAULT_FEE_PERIOD_DAYS = 30;

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

function classifyTier(apr: number): InvoiceFactoringTier {
  if (apr <= 0.15) return "competitive";
  if (apr <= 0.30) return "moderate";
  if (apr <= 0.50) return "expensive";
  return "predatory";
}

function buildRecommendations(
  inputs: Required<Pick<InvoiceFactoringInputs, "advanceRate" | "factoringFeeRate" | "daysOutstanding" | "recourse">>,
  apr: number,
  tier: InvoiceFactoringTier,
  loc: InvoiceFactoringLOCComparison | null,
): string[] {
  const out: string[] = [];

  if (tier === "predatory") {
    out.push(
      `Effective APR over 50% is predatory. Before signing, get quotes for an SBA microloan, a bank or credit-union line of credit, or invoice insurance — any of those typically beats ${(apr * 100).toFixed(0)}% APR by 20+ points.`,
    );
  } else if (tier === "expensive") {
    out.push(
      `Effective APR of ${(apr * 100).toFixed(0)}% is expensive even for factoring. If your customers are creditworthy, push for a lower fee or shop two or three more factors — the rate range on identical risk is wide.`,
    );
  }

  if (loc && loc.cheaperOption === "loc" && loc.savingsVsFactoring > 1) {
    out.push(
      `Your reference line of credit at ${(loc.locRate * 100).toFixed(1)}% APR is cheaper by $${loc.savingsVsFactoring.toFixed(0)} on this invoice. If the LOC is already in place, draw on it; only factor when the LOC is unavailable, capped, or you need cash within 24–48 hours.`,
    );
  }

  if (inputs.daysOutstanding >= 60 && tier !== "competitive") {
    out.push(
      `Net-${inputs.daysOutstanding} payment terms compound the cost — every extra fee period stacks. Ask the customer for Net-30, offer a 1–2% early-payment discount, or chase A/R harder before factoring becomes the default play.`,
    );
  }

  if (inputs.recourse && tier !== "predatory") {
    out.push(
      `You're on recourse terms — if the customer doesn't pay, you buy the invoice back. For a customer you don't fully trust, ask the factor to quote non-recourse pricing (typically +50–150 bps) and treat the premium as credit insurance.`,
    );
  }

  // Always at least one recommendation. If nothing else fired, give a directional one.
  if (out.length === 0) {
    out.push(
      `Factoring at ${(apr * 100).toFixed(0)}% APR is in the competitive band. Re-shop annually — factor pricing drifts upward over time as relationships age, and the cheapest rate is usually quoted to win the account, not retain it.`,
    );
  }

  return out.slice(0, 3);
}

export function computeInvoiceFactoring(
  inputs: InvoiceFactoringInputs,
): InvoiceFactoringResult {
  const {
    invoiceAmount,
    advanceRate,
    factoringFeeRate,
    daysOutstanding,
    feePeriodDays = DEFAULT_FEE_PERIOD_DAYS,
    recourse = true,
    numberOfInvoices = 1,
    comparisonLineOfCreditRate,
  } = inputs;

  // --- validation ---------------------------------------------------------
  assertNonNegative(invoiceAmount, "invoiceAmount");
  assertFinite(advanceRate, "advanceRate");
  if (advanceRate < 0 || advanceRate > 1) {
    throw new RangeError(`advanceRate must be between 0 and 1; got ${advanceRate}`);
  }
  assertFinite(factoringFeeRate, "factoringFeeRate");
  if (factoringFeeRate < 0 || factoringFeeRate > 1) {
    throw new RangeError(`factoringFeeRate must be between 0 and 1; got ${factoringFeeRate}`);
  }
  assertPositive(daysOutstanding, "daysOutstanding");
  if (!Number.isInteger(daysOutstanding)) {
    throw new RangeError(`daysOutstanding must be an integer; got ${daysOutstanding}`);
  }
  if (daysOutstanding > MAX_DAYS_OUTSTANDING) {
    throw new RangeError(
      `daysOutstanding must be ≤ ${MAX_DAYS_OUTSTANDING}; got ${daysOutstanding}`,
    );
  }
  assertPositive(feePeriodDays, "feePeriodDays");
  assertPositive(numberOfInvoices, "numberOfInvoices");
  if (!Number.isInteger(numberOfInvoices)) {
    throw new RangeError(`numberOfInvoices must be an integer; got ${numberOfInvoices}`);
  }
  if (comparisonLineOfCreditRate !== undefined) {
    assertFinite(comparisonLineOfCreditRate, "comparisonLineOfCreditRate");
    if (comparisonLineOfCreditRate < 0 || comparisonLineOfCreditRate > 1) {
      throw new RangeError(
        `comparisonLineOfCreditRate must be between 0 and 1; got ${comparisonLineOfCreditRate}`,
      );
    }
  }

  // --- per-invoice math ---------------------------------------------------
  const cashAdvancedPer = invoiceAmount * advanceRate;
  const reserveHeldPer = invoiceAmount * (1 - advanceRate);
  const periodsOutstanding = daysOutstanding / feePeriodDays;
  const factoringFeePer = invoiceAmount * factoringFeeRate * periodsOutstanding;
  const netReservePer = reserveHeldPer - factoringFeePer;

  // Aggregate across batch.
  const cashAdvanced = cashAdvancedPer * numberOfInvoices;
  const reserveHeld = reserveHeldPer * numberOfInvoices;
  const factoringFee = factoringFeePer * numberOfInvoices;
  const netReserveReturned = netReservePer * numberOfInvoices;

  // Effective APR: cost of capital on cash actually received, annualized.
  // Defined as 0 when there's no fee or no cash advanced (avoids 0/0).
  let effectiveApr = 0;
  if (cashAdvancedPer > 0 && factoringFeePer > 0) {
    effectiveApr = (factoringFeePer / cashAdvancedPer) * (365 / daysOutstanding);
  }

  const costAsPercentOfInvoice =
    invoiceAmount > 0 ? factoringFeePer / invoiceAmount : 0;

  const tier = classifyTier(effectiveApr);

  // --- LOC comparison (per-invoice, against the cash advanced for the same window) ---
  let comparisonLOC: InvoiceFactoringLOCComparison | null = null;
  if (comparisonLineOfCreditRate !== undefined) {
    const locCostPer =
      cashAdvancedPer * comparisonLineOfCreditRate * (daysOutstanding / 365);
    const locCost = locCostPer * numberOfInvoices;
    const savingsVsFactoring = factoringFee - locCost;
    let cheaperOption: "loc" | "factoring" | "tie";
    if (Math.abs(savingsVsFactoring) <= 1) {
      cheaperOption = "tie";
    } else if (savingsVsFactoring > 0) {
      cheaperOption = "loc";
    } else {
      cheaperOption = "factoring";
    }
    comparisonLOC = {
      locRate: comparisonLineOfCreditRate,
      locCost: round2(locCost),
      savingsVsFactoring: round2(savingsVsFactoring),
      cheaperOption,
    };
  }

  const recommendations = buildRecommendations(
    {
      advanceRate,
      factoringFeeRate,
      daysOutstanding,
      recourse,
    },
    effectiveApr,
    tier,
    comparisonLOC,
  );

  return {
    cashAdvanced: round2(cashAdvanced),
    reserveHeld: round2(reserveHeld),
    factoringFee: round2(factoringFee),
    netReserveReturned: round2(netReserveReturned),
    totalCostOfFactoring: round2(factoringFee),
    effectiveApr: round4(effectiveApr),
    costAsPercentOfInvoice: round4(costAsPercentOfInvoice),
    tier,
    comparisonLOC,
    recommendations,
  };
}
