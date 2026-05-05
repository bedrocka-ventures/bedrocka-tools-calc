/**
 * Standard loan amortization.
 *
 * Formula: M = P × [r(1+r)^n] / [(1+r)^n - 1]
 *   where
 *     P = principal (net of origination fee if financed separately),
 *     r = periodic interest rate = annualRatePct / 100 / paymentsPerYear,
 *     n = total number of payments = termYears × paymentsPerYear.
 *
 * Edge cases handled:
 *   - r = 0 → straight-line payment = P / n
 *   - extraPaymentPerPeriod can shorten the schedule
 *   - Final payment is reduced if the prior balance + interest < scheduled payment
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface AmortizationInputs {
  /** Loan amount. Must be > 0. */
  principal: number;
  /** Annual nominal rate as a percent, e.g. 8.5 means 8.5 %. Must be >= 0. */
  annualRatePct: number;
  /** Term in years. Must be > 0. */
  termYears: number;
  /** 12 = monthly, 26 = biweekly, 52 = weekly, 1 = annual. Must be > 0 and integer. */
  paymentsPerYear: number;
  /** Optional origination fee. `percent` is a percent of principal (e.g. 1 = 1%). */
  originationFee?: { type: "percent" | "flat"; amount: number };
  /** Optional extra principal payment applied every period. Must be >= 0 if given. */
  extraPaymentPerPeriod?: number;
}

export interface AmortizationRow {
  period: number;
  paymentDate?: string;
  scheduledPayment: number;
  extraPayment: number;
  principalPaid: number;
  interestPaid: number;
  balance: number;
}

export interface AmortizationResult {
  scheduledPayment: number;
  totalPaid: number;
  totalInterest: number;
  totalFees: number;
  payoffPeriods: number;
  payoffYears: number;
  schedule: AmortizationRow[];
  interestByYear: { year: number; interest: number; principal: number }[];
}

const DEFAULT_MAX_PERIODS = 100_000;

/**
 * Compute the standard amortization schedule with optional extra payments and
 * origination fee. Dates are not returned unless caller extends this later —
 * kept off the hot path to avoid timezone bugs.
 */
export function computeAmortization(inputs: AmortizationInputs): AmortizationResult {
  const {
    principal,
    annualRatePct,
    termYears,
    paymentsPerYear,
    originationFee,
    extraPaymentPerPeriod = 0,
  } = inputs;

  assertPositive(principal, "principal");
  assertNonNegative(annualRatePct, "annualRatePct");
  assertPositive(termYears, "termYears");
  assertPositive(paymentsPerYear, "paymentsPerYear");
  if (!Number.isInteger(paymentsPerYear)) {
    throw new RangeError(`paymentsPerYear must be an integer; got ${paymentsPerYear}`);
  }
  assertNonNegative(extraPaymentPerPeriod, "extraPaymentPerPeriod");

  let fee = 0;
  if (originationFee) {
    assertFinite(originationFee.amount, "originationFee.amount");
    if (originationFee.amount < 0) {
      throw new RangeError(`originationFee.amount must be >= 0; got ${originationFee.amount}`);
    }
    fee =
      originationFee.type === "percent"
        ? principal * (originationFee.amount / 100)
        : originationFee.amount;
  }

  const periodicRate = annualRatePct / 100 / paymentsPerYear;
  const totalPeriods = Math.round(termYears * paymentsPerYear);
  if (totalPeriods < 1) {
    throw new RangeError(
      `termYears × paymentsPerYear must produce at least 1 period; got ${totalPeriods}`,
    );
  }
  if (totalPeriods > DEFAULT_MAX_PERIODS) {
    throw new RangeError(
      `Schedule would exceed ${DEFAULT_MAX_PERIODS} periods; refusing. Check termYears/paymentsPerYear.`,
    );
  }

  // Core payment formula; zero-rate falls back to straight-line.
  const scheduledPayment =
    periodicRate === 0
      ? principal / totalPeriods
      : (principal * (periodicRate * Math.pow(1 + periodicRate, totalPeriods))) /
        (Math.pow(1 + periodicRate, totalPeriods) - 1);

  if (!Number.isFinite(scheduledPayment)) {
    throw new RangeError(
      `Scheduled payment is non-finite (overflow?) — inputs produced: ${scheduledPayment}`,
    );
  }

  const schedule: AmortizationRow[] = [];
  let balance = principal;
  let totalInterest = 0;
  let totalPrincipalPaid = 0;

  for (let period = 1; period <= totalPeriods && balance > 0; period++) {
    const interest = balance * periodicRate;
    // The "natural" principal portion of the scheduled payment this period.
    let principalPortion = scheduledPayment - interest;
    let extra = extraPaymentPerPeriod;

    // Never apply more than the remaining balance.
    if (principalPortion > balance) {
      principalPortion = balance;
      extra = 0;
    } else if (principalPortion + extra > balance) {
      extra = balance - principalPortion;
    }

    // Actual payment this period (may be smaller than scheduledPayment on
    // final period, when extras + principal exceed remaining balance).
    const actualScheduled = principalPortion + interest;
    const newBalance = balance - principalPortion - extra;
    totalInterest += interest;
    totalPrincipalPaid += principalPortion + extra;

    schedule.push({
      period,
      scheduledPayment: round2(actualScheduled),
      extraPayment: round2(extra),
      principalPaid: round2(principalPortion + extra),
      interestPaid: round2(interest),
      balance: round2(Math.max(newBalance, 0)),
    });

    balance = newBalance;
  }

  const payoffPeriods = schedule.length;
  const payoffYears = payoffPeriods / paymentsPerYear;

  const interestByYear = aggregateByYear(schedule, paymentsPerYear);

  return {
    scheduledPayment: round2(scheduledPayment),
    totalPaid: round2(totalPrincipalPaid + totalInterest + fee),
    totalInterest: round2(totalInterest),
    totalFees: round2(fee),
    payoffPeriods,
    payoffYears: round4(payoffYears),
    schedule,
    interestByYear,
  };
}

function aggregateByYear(
  schedule: AmortizationRow[],
  paymentsPerYear: number,
): { year: number; interest: number; principal: number }[] {
  const map = new Map<number, { interest: number; principal: number }>();
  for (const row of schedule) {
    const year = Math.ceil(row.period / paymentsPerYear);
    const bucket = map.get(year) ?? { interest: 0, principal: 0 };
    bucket.interest += row.interestPaid;
    bucket.principal += row.principalPaid;
    map.set(year, bucket);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, v]) => ({
      year,
      interest: round2(v.interest),
      principal: round2(v.principal),
    }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
