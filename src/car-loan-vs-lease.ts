/**
 * Car loan (BUY) vs. lease total-cost COMPARATOR (pure arithmetic).
 *
 * The lease-vs-buy decision is rarely settled by the monthly payment, because a
 * lease payment and a loan payment are not the same thing. A lease payment buys
 * only the depreciation you consume during the lease term plus a finance charge;
 * a loan payment buys the whole car, and at the end of the comparison window you
 * still OWN an asset worth something. This module computes the true cost of each
 * path over a single comparison window by netting out that asset.
 *
 * The math, per path, over `comparisonMonths`:
 *
 *   BUY (finance with a loan)
 *     monthly payment   = standard amortization of (vehiclePrice − loanDownPayment)
 *                         at loanAnnualRatePct over loanTermMonths
 *                         (reuses computeAmortization — the same engine the auto-
 *                          loan-amortization calculator uses).
 *     payments made     = monthly payment × min(comparisonMonths, loanTermMonths)
 *                         — once the loan is paid off, payments stop.
 *     loan balance      = remaining principal at the comparison month
 *                         (0 if the loan is paid off by then).
 *     equity at end     = estimatedResaleValue − loan balance
 *                         (what you could pocket by selling, net of payoff).
 *     net cost          = loanDownPayment + payments made − equity at end.
 *
 *   LEASE
 *     total paid        = leaseDownPayment
 *                         + leaseMonthlyPayment × min(comparisonMonths, leaseTermMonths)
 *                         + leaseDispositionFee  (only if the window reaches lease end).
 *     equity at end     = 0 (you return the car and own nothing).
 *     net cost          = total paid.
 *
 * The cheaper option is the path with the lower NET cost. The recommendation
 * STATES the arithmetic (which is cheaper, by how much) and the equity-vs-
 * flexibility tradeoff — it does NOT issue a blanket "you should buy" or "you
 * should lease" mandate, because that decision depends on factors this module
 * does not model (how long you keep cars, mileage habits, whether you want to
 * own, cash-flow constraints).
 *
 * Sources (consumer-leasing + auto-finance disclosure framework):
 *   - FTC — Consumer Leasing Act / Regulation M (the federal lease-disclosure
 *     rule governing capitalized cost, residual value, and end-of-lease terms):
 *       https://www.ftc.gov/
 *   - CFPB — Auto loans / leasing (Truth in Lending disclosures, APR, total of
 *     payments, and lease-vs-buy consumer guidance):
 *       https://www.consumerfinance.gov/consumer-tools/auto-loans/
 *
 * Disclaimer: this calculator is educational and produces deterministic math.
 * It does not recommend buying or leasing, a specific vehicle, lender, or lease
 * offer. The resale value is an ESTIMATE you supply; it excludes differences in
 * tax, insurance, and maintenance between the two paths unless those are equal.
 */

import { computeAmortization } from "./amortization";
import { assertNonNegative, assertPositive } from "./types";

export interface LoanVsLeaseInputs {
  /** Negotiated vehicle price (the same vehicle on both paths). Must be > 0. */
  vehiclePrice: number;
  /** Comparison window in months. Must be > 0 and an integer. */
  comparisonMonths: number;

  // --- loan (BUY) path ---------------------------------------------------
  /** Cash down on the purchase loan. Must be >= 0. */
  loanDownPayment: number;
  /** Loan APR as a percent (e.g. 6 = 6%). Must be >= 0. */
  loanAnnualRatePct: number;
  /** Loan term in months (e.g. 60). Must be > 0 and an integer. */
  loanTermMonths: number;
  /** Estimated vehicle resale/trade value at the comparison month. Must be >= 0. */
  estimatedResaleValue: number;

  // --- lease path --------------------------------------------------------
  /** Cash due at signing on the lease (cap cost reduction). Must be >= 0. */
  leaseDownPayment: number;
  /** Monthly lease payment. Must be >= 0. */
  leaseMonthlyPayment: number;
  /** Lease term in months (e.g. 36). Must be > 0 and an integer. */
  leaseTermMonths: number;
  /** Disposition fee charged at lease end. Must be >= 0. */
  leaseDispositionFee: number;
}

