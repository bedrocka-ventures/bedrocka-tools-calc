/**
 * Home equity renovation financing COMPARATOR (pure arithmetic).
 *
 * Home equity is the most common way to fund a major renovation, but the three
 * standard vehicles — a fixed-rate Home Equity Loan, a HELOC, and a Cash-Out
 * Refinance — carry different rates, terms, and up-front closing costs. This
 * module borrows the SAME renovation amount on each path and compares the true
 * cost of borrowing it: total interest paid over the term plus the up-front
 * closing costs. The cheapest path is simply the one with the lowest total cost
 * of borrowing the renovation amount.
 *
 * The math, per product, on the same `financedAmount`:
 *
 *   monthly payment  = standard amortization of financedAmount at the product's
 *                      rate over its term (reuses computeAmortization — the same
 *                      monthly, 12-payments-per-year engine every loan
 *                      calculator in this package uses).
 *                        M = P × [r(1+r)^n] / [(1+r)^n − 1]
 *                        r = ratePct / 100 / 12,  n = termYears × 12
 *   total interest   = the schedule's accumulated interest over the full term
 *                      (computeAmortization.totalInterest).
 *   total cost       = total interest + closing costs
 *                      = the true cost of borrowing the renovation amount.
 *
 *   lowest-total-cost product = the product with the minimum total cost.
 *                               Ties resolve to the FIRST product in canonical
 *                               order (Home Equity Loan, HELOC, Cash-Out Refi).
 *
 * IMPORTANT MODELING NOTES (documented, not hidden):
 *
 *   - HELOC variable-rate caveat. A HELOC is a VARIABLE-rate product whose rate
 *     is typically tied to the Prime Rate and can move over the life of the
 *     line. This module uses the CURRENT rate you supply as a FIXED
 *     approximation for the full term. Real HELOC cost will differ as the rate
 *     changes. Treat the HELOC figure as "cost at today's rate, held flat."
 *
 *   - Cash-out refinance is modeled as the INCREMENTAL renovation borrow only.
 *     In reality a cash-out refinance REPLACES your existing mortgage with a
 *     new, larger one and RE-AMORTIZES the entire balance — so its real cost
 *     includes re-financing the portion you already owed, often at a different
 *     rate than your current mortgage. To compare apples to apples against the
 *     two second-lien products (which only ever touch the new renovation
 *     dollars), this module isolates ONLY the cost of borrowing the renovation
 *     amount on the refinance's rate and term. It does NOT model the cost (or
 *     savings) of re-amortizing the rest of the mortgage. If your existing
 *     mortgage rate is well below current rates, a cash-out refi's TRUE cost is
 *     higher than shown here, because you'd also be re-pricing the old balance.
 *
 *   - All rates and amounts are USER INPUTS — current quotes you supply, not
 *     asserted market facts. Closing costs are user-entered (refinance closing
 *     costs are typically higher than second-lien closing costs).
 *
 * Sources (used as dated context, not as a rate quote):
 *   - IRS Publication 936 — Home Mortgage Interest Deduction:
 *       https://www.irs.gov/publications/p936
 *   - IRC § 163(h) — Disallowance of Deduction for Personal Interest:
 *       https://www.law.cornell.edu/uscode/text/26/163
 *   - Federal Reserve H.15 — Selected Interest Rates (Prime, the HELOC base):
 *       https://www.federalreserve.gov/releases/h15/
 *
 * Disclaimer: this calculator is educational and produces deterministic math.
 * It does not recommend a product, lender, or rate, does not model tax
 * deductibility, CLTV limits, or draw-period mechanics, and is not a quote.
 */

import { computeAmortization } from "./amortization";
import { assertNonNegative, assertPositive } from "./types";

export interface RenovationFinancingInputs {
  /** Renovation amount to borrow (the same amount on every path). Must be > 0. */
  financedAmount: number;

  // --- Home Equity Loan (fixed-rate lump sum) ----------------------------
  /** Home equity loan fixed rate as a percent (0–20). */
  homeEquityLoanRatePct: number;
  /** Home equity loan term in years (integer, 1–30). */
  homeEquityLoanTermYears: number;
  /** Home equity loan closing costs. Optional; defaults to 0. Must be >= 0. */
  homeEquityLoanClosingCosts?: number;

  // --- HELOC (variable-rate line; modeled at current rate, held flat) ----
  /** HELOC current variable rate as a percent (0–20). */
  helocRatePct: number;
  /** HELOC term in years (integer, 1–30). */
  helocTermYears: number;
  /** HELOC closing costs. Optional; defaults to 0. Must be >= 0. */
  helocClosingCosts?: number;

  // --- Cash-Out Refinance (incremental renovation borrow only) -----------
  /** Cash-out refinance rate as a percent (0–20). */
  cashOutRefiRatePct: number;
  /** Cash-out refinance term in years (integer, 1–40 — 40-yr terms exist). */
  cashOutRefiTermYears: number;
  /** Cash-out refinance closing costs (typically higher). Optional; defaults to 0. Must be >= 0. */
  cashOutRefiClosingCosts?: number;
}

