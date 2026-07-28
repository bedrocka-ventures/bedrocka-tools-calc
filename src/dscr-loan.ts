/**
 * DSCR (Debt Service Coverage Ratio) loan calculator.
 *
 * Investment-property DSCR loans qualify the property, not the borrower.
 * The lender's underwriting question is: does the property's NOI (Net
 * Operating Income) cover annual debt service at the lender's required
 * floor (typically 1.0×, 1.20×, or 1.25×)?
 *
 * This calculator answers two questions:
 *
 *   1. Given a target loan amount + rate + amortization, does the
 *      property's NOI support the lender's DSCR floor? Returns
 *      qualifying status + actual DSCR + headroom against the floor.
 *
 *   2. What's the maximum loan amount the property can support at the
 *      lender's DSCR floor? Solves for the loan amount that produces
 *      DSCR = floor.
 *
 * Plus the all-in cost picture: nominal interest rate vs. true APR
 * with origination points + lender fees over the actual hold period
 * (most DSCR products are 30-year amortization but most borrowers
 * exit / refi at year 5-7, so the points cost amortizes over a
 * shorter window than the loan term).
 *
 * Plus prepayment penalty math: most DSCR loans have step-down
 * prepay penalties (5-4-3-2-1 typical, meaning 5% in year 1, 4% in
 * year 2, etc.). Penalty cost is meaningful if you anticipate
 * refinancing or selling before the prepay schedule expires.
 *
 * Sources:
 *   - Fannie Mae Selling Guide §B6 — multifamily underwriting + DSCR
 *     thresholds (1.20× standard, 1.25× conservative; DSCR loans on
 *     small residential go as low as 1.0×):
 *       https://selling-guide.fanniemae.com/sel/b6
 *   - Industry-standard DSCR loan term sheets — pricing typically
 *     runs 1-1.5% above conforming Fannie Mae investment-property
 *     rates due to non-conforming risk + non-recourse structure on
 *     larger deals.
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed mortgage originator. Final loan terms are determined by
 * the lender's underwriting, your specific property, and current
 * market conditions.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface DSCRLoanInputs {
  /** Property's annual NOI (Net Operating Income — gross rent minus
   *  vacancy minus operating expenses; pre-debt-service, pre-CapEx,
   *  pre-tax). */
  annualNOI: number;
  /** Target loan amount (use 0 to solve for max loan instead). */
  loanAmount: number;
  /** Annual interest rate (percent). */
  annualInterestRatePct: number;
  /** Amortization period in years (typically 30 for DSCR loans). */
  amortizationYears: number;
  /** Lender's required DSCR floor. Typical: 1.0× (aggressive), 1.20×
   *  (standard), 1.25× (conservative). */
  dscrFloor: number;
  /** Origination points as a percentage of loan amount. Typical: 1-2%. */
  originationPointsPct?: number;
  /** Other lender fees in dollars (doc prep, processing, etc). */
  lenderFees?: number;
  /** Expected hold period in years (drives true APR over actual hold).
   *  Default 5 — typical DSCR-loan exit at refinance or sale. */
  expectedHoldYears?: number;
  /** Prepayment penalty schedule. Year-by-year percentages: e.g.,
   *  [5, 4, 3, 2, 1] for a standard 5-year step-down. */
  prepayPenaltySchedulePct?: number[];
  /** Year you anticipate exiting (for prepay-penalty cost calc). */
  anticipatedExitYear?: number;
}

export interface DSCRLoanResult {
  /** Actual DSCR at the requested loan amount. */
  actualDSCR: number;
  /** Whether the actual DSCR meets the lender's floor. */
  qualifies: boolean;
  /** Headroom against the floor (DSCR − floor; negative means below). */
  dscrHeadroom: number;
  /** Maximum loan amount supportable at the lender's DSCR floor. */
  maxLoanAtFloor: number;
  /** Monthly principal + interest payment on requested loan amount. */
  monthlyPI: number;
  /** Annual debt service. */
  annualDebtService: number;
  /** Origination points cost in dollars. */
  originationPoints: number;
  /** Total upfront cost (points + lender fees). */
  totalUpfrontCost: number;
  /** True APR over the actual expected hold period — incorporates
   *  origination points + lender fees amortized over hold years (NOT
   *  full amortization term). This is meaningfully higher than nominal
   *  rate when borrower exits early. */
  trueAPROverHoldPct: number;
  /** Prepayment penalty cost if exiting at anticipatedExitYear. */
  prepayPenaltyCost?: number;
  /** Plain-English commentary on qualification + cost. */
  commentary: string;
}

const DEFAULT_HOLD_YEARS = 5;

