/**
 * Student loan repayment-plan COMPARATOR (pure arithmetic, finance-adjacent).
 *
 * Federal student loan borrowers can repay the same balance under several plans
 * whose TOTAL cost differs enormously — fixed-payment plans (Standard, Extended)
 * pay the loan off and accrue ordinary interest; income-driven plans (IDR) set a
 * payment as a fraction of "discretionary income," can run for 20–25 years, may
 * leave a balance FORGIVEN at the horizon (taxable as income under current law),
 * and — under Public Service Loan Forgiveness (PSLF) — can forgive the remaining
 * balance TAX-FREE after 120 qualifying payments. This module computes all four
 * paths so a borrower can see the full picture and pick on the math, not the
 * monthly payment alone.
 *
 * ⚠️ ACCURACY DISCIPLINE (finance-adjacent):
 *   - Every rate, the poverty guideline, the discretionary multiplier, the IDR
 *     payment percentage, the forgiveness horizon, the income-growth rate, and
 *     the marginal tax rate are USER INPUTS with documented 2024 DEFAULTS — none
 *     are asserted facts baked into the math.
 *   - The 2024 default poverty guideline (15060) is the HHS figure for a
 *     one-person household in the 48 contiguous states. It really varies by
 *     family size and by state (Alaska/Hawaii differ). We expose it as a single
 *     input the household sets — the calculator does NOT look it up by
 *     size/state. Look up the correct HHS guideline for your situation.
 *   - The SAVE plan (and the 225% multiplier / 5% undergraduate floor it
 *     introduced) was under LEGAL CHALLENGE in 2024. Verify which plans are
 *     currently available at studentaid.gov before relying on any of this.
 *
 * The math, per plan:
 *
 *   STANDARD (10-yr) — fully amortized
 *     Reuses computeAmortization (12 payments/year) on loanBalance at
 *     interestRatePct over 10 years. monthlyPaymentYear1 = scheduled payment;
 *     totalPaid / totalInterest come straight from the engine; forgiven 0;
 *     monthsToPayoff = the schedule length (120 at a positive rate).
 *
 *   EXTENDED (25-yr) — fully amortized
 *     Same engine over `extendedYears` (default 25). (Real federal Extended
 *     requires a $30,000+ balance — documented, not hard-blocked here.)
 *
 *   INCOME-DRIVEN (IDR) — month-by-month simulation to a forgiveness horizon
 *     discretionaryIncome = max(0, agi − discretionaryMultiplierPct/100 × povertyGuideline)
 *     monthlyPaymentYear1  = discretionaryIncome × idrPaymentPct/100 / 12
 *     Simulate forgivenessYears × 12 months. Each month interest accrues
 *     (balance × monthlyRate); the payment is applied; the payment is RECOMPUTED
 *     once per year as income grows at annualIncomeGrowthPct (discretionary
 *     income grows → payment grows). The payment is CAPPED at the Standard
 *     monthly payment (a PAYE-style cap — a modeled simplification). If the
 *     balance reaches 0 before the horizon → paid off (monthsToPayoff set,
 *     forgiven 0). Otherwise the remaining balance is FORGIVEN at the horizon
 *     (forgivenAmount = balance; taxOnForgiveness = forgiven × marginalTaxRatePct/100).
 *     Negative amortization is simulated honestly — if the capped payment is less
 *     than the accruing interest, the balance grows.
 *
 *   IDR + PSLF — the same IDR payment simulation, but only 120 months (10 years),
 *     after which the remaining balance is forgiven TAX-FREE (taxOnForgiveness 0).
 *
 *   lowestNetCostPlan = the plan with the minimum netTotalCost
 *     (netTotalCost = totalPaid + taxOnForgiveness).
 *
 * Sources (used as dated 2024 context, not as advice):
 *   - 20 USC 1087e — Federal Direct Loan Program (repayment plans; PSLF at (m)):
 *       https://uscode.house.gov/view.xhtml?req=granuleid:USC-prelim-title20-section1087e
 *   - 34 CFR Part 685 — William D. Ford Federal Direct Loan Program (IDR,
 *     discretionary-income definition, SAVE at § 685.209):
 *       https://www.ecfr.gov/current/title-34/subtitle-B/chapter-VI/part-685
 *   - Federal Student Aid — Repayment Plans:
 *       https://studentaid.gov/manage-loans/repayment/plans
 *
 * Disclaimer: this calculator is educational and produces deterministic math. It
 * compares plans by cost; it makes NO prescriptive recommendation beyond a
 * math-based "lowest net cost" label. It does not model marriage/filing changes,
 * loan-specific interest subsidies (e.g. the SAVE subsidy), graduated schedules,
 * consolidation effects, or changes in tax law. Verify current plan availability
 * and your own figures at studentaid.gov before deciding anything.
 */