export interface LoanVsLeaseResult {
  loan: {
    /** Down payment + every monthly payment actually made in the window. */
    totalPaidOverTerm: number;
    /** estimatedResaleValue − remaining loan balance at the comparison month. */
    equityAtEnd: number;
    /** loanDownPayment + payments made − equity at end. */
    netCost: number;
    /** The amortized monthly loan payment. */
    monthlyPayment: number;
  };
  lease: {
    /** Down + monthly × months + disposition (if window reaches lease end). */
    totalPaidOverTerm: number;
    /** Always 0 — a lease builds no equity. */
    equityAtEnd: number;
    /** Equal to totalPaidOverTerm for a lease. */
    netCost: number;
  };
  /** Which path costs less on NET cost over the window. */
  cheaperOption: "loan" | "lease" | "tie";
  /** Absolute net-cost gap between the two paths (always >= 0). */
  netDifference: number;
  /**
   * Plain-language summary stating the arithmetic + the equity/flexibility
   * tradeoff. Makes NO blanket buy-or-lease recommendation.
   */
  recommendation: string;
}

export function computeLoanVsLease(inputs: LoanVsLeaseInputs): LoanVsLeaseResult {
  const {
    vehiclePrice,
    comparisonMonths,
    loanDownPayment,
    loanAnnualRatePct,
    loanTermMonths,
    estimatedResaleValue,
    leaseDownPayment,
    leaseMonthlyPayment,
    leaseTermMonths,
    leaseDispositionFee,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertPositive(vehiclePrice, "vehiclePrice");
  assertPositive(comparisonMonths, "comparisonMonths");
  if (!Number.isInteger(comparisonMonths)) {
    throw new RangeError(`comparisonMonths must be an integer; got ${comparisonMonths}`);
  }
  assertNonNegative(loanDownPayment, "loanDownPayment");
  assertNonNegative(loanAnnualRatePct, "loanAnnualRatePct");
  assertPositive(loanTermMonths, "loanTermMonths");
  if (!Number.isInteger(loanTermMonths)) {
    throw new RangeError(`loanTermMonths must be an integer; got ${loanTermMonths}`);
  }
  assertNonNegative(estimatedResaleValue, "estimatedResaleValue");
  assertNonNegative(leaseDownPayment, "leaseDownPayment");
  assertNonNegative(leaseMonthlyPayment, "leaseMonthlyPayment");
  assertPositive(leaseTermMonths, "leaseTermMonths");
  if (!Number.isInteger(leaseTermMonths)) {
    throw new RangeError(`leaseTermMonths must be an integer; got ${leaseTermMonths}`);
  }
  assertNonNegative(leaseDispositionFee, "leaseDispositionFee");

  const loanPrincipal = vehiclePrice - loanDownPayment;
  if (loanPrincipal <= 0) {
    throw new RangeError(
      `loanDownPayment (${loanDownPayment}) must be less than vehiclePrice (${vehiclePrice}) — ` +
        `nothing to finance otherwise.`,
    );
  }

  // --- loan (BUY) path ---------------------------------------------------
  // Reuse the standard amortization engine (monthly payments, 12/year). The
  // schedule's per-period balance gives us the remaining principal at the
  // comparison month; the scheduled payment gives us the monthly payment.
  const amort = computeAmortization({
    principal: loanPrincipal,
    annualRatePct: loanAnnualRatePct,
    termYears: loanTermMonths / 12,
    paymentsPerYear: 12,
  });

  const monthlyPayment = amort.scheduledPayment;
  const paymentsMadeCount = Math.min(comparisonMonths, loanTermMonths);
  const loanPaymentsMade = round2(monthlyPayment * paymentsMadeCount);

  // Remaining loan balance at the comparison month. If the comparison window
  // reaches (or exceeds) the schedule's payoff, the loan is gone → balance 0.
  const loanBalanceAtComparison =
    comparisonMonths >= amort.schedule.length
      ? 0
      : (amort.schedule[comparisonMonths - 1]?.balance ?? 0);

  // Equity = what you'd net by selling: resale value minus what you still owe.
  // Can go negative (under water) if you owe more than the car is worth.
  const loanEquityAtEnd = round2(estimatedResaleValue - loanBalanceAtComparison);
  const loanNetCost = round2(loanDownPayment + loanPaymentsMade - loanEquityAtEnd);
  const loanTotalPaidOverTerm = round2(loanDownPayment + loanPaymentsMade);

  // --- lease path --------------------------------------------------------
  const leaseMonthsPaid = Math.min(comparisonMonths, leaseTermMonths);
  const reachesLeaseEnd = comparisonMonths >= leaseTermMonths;
  const leaseTotalPaid = round2(
    leaseDownPayment +
      leaseMonthlyPayment * leaseMonthsPaid +
      (reachesLeaseEnd ? leaseDispositionFee : 0),
  );
  const leaseEquityAtEnd = 0;
  const leaseNetCost = leaseTotalPaid;

  // --- comparison --------------------------------------------------------
  const cheaperOption = cheaper(loanNetCost, leaseNetCost);
  const netDifference = round2(Math.abs(loanNetCost - leaseNetCost));

  const recommendation = buildRecommendation({
    cheaperOption,
    netDifference,
    loanNetCost,
    leaseNetCost,
    loanEquityAtEnd,
    comparisonMonths,
  });

  return {
    loan: {
      totalPaidOverTerm: loanTotalPaidOverTerm,
      equityAtEnd: loanEquityAtEnd,
      netCost: loanNetCost,
      monthlyPayment,
    },
    lease: {
      totalPaidOverTerm: leaseTotalPaid,
      equityAtEnd: leaseEquityAtEnd,
      netCost: leaseNetCost,
    },
    cheaperOption,
    netDifference,
    recommendation,
  };
}

// ---------- helpers -----------------------------------------------------

function cheaper(loanNet: number, leaseNet: number): "loan" | "lease" | "tie" {
  // Compare at cent precision; equal-to-the-cent is a tie.
  const a = Math.round(loanNet * 100);
  const b = Math.round(leaseNet * 100);
  if (a < b) return "loan";
  if (b < a) return "lease";
  return "tie";
}

function buildRecommendation(args: {
  cheaperOption: "loan" | "lease" | "tie";
  netDifference: number;
  loanNetCost: number;
  leaseNetCost: number;
  loanEquityAtEnd: number;
  comparisonMonths: number;
}): string {
  const {
    cheaperOption,
    netDifference,
    loanNetCost,
    leaseNetCost,
    loanEquityAtEnd,
    comparisonMonths,
  } = args;

  const equityNote =
    loanEquityAtEnd >= 0
      ? `Buying leaves you holding about ${usd(loanEquityAtEnd)} of equity at the end of the window (resale value minus what you still owe); leasing leaves you with nothing to show but the option to walk away.`
      : `Buying actually leaves you under water by about ${usd(Math.abs(loanEquityAtEnd))} at the end of the window (you would owe more than the car is worth); leasing carries no payoff risk but builds no equity either.`;

  const tail =
    "This is an arithmetic comparison of net cost over the window you entered. It is NOT a blanket " +
    "recommendation to buy or lease: the right answer also depends on how long you keep cars, how " +
    "many miles you drive, whether you want to own the vehicle outright, and your cash-flow " +
    "constraints. It also excludes any difference in tax, insurance, and maintenance between the two " +
    "paths unless those are equal. Treat the resale value as an estimate.";

  if (cheaperOption === "tie") {
    return (
      `Over ${comparisonMonths} months, buying and leasing land at essentially the same net cost ` +
      `(${usd(loanNetCost)} vs ${usd(leaseNetCost)}). ${equityNote} ${tail}`
    );
  }

  const label = cheaperOption === "loan" ? "Buying (the loan)" : "Leasing";
  return (
    `Over ${comparisonMonths} months, ${label.toLowerCase()} is cheaper by about ${usd(netDifference)} ` +
    `on net cost (${usd(loanNetCost)} to buy vs ${usd(leaseNetCost)} to lease). ${equityNote} ${tail}`
  );
}

function usd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}