export function computeDSCRLoan(inputs: DSCRLoanInputs): DSCRLoanResult {
  const {
    annualNOI,
    loanAmount,
    annualInterestRatePct,
    amortizationYears,
    dscrFloor,
    originationPointsPct = 0,
    lenderFees = 0,
    expectedHoldYears = DEFAULT_HOLD_YEARS,
    prepayPenaltySchedulePct,
    anticipatedExitYear,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(annualNOI, "annualNOI");
  assertNonNegative(loanAmount, "loanAmount");
  assertNonNegative(annualInterestRatePct, "annualInterestRatePct");
  assertPositive(amortizationYears, "amortizationYears");
  assertPositive(dscrFloor, "dscrFloor");
  if (dscrFloor < 0.5 || dscrFloor > 3) {
    throw new RangeError(
      `dscrFloor outside reasonable range (0.5-3.0); got ${dscrFloor}`,
    );
  }
  assertNonNegative(originationPointsPct, "originationPointsPct");
  assertNonNegative(lenderFees, "lenderFees");
  assertPositive(expectedHoldYears, "expectedHoldYears");
  if (anticipatedExitYear !== undefined) {
    assertPositive(anticipatedExitYear, "anticipatedExitYear");
  }

  // --- Annual debt service on requested loan ----------------------------
  const annualDebtService = computeAnnualDebtService(
    loanAmount,
    annualInterestRatePct,
    amortizationYears,
  );

  // --- Actual DSCR ------------------------------------------------------
  const actualDSCR =
    annualDebtService === 0 ? Infinity : annualNOI / annualDebtService;

  const qualifies = actualDSCR >= dscrFloor;
  const dscrHeadroom = actualDSCR === Infinity ? Infinity : actualDSCR - dscrFloor;

  // --- Max loan supportable at floor ------------------------------------
  // Solve: NOI / debt_service(maxLoan) = dscrFloor
  // → debt_service(maxLoan) = NOI / dscrFloor
  // → maxLoan = solve_inverse_amortization(NOI / dscrFloor)
  const maxAnnualDebtService = annualNOI / dscrFloor;
  const maxLoanAtFloor = solveLoanFromDebtService(
    maxAnnualDebtService,
    annualInterestRatePct,
    amortizationYears,
  );

  // --- Monthly P&I on requested loan ------------------------------------
  const monthlyPI = annualDebtService / 12;

  // --- Origination + fees ----------------------------------------------
  const originationPoints = loanAmount * (originationPointsPct / 100);
  const totalUpfrontCost = originationPoints + lenderFees;

  // --- True APR over actual hold period ---------------------------------
  // True APR = nominal rate + (upfront cost amortized over hold years)
  //         ≈ nominal + (totalUpfrontCost / loanAmount) × (1 / holdYears) × 100
  // This is an approximation; precise calc would IRR the cash flows.
  const upfrontCostAsPctOfLoan =
    loanAmount === 0 ? 0 : (totalUpfrontCost / loanAmount) * 100;
  const trueAPROverHoldPct =
    annualInterestRatePct + upfrontCostAsPctOfLoan / expectedHoldYears;

  // --- Prepayment penalty cost ------------------------------------------
  let prepayPenaltyCost: number | undefined;
  if (
    prepayPenaltySchedulePct &&
    anticipatedExitYear !== undefined &&
    anticipatedExitYear >= 1 &&
    anticipatedExitYear <= prepayPenaltySchedulePct.length
  ) {
    // Penalty is applied to outstanding loan balance at exit
    const outstandingBalance = computeLoanBalanceAfterMonths(
      loanAmount,
      annualInterestRatePct,
      amortizationYears,
      anticipatedExitYear * 12,
    );
    const penaltyPct = prepayPenaltySchedulePct[anticipatedExitYear - 1] ?? 0;
    prepayPenaltyCost = outstandingBalance * (penaltyPct / 100);
  } else if (
    prepayPenaltySchedulePct &&
    anticipatedExitYear !== undefined &&
    anticipatedExitYear > prepayPenaltySchedulePct.length
  ) {
    // Exit after the prepay schedule has expired — no penalty
    prepayPenaltyCost = 0;
  }

  // --- Commentary -------------------------------------------------------
  let commentary: string;
  if (loanAmount === 0) {
    commentary = `Solving for max loan at ${dscrFloor.toFixed(2)}× DSCR floor: NOI of ${formatUsd(annualNOI)} supports up to ${formatUsd(maxLoanAtFloor)} of debt at ${annualInterestRatePct.toFixed(2)}% / ${amortizationYears}y amortization.`;
  } else if (qualifies) {
    if (dscrHeadroom > 0.30) {
      commentary = `Qualifies comfortably. Actual DSCR ${actualDSCR.toFixed(2)}× vs floor ${dscrFloor.toFixed(2)}× (${dscrHeadroom.toFixed(2)}× headroom). The property could support up to ${formatUsd(maxLoanAtFloor)} at the floor — meaningful borrowing capacity beyond requested ${formatUsd(loanAmount)}.`;
    } else {
      commentary = `Qualifies, but tight. Actual DSCR ${actualDSCR.toFixed(2)}× vs floor ${dscrFloor.toFixed(2)}× (only ${dscrHeadroom.toFixed(2)}× headroom). Small NOI surprises (vacancy uptick, rent reset, expense inflation) can push the deal under-water on debt service. Consider lower loan or higher DSCR floor for cushion.`;
    }
  } else {
    const shortfall = (dscrFloor - actualDSCR) * annualDebtService;
    commentary = `Does NOT qualify at this loan amount. Actual DSCR ${actualDSCR.toFixed(2)}× falls short of ${dscrFloor.toFixed(2)}× floor by ${(dscrFloor - actualDSCR).toFixed(2)}×. The NOI shortfall to qualify: ${formatUsd(shortfall)}/yr. Either raise rent / cut expenses (increase NOI) or lower the loan amount to ${formatUsd(maxLoanAtFloor)}.`;
  }

  return {
    actualDSCR: actualDSCR === Infinity ? Infinity : round4(actualDSCR),
    qualifies,
    dscrHeadroom: dscrHeadroom === Infinity ? Infinity : round4(dscrHeadroom),
    maxLoanAtFloor: round0(maxLoanAtFloor),
    monthlyPI: round0(monthlyPI),
    annualDebtService: round0(annualDebtService),
    originationPoints: round0(originationPoints),
    totalUpfrontCost: round0(totalUpfrontCost),
    trueAPROverHoldPct: round4(trueAPROverHoldPct),
    prepayPenaltyCost:
      prepayPenaltyCost === undefined ? undefined : round0(prepayPenaltyCost),
    commentary,
  };
}

/** Standard mortgage P&I formula. */
function computeAnnualDebtService(
  loanAmount: number,
  annualInterestRatePct: number,
  amortizationYears: number,
): number {
  if (loanAmount === 0) return 0;
  const monthlyRate = annualInterestRatePct / 100 / 12;
  const totalPayments = amortizationYears * 12;
  if (monthlyRate === 0) return loanAmount / amortizationYears;
  const monthlyPayment =
    (loanAmount * (monthlyRate * Math.pow(1 + monthlyRate, totalPayments))) /
    (Math.pow(1 + monthlyRate, totalPayments) - 1);
  return monthlyPayment * 12;
}

/**
 * Inverse mortgage formula: given target annual debt service + rate +
 * amortization, return the loan amount that produces that debt service.
 *   loanAmount = annualDS / mortgageConstant
 *   mortgageConstant = monthly P&I per $1 of loan × 12
 */
function solveLoanFromDebtService(
  annualDebtService: number,
  annualInterestRatePct: number,
  amortizationYears: number,
): number {
  if (annualDebtService <= 0) return 0;
  const monthlyRate = annualInterestRatePct / 100 / 12;
  const totalPayments = amortizationYears * 12;
  if (monthlyRate === 0) return annualDebtService * amortizationYears;
  const monthlyPaymentPerDollar =
    (monthlyRate * Math.pow(1 + monthlyRate, totalPayments)) /
    (Math.pow(1 + monthlyRate, totalPayments) - 1);
  const mortgageConstant = monthlyPaymentPerDollar * 12;
  return annualDebtService / mortgageConstant;
}

/** Standard amortization formula for outstanding balance after N payments. */
function computeLoanBalanceAfterMonths(
  initialBalance: number,
  annualInterestRatePct: number,
  amortizationYears: number,
  paymentsMade: number,
): number {
  if (initialBalance === 0) return 0;
  const monthlyRate = annualInterestRatePct / 100 / 12;
  const totalPayments = amortizationYears * 12;
  if (monthlyRate === 0) {
    const principalPerPayment = initialBalance / totalPayments;
    return Math.max(0, initialBalance - principalPerPayment * paymentsMade);
  }
  const monthlyPayment =
    (initialBalance * (monthlyRate * Math.pow(1 + monthlyRate, totalPayments))) /
    (Math.pow(1 + monthlyRate, totalPayments) - 1);
  const balance =
    initialBalance * Math.pow(1 + monthlyRate, paymentsMade) -
    monthlyPayment *
      ((Math.pow(1 + monthlyRate, paymentsMade) - 1) / monthlyRate);
  return Math.max(0, balance);
}

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function round0(n: number): number {
  return Math.round(n);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