import { computeAmortization } from "./amortization";
import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface StudentLoanInputs {
  /** Current loan balance. Must be > 0. */
  loanBalance: number;
  /** Annual interest rate as a percent (e.g. 6 = 6%). Must be in [0, 20]. */
  interestRatePct: number;
  /** Adjusted Gross Income. Must be >= 0. */
  agi: number;
  /** Household / family size. Integer in [1, 12]. */
  familySize: number;
  /**
   * Federal poverty guideline (annual $) for the household. Must be > 0.
   * 2024 DEFAULT context: 15060 = HHS 2024 guideline for a one-person household
   * in the 48 contiguous states. It really scales by family size and differs in
   * Alaska/Hawaii — set the correct HHS figure for YOUR family size and state.
   */
  povertyGuideline: number;
  /**
   * Percent of the poverty guideline excluded when computing discretionary
   * income. 2024 DEFAULT 225 (SAVE / newer IBR). Set 150 for older IBR/PAYE/ICR.
   */
  discretionaryMultiplierPct?: number;
  /**
   * Percent of discretionary income paid annually under the IDR plan. 2024
   * DEFAULT 10. SAVE undergraduate is ~5.
   */
  idrPaymentPct?: number;
  /** IDR forgiveness horizon in years. DEFAULT 20 (25 for some plans). */
  forgivenessYears?: number;
  /** Annual income growth, percent. DEFAULT 3. */
  annualIncomeGrowthPct?: number;
  /** Marginal tax rate on the forgiven balance, percent. DEFAULT 22. */
  marginalTaxRatePct?: number;
  /** Extended-plan term in years. DEFAULT 25. */
  extendedYears?: number;
}

export interface RepaymentPlanResult {
  /** Plan label. */
  plan: string;
  /** Monthly payment in the first year. */
  monthlyPaymentYear1: number;
  /** Sum of payments actually made. */
  totalPaid: number;
  /**
   * Interest paid: totalPaid − principal portion repaid. For forgiven plans this
   * is the interest paid before forgiveness (under negative amortization, net
   * principal repaid is negative, so this equals interest accrued through the
   * horizon).
   */
  totalInterest: number;
  /** Months to full payoff; null if forgiven at the horizon rather than paid off. */
  monthsToPayoff: number | null;
  /** Balance forgiven at the horizon (0 for fully-amortized plans). */
  forgivenAmount: number;
  /** forgivenAmount × marginalTaxRatePct/100 (0 for PSLF — tax-free). */
  taxOnForgiveness: number;
  /** totalPaid + taxOnForgiveness. */
  netTotalCost: number;
}

export interface StudentLoanResult {
  /** Standard, Extended, Income-Driven (IDR), IDR + PSLF — in that order. */
  plans: RepaymentPlanResult[];
  /** Name of the plan with the minimum netTotalCost. */
  lowestNetCostPlan: string;
  /** max(0, agi − discretionaryMultiplierPct/100 × povertyGuideline). */
  discretionaryIncome: number;
}

/** 2024 default discretionary multiplier (SAVE / newer IBR), percent. */
export const DEFAULT_DISCRETIONARY_MULTIPLIER_PCT = 225;
/** 2024 default IDR payment share of discretionary income, percent. */
export const DEFAULT_IDR_PAYMENT_PCT = 10;
/** Default IDR forgiveness horizon, years. */
export const DEFAULT_FORGIVENESS_YEARS = 20;
/** Default annual income growth, percent. */
export const DEFAULT_ANNUAL_INCOME_GROWTH_PCT = 3;
/** Default marginal tax rate on forgiven balances, percent. */
export const DEFAULT_MARGINAL_TAX_RATE_PCT = 22;
/** Default Extended-plan term, years. */
export const DEFAULT_EXTENDED_YEARS = 25;

const STANDARD_YEARS = 10;
const PSLF_MONTHS = 120;
const PLAN_STANDARD = "Standard (10-yr)";
const PLAN_EXTENDED = "Extended (25-yr)";
const PLAN_IDR = "Income-Driven (IDR)";
const PLAN_PSLF = "IDR + PSLF";