export interface FinancingProductResult {
  /** Human label: "Home Equity Loan" | "HELOC" | "Cash-Out Refinance". */
  product: string;
  /** The rate used for this product (percent). */
  ratePct: number;
  /** The term used for this product (years). */
  termYears: number;
  /** Amortized monthly payment (from computeAmortization). */
  monthlyPayment: number;
  /** Total interest paid over the full term (from computeAmortization). */
  totalInterest: number;
  /** Up-front closing costs for this product. */
  closingCosts: number;
  /** True cost of borrowing the financed amount = total interest + closing costs. */
  totalCost: number;
}

export interface RenovationFinancingResult {
  /** Per-product results in canonical order: Home Equity Loan, HELOC, Cash-Out Refinance. */
  products: FinancingProductResult[];
  /** The product label with the minimum total cost (ties → first in order). */
  lowestTotalCostProduct: string;
  /** Echoed renovation amount borrowed on every path. */
  financedAmount: number;
}

/** Valid rate band (percent) for the three products. */
const MIN_RATE_PCT = 0;
const MAX_RATE_PCT = 20;

/** Term bands (years). Refi allows up to 40; second liens cap at 30. */
const MIN_TERM_YEARS = 1;
const MAX_SECOND_LIEN_TERM_YEARS = 30;
const MAX_REFI_TERM_YEARS = 40;

export function computeRenovationFinancing(
  inputs: RenovationFinancingInputs,
): RenovationFinancingResult {
  const {
    financedAmount,
    homeEquityLoanRatePct,
    homeEquityLoanTermYears,
    homeEquityLoanClosingCosts = 0,
    helocRatePct,
    helocTermYears,
    helocClosingCosts = 0,
    cashOutRefiRatePct,
    cashOutRefiTermYears,
    cashOutRefiClosingCosts = 0,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertPositive(financedAmount, "financedAmount");

  assertRate(homeEquityLoanRatePct, "homeEquityLoanRatePct");
  assertTerm(homeEquityLoanTermYears, "homeEquityLoanTermYears", MAX_SECOND_LIEN_TERM_YEARS);
  assertNonNegative(homeEquityLoanClosingCosts, "homeEquityLoanClosingCosts");

  assertRate(helocRatePct, "helocRatePct");
  assertTerm(helocTermYears, "helocTermYears", MAX_SECOND_LIEN_TERM_YEARS);
  assertNonNegative(helocClosingCosts, "helocClosingCosts");

  assertRate(cashOutRefiRatePct, "cashOutRefiRatePct");
  assertTerm(cashOutRefiTermYears, "cashOutRefiTermYears", MAX_REFI_TERM_YEARS);
  assertNonNegative(cashOutRefiClosingCosts, "cashOutRefiClosingCosts");

  // --- per-product cost (reuse the shared amortization engine) -----------
  const products: FinancingProductResult[] = [
    buildProduct(
      "Home Equity Loan",
      financedAmount,
      homeEquityLoanRatePct,
      homeEquityLoanTermYears,
      homeEquityLoanClosingCosts,
    ),
    buildProduct("HELOC", financedAmount, helocRatePct, helocTermYears, helocClosingCosts),
    buildProduct(
      "Cash-Out Refinance",
      financedAmount,
      cashOutRefiRatePct,
      cashOutRefiTermYears,
      cashOutRefiClosingCosts,
    ),
  ];

  // --- lowest total cost (ties resolve to the FIRST product in order) ----
  let lowest = products[0]!;
  for (const p of products) {
    // Compare at cent precision so a < strictly beats; equal-to-the-cent keeps
    // the earlier (already-held) product, giving the documented tie behavior.
    if (Math.round(p.totalCost * 100) < Math.round(lowest.totalCost * 100)) {
      lowest = p;
    }
  }

  return {
    products,
    lowestTotalCostProduct: lowest.product,
    financedAmount,
  };
}

// ---------- helpers -----------------------------------------------------

/**
 * Build one product's result by amortizing `financedAmount` at the product's
 * rate over its term (monthly, 12 payments/year), then folding closing costs
 * into the true cost of borrowing.
 */
function buildProduct(
  product: string,
  financedAmount: number,
  ratePct: number,
  termYears: number,
  closingCosts: number,
): FinancingProductResult {
  const amort = computeAmortization({
    principal: financedAmount,
    annualRatePct: ratePct,
    termYears,
    paymentsPerYear: 12,
  });

  const monthlyPayment = amort.scheduledPayment;
  const totalInterest = amort.totalInterest;
  const totalCost = round2(totalInterest + closingCosts);

  return {
    product,
    ratePct,
    termYears,
    monthlyPayment,
    totalInterest,
    closingCosts: round2(closingCosts),
    totalCost,
  };
}

function assertRate(value: number, label: string): void {
  assertNonNegative(value, label);
  if (value < MIN_RATE_PCT || value > MAX_RATE_PCT) {
    throw new RangeError(`${label} must be between ${MIN_RATE_PCT} and ${MAX_RATE_PCT}; got ${value}`);
  }
}

function assertTerm(value: number, label: string, maxYears: number): void {
  assertPositive(value, label);
  if (!Number.isInteger(value) || value < MIN_TERM_YEARS || value > maxYears) {
    throw new RangeError(
      `${label} must be an integer between ${MIN_TERM_YEARS} and ${maxYears}; got ${value}`,
    );
  }
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}
