/**
 * Thin wrapper around `computeAmortization` that returns the UI-friendly
 * shape most business-loan calculator pages need, plus a side-by-side
 * comparison helper for "with vs. without extra payment."
 */

import type { AmortizationInputs, AmortizationResult } from "./amortization";
import { computeAmortization } from "./amortization";

export interface BusinessLoanInputs {
  loanAmount: number;
  /** Percent (e.g. 9.5 for 9.5%). */
  interestRatePct: number;
  /** Term in years. */
  termYears: number;
  /** Default: 12 (monthly). */
  paymentsPerYear?: number;
  /** Optional extra principal applied every period. */
  extraPaymentPerPeriod?: number;
  originationFee?: AmortizationInputs["originationFee"];
}

export interface BusinessLoanResult {
  monthlyPayment: number;
  totalInterest: number;
  totalCost: number;
  totalFees: number;
  payoffYears: number;
  /** Full amortization schedule (UI can paginate). */
  amortization: AmortizationResult;
}

export function computeBusinessLoan(inputs: BusinessLoanInputs): BusinessLoanResult {
  const {
    loanAmount,
    interestRatePct,
    termYears,
    paymentsPerYear = 12,
    extraPaymentPerPeriod,
    originationFee,
  } = inputs;

  const amortization = computeAmortization({
    principal: loanAmount,
    annualRatePct: interestRatePct,
    termYears,
    paymentsPerYear,
    extraPaymentPerPeriod,
    originationFee,
  });

  return {
    monthlyPayment: amortization.scheduledPayment,
    totalInterest: amortization.totalInterest,
    totalCost: amortization.totalPaid,
    totalFees: amortization.totalFees,
    payoffYears: amortization.payoffYears,
    amortization,
  };
}

export interface ExtraPaymentComparison {
  baseline: BusinessLoanResult;
  withExtra: BusinessLoanResult;
  /** Dollars saved in total interest. */
  interestSaved: number;
  /** Years shaved off the schedule. */
  yearsSaved: number;
  /** Months shaved off the schedule. */
  periodsSaved: number;
}

/**
 * Produce a side-by-side comparison of the same loan with and without an
 * additional principal payment each period. Useful for "what if I paid $X
 * extra per month?" sections on business-loan tool pages.
 */
export function compareExtraPayment(
  inputs: BusinessLoanInputs,
  extraPaymentPerPeriod: number,
): ExtraPaymentComparison {
  const baseline = computeBusinessLoan({ ...inputs, extraPaymentPerPeriod: 0 });
  const withExtra = computeBusinessLoan({ ...inputs, extraPaymentPerPeriod });

  return {
    baseline,
    withExtra,
    interestSaved: round2(baseline.totalInterest - withExtra.totalInterest),
    yearsSaved: round4(baseline.payoffYears - withExtra.payoffYears),
    periodsSaved:
      baseline.amortization.payoffPeriods - withExtra.amortization.payoffPeriods,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