export function computeStudentLoanRepayment(inputs: StudentLoanInputs): StudentLoanResult {
  const {
    loanBalance,
    interestRatePct,
    agi,
    familySize,
    povertyGuideline,
    discretionaryMultiplierPct = DEFAULT_DISCRETIONARY_MULTIPLIER_PCT,
    idrPaymentPct = DEFAULT_IDR_PAYMENT_PCT,
    forgivenessYears = DEFAULT_FORGIVENESS_YEARS,
    annualIncomeGrowthPct = DEFAULT_ANNUAL_INCOME_GROWTH_PCT,
    marginalTaxRatePct = DEFAULT_MARGINAL_TAX_RATE_PCT,
    extendedYears = DEFAULT_EXTENDED_YEARS,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertPositive(loanBalance, "loanBalance");

  assertFinite(interestRatePct, "interestRatePct");
  if (interestRatePct < 0 || interestRatePct > 20) {
    throw new RangeError(`interestRatePct must be between 0 and 20; got ${interestRatePct}`);
  }

  assertNonNegative(agi, "agi");

  assertFinite(familySize, "familySize");
  if (!Number.isInteger(familySize) || familySize < 1 || familySize > 12) {
    throw new RangeError(`familySize must be an integer between 1 and 12; got ${familySize}`);
  }

  assertPositive(povertyGuideline, "povertyGuideline");

  assertFinite(discretionaryMultiplierPct, "discretionaryMultiplierPct");
  if (discretionaryMultiplierPct < 0) {
    throw new RangeError(
      `discretionaryMultiplierPct must be >= 0; got ${discretionaryMultiplierPct}`,
    );
  }

  assertFinite(idrPaymentPct, "idrPaymentPct");
  if (idrPaymentPct <= 0 || idrPaymentPct > 100) {
    throw new RangeError(`idrPaymentPct must be in (0, 100]; got ${idrPaymentPct}`);
  }

  assertFinite(forgivenessYears, "forgivenessYears");
  if (!Number.isInteger(forgivenessYears) || forgivenessYears < 1 || forgivenessYears > 40) {
    throw new RangeError(
      `forgivenessYears must be an integer between 1 and 40; got ${forgivenessYears}`,
    );
  }

  assertFinite(annualIncomeGrowthPct, "annualIncomeGrowthPct");
  if (annualIncomeGrowthPct < -100) {
    throw new RangeError(`annualIncomeGrowthPct must be >= -100; got ${annualIncomeGrowthPct}`);
  }

  assertFinite(marginalTaxRatePct, "marginalTaxRatePct");
  if (marginalTaxRatePct < 0 || marginalTaxRatePct > 100) {
    throw new RangeError(`marginalTaxRatePct must be between 0 and 100; got ${marginalTaxRatePct}`);
  }

  assertFinite(extendedYears, "extendedYears");
  if (!Number.isInteger(extendedYears) || extendedYears < 1 || extendedYears > 40) {
    throw new RangeError(`extendedYears must be an integer between 1 and 40; got ${extendedYears}`);
  }

  // --- discretionary income (shared by both IDR variants) ----------------
  const discretionaryIncome = round2(
    Math.max(0, agi - (discretionaryMultiplierPct / 100) * povertyGuideline),
  );

  // --- STANDARD (10-yr) fully amortized ----------------------------------
  const standardAmort = computeAmortization({
    principal: loanBalance,
    annualRatePct: interestRatePct,
    termYears: STANDARD_YEARS,
    paymentsPerYear: 12,
  });
  const standardMonthly = standardAmort.scheduledPayment;
  const standard: RepaymentPlanResult = {
    plan: PLAN_STANDARD,
    monthlyPaymentYear1: standardMonthly,
    totalPaid: standardAmort.totalPaid,
    totalInterest: standardAmort.totalInterest,
    monthsToPayoff: standardAmort.payoffPeriods,
    forgivenAmount: 0,
    taxOnForgiveness: 0,
    netTotalCost: standardAmort.totalPaid,
  };

  // --- EXTENDED (25-yr) fully amortized ----------------------------------
  const extendedAmort = computeAmortization({
    principal: loanBalance,
    annualRatePct: interestRatePct,
    termYears: extendedYears,
    paymentsPerYear: 12,
  });
  const extended: RepaymentPlanResult = {
    plan: PLAN_EXTENDED,
    monthlyPaymentYear1: extendedAmort.scheduledPayment,
    totalPaid: extendedAmort.totalPaid,
    totalInterest: extendedAmort.totalInterest,
    monthsToPayoff: extendedAmort.payoffPeriods,
    forgivenAmount: 0,
    taxOnForgiveness: 0,
    netTotalCost: extendedAmort.totalPaid,
  };

  // --- INCOME-DRIVEN (IDR) -----------------------------------------------
  const idr = simulateIdr({
    plan: PLAN_IDR,
    loanBalance,
    interestRatePct,
    agi,
    discretionaryMultiplierPct,
    povertyGuideline,
    idrPaymentPct,
    annualIncomeGrowthPct,
    horizonMonths: forgivenessYears * 12,
    standardMonthlyCap: standardMonthly,
    marginalTaxRatePct,
    taxFreeForgiveness: false,
  });

  // --- IDR + PSLF (120 months, tax-free forgiveness) ---------------------
  const pslf = simulateIdr({
    plan: PLAN_PSLF,
    loanBalance,
    interestRatePct,
    agi,
    discretionaryMultiplierPct,
    povertyGuideline,
    idrPaymentPct,
    annualIncomeGrowthPct,
    horizonMonths: PSLF_MONTHS,
    standardMonthlyCap: standardMonthly,
    marginalTaxRatePct,
    taxFreeForgiveness: true,
  });

  const plans = [standard, extended, idr, pslf];

  // --- lowest net cost ---------------------------------------------------
  let lowest = plans[0]!;
  for (const p of plans) {
    if (p.netTotalCost < lowest.netTotalCost) lowest = p;
  }

  return {
    plans,
    lowestNetCostPlan: lowest.plan,
    discretionaryIncome,
  };
}

// ---------- IDR month-by-month simulation -------------------------------

interface IdrSimArgs {
  plan: string;
  loanBalance: number;
  interestRatePct: number;
  agi: number;
  discretionaryMultiplierPct: number;
  povertyGuideline: number;
  idrPaymentPct: number;
  annualIncomeGrowthPct: number;
  horizonMonths: number;
  standardMonthlyCap: number;
  marginalTaxRatePct: number;
  taxFreeForgiveness: boolean;
}

function simulateIdr(args: IdrSimArgs): RepaymentPlanResult {
  const {
    plan,
    loanBalance,
    interestRatePct,
    agi,
    discretionaryMultiplierPct,
    povertyGuideline,
    idrPaymentPct,
    annualIncomeGrowthPct,
    horizonMonths,
    standardMonthlyCap,
    marginalTaxRatePct,
    taxFreeForgiveness,
  } = args;

  const monthlyRate = interestRatePct / 100 / 12;
  const povertyFloor = (discretionaryMultiplierPct / 100) * povertyGuideline;

  // Payment for a given year's AGI: a fraction of discretionary income, capped
  // at what the Standard plan would charge (PAYE-style cap, modeled simplification).
  function paymentForAgi(currentAgi: number): number {
    const disc = Math.max(0, currentAgi - povertyFloor);
    const raw = (disc * idrPaymentPct) / 100 / 12;
    return Math.min(raw, standardMonthlyCap);
  }

  const monthlyPaymentYear1 = round2(paymentForAgi(agi));

  let balance = loanBalance;
  let currentAgi = agi;
  let totalPaid = 0;
  let principalRepaid = 0; // net; goes negative under negative amortization
  let monthsToPayoff: number | null = null;
  let payment = paymentForAgi(agi);

  for (let month = 1; month <= horizonMonths; month++) {
    // Recompute the payment at the start of each year (months 13, 25, ...) as
    // income grows. Discretionary income grows → the payment grows.
    if (month > 1 && (month - 1) % 12 === 0) {
      currentAgi = currentAgi * (1 + annualIncomeGrowthPct / 100);
      payment = paymentForAgi(currentAgi);
    }

    const interest = balance * monthlyRate;
    let principalPortion = payment - interest; // may be negative (neg amortization)
    let actualPayment = payment;

    // Never pay more than the remaining payoff (interest + remaining balance).
    if (principalPortion > balance) {
      principalPortion = balance;
      actualPayment = principalPortion + interest;
    }

    balance -= principalPortion; // negative principalPortion grows the balance
    principalRepaid += principalPortion;
    totalPaid += actualPayment;

    if (balance <= 0.005) {
      balance = 0;
      monthsToPayoff = month;
      break;
    }
  }

  const forgivenAmount = balance > 0 ? round2(balance) : 0;
  const taxOnForgiveness =
    taxFreeForgiveness || forgivenAmount === 0
      ? 0
      : round2((forgivenAmount * marginalTaxRatePct) / 100);

  const totalPaidR = round2(totalPaid);
  // Contract: totalInterest = totalPaid − principal portion repaid. Under
  // negative amortization principalRepaid is negative, so this equals the
  // interest paid (accrued) through the horizon.
  const totalInterest = round2(totalPaid - principalRepaid);
  const netTotalCost = round2(totalPaidR + taxOnForgiveness);

  return {
    plan,
    monthlyPaymentYear1,
    totalPaid: totalPaidR,
    totalInterest,
    monthsToPayoff,
    forgivenAmount,
    taxOnForgiveness,
    netTotalCost,
  };
}

// ---------- helpers -----------------------------------------------------

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}
