/**
 * Auto-loan financing math — the "out-the-door" wrapper around standard
 * amortization.
 *
 * An auto loan is a standard simple-interest amortizing loan, but the principal
 * a buyer actually finances is rarely the sticker price. Between the dealer and
 * the lender, the financed amount is built up like this:
 *
 *   taxable amount   = trade-in-credit ? max(0, price − trade-in) : price
 *   sales tax        = taxable amount × salesTaxRate
 *   amount financed  = max(0, price + sales tax + fees − down − trade-in)
 *
 * Two state-dependent quirks the calculator models explicitly:
 *
 *   1. Trade-in tax credit. Most states (≈40) levy sales tax on the price MINUS
 *      the trade-in allowance — trading a $3,000 car off a $35,000 purchase in a
 *      7% state saves $210 in tax. A handful of states (e.g. California,
 *      Virginia, Michigan partial) tax the full price regardless. The
 *      `taxTradeInCredit` flag (default true) toggles this.
 *
 *   2. Financed taxes + fees. Tax and dealer/registration fees are typically
 *      rolled into the loan rather than paid in cash, so they accrue interest
 *      over the term. That is why a buyer's amount financed is usually larger
 *      than (price − down) — and why "I only borrowed $30k" is almost never the
 *      number the lender actually amortizes.
 *
 * Once the financed principal is known, the amortization core
 * (`computeAmortization`) does the heavy lifting: it computes the monthly
 * payment with the standard formula M = P·[r(1+r)^n]/[(1+r)^n − 1], walks the
 * month-by-month schedule, and returns total interest. This module is a thin,
 * deterministic adapter — it computes the financed principal, delegates, and
 * re-surfaces the schedule in an auto-loan-shaped result.
 *
 * Total cost is defined as the buyer's full out-of-pocket outlay:
 *
 *   total cost = down payment + total of payments
 *
 * The trade-in is NOT added to total cost: it is value the buyer already owned
 * and surrendered, not new cash spent. Tax and fees are already inside the
 * financed principal, so they flow through `total of payments` (principal +
 * interest) and must not be double-counted.
 *
 * This is a PURE-MATH deterministic estimator: it computes values from inputs +
 * the standard amortization formula. It does not recommend a lender, a term, a
 * rate, or whether to buy. Actual sales-tax treatment varies by state and
 * locality; the user supplies the rate and the trade-in-credit flag.
 *
 * Sources:
 *   - CFPB — Auto Loans (Consumer Financial Protection Bureau):
 *       https://www.consumerfinance.gov/consumer-tools/auto-loans/
 *   - Reg Z — Truth in Lending Act (12 CFR Part 1026; amount financed, finance
 *     charge, total of payments disclosures):
 *       https://www.ecfr.gov/current/title-12/chapter-X/part-1026
 *   - Investor.gov — Amortization (SEC Office of Investor Education):
 *       https://www.investor.gov/financial-tools-calculators/calculators/amortization-calculator
 *   - FTC — Buying a Car (trade-in, financing, add-ons guidance):
 *       https://consumer.ftc.gov/articles/buying-new-car
 */

import { computeAmortization } from "./amortization";
import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** Maximum plausible combined state + local sales-tax rate, as a percent. */
const MAX_SALES_TAX_RATE_PCT = 30;

export interface AutoLoanInputs {
  /** Negotiated vehicle price before tax, fees, down payment, or trade-in. Must be > 0. */
  vehiclePrice: number;
  /** Cash down payment applied at purchase. Must be >= 0. */
  downPayment: number;
  /** Trade-in allowance credited toward the purchase. Must be >= 0. */
  tradeInValue: number;
  /** Combined state + local sales-tax rate, as a percent (e.g. 7 = 7%). 0–30. */
  salesTaxRatePct: number;
  /** Dealer + registration + documentation fees rolled into the loan. Must be >= 0. */
  fees: number;
  /** Annual percentage rate as a percent (e.g. 6 = 6%). Must be >= 0. */
  annualRatePct: number;
  /** Loan term in months (e.g. 60). Must be an integer > 0. */
  termMonths: number;
  /**
   * True if the state taxes (price − trade-in); false if it taxes the full
   * price regardless of trade-in. Defaults to true (most states give the
   * trade-in tax credit).
   */
  taxTradeInCredit?: boolean;
}

export interface AutoLoanResult {
  /** The base the sales tax is applied to (price, or price − trade-in if credited). */
  taxableAmount: number;
  /** Sales tax = taxable amount × rate. */
  salesTax: number;
  /** Principal actually financed = max(0, price + tax + fees − down − trade-in). */
  amountFinanced: number;
  /** Monthly principal + interest payment. */
  monthlyPayment: number;
  /** Total interest paid over the life of the loan. */
  totalInterest: number;
  /** Sum of all scheduled payments = amount financed + total interest. */
  totalOfPayments: number;
  /** Buyer's full cash outlay = down payment + total of payments. */
  totalCost: number;
  /** Number of months in the payoff schedule (equals termMonths for a vanilla loan). */
  payoffMonths: number;
  /** Month-by-month schedule: principal, interest, and remaining balance. */
  schedule: { month: number; principal: number; interest: number; balance: number }[];
}

/**
 * Compute the financed principal for an auto loan, then delegate the
 * amortization to {@link computeAmortization}, returning an auto-loan-shaped
 * result.
 */
export function computeAutoLoan(inputs: AutoLoanInputs): AutoLoanResult {
  const {
    vehiclePrice,
    downPayment,
    tradeInValue,
    salesTaxRatePct,
    fees,
    annualRatePct,
    termMonths,
    taxTradeInCredit = true,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(vehiclePrice, "vehiclePrice");
  assertNonNegative(downPayment, "downPayment");
  assertNonNegative(tradeInValue, "tradeInValue");
  assertNonNegative(fees, "fees");
  assertNonNegative(annualRatePct, "annualRatePct");

  assertFinite(salesTaxRatePct, "salesTaxRatePct");
  if (salesTaxRatePct < 0 || salesTaxRatePct > MAX_SALES_TAX_RATE_PCT) {
    throw new RangeError(
      `salesTaxRatePct must be between 0 and ${MAX_SALES_TAX_RATE_PCT}; got ${salesTaxRatePct}`,
    );
  }

  assertPositive(termMonths, "termMonths");
  if (!Number.isInteger(termMonths)) {
    throw new RangeError(`termMonths must be an integer; got ${termMonths}`);
  }

  if (typeof taxTradeInCredit !== "boolean") {
    throw new TypeError(`taxTradeInCredit must be a boolean; got ${typeof taxTradeInCredit}`);
  }

  // --- Financed principal ------------------------------------------------
  // Most states tax (price − trade-in); a few tax the full price.
  const taxableAmount = taxTradeInCredit ? Math.max(0, vehiclePrice - tradeInValue) : vehiclePrice;
  const salesTax = taxableAmount * (salesTaxRatePct / 100);

  // Tax + fees are rolled in; down payment + trade-in reduce what is financed.
  const amountFinanced = Math.max(0, vehiclePrice + salesTax + fees - downPayment - tradeInValue);

  // --- Amortization ------------------------------------------------------
  // A fully-cash deal (or one where down + trade-in cover everything) leaves
  // nothing to finance. `computeAmortization` requires principal > 0, so return
  // a zeroed, no-payment result instead of throwing.
  if (amountFinanced <= 0) {
    return {
      taxableAmount: round2(taxableAmount),
      salesTax: round2(salesTax),
      amountFinanced: 0,
      monthlyPayment: 0,
      totalInterest: 0,
      totalOfPayments: 0,
      totalCost: round2(downPayment),
      payoffMonths: 0,
      schedule: [],
    };
  }

  // The amortization core is parameterized by years + payments-per-year; an
  // auto loan is a monthly loan, so termYears = termMonths / 12 and
  // paymentsPerYear = 12. computeAmortization rounds termYears × 12 back to the
  // nearest integer period count, recovering termMonths exactly.
  const amortization = computeAmortization({
    principal: amountFinanced,
    annualRatePct,
    termYears: termMonths / 12,
    paymentsPerYear: 12,
  });

  const monthlyPayment = amortization.scheduledPayment;
  const totalInterest = amortization.totalInterest;
  // amortization.totalPaid includes any origination fee (none here), so derive
  // total of payments directly as principal + interest for clarity.
  const totalOfPayments = amountFinanced + totalInterest;
  const totalCost = downPayment + totalOfPayments;

  const schedule = amortization.schedule.map((row) => ({
    month: row.period,
    principal: row.principalPaid,
    interest: row.interestPaid,
    balance: row.balance,
  }));

  return {
    taxableAmount: round2(taxableAmount),
    salesTax: round2(salesTax),
    amountFinanced: round2(amountFinanced),
    monthlyPayment: round2(monthlyPayment),
    totalInterest: round2(totalInterest),
    totalOfPayments: round2(totalOfPayments),
    totalCost: round2(totalCost),
    payoffMonths: amortization.payoffPeriods,
    schedule,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
