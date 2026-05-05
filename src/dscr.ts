/**
 * Debt Service Coverage Ratio (DSCR) calculator.
 *
 *   DSCR                = Net Operating Income (NOI) ÷ Annual Debt Service
 *   NOI                 = Property Income − Property Operating Expenses
 *                         (excludes mortgage P&I, depreciation, income tax, capex)
 *   Effective Gross Inc = Gross Rental Income × (1 − Vacancy Rate) + Other Income
 *   NOI (detailed)      = EGI − Operating Expenses
 *   Annual Debt Service = Monthly P&I × 12
 *
 * Standard mortgage payment formula:
 *   M = P × [r(1+r)^n] / [(1+r)^n − 1]
 *     where r = monthly rate (annual %/100/12), n = total months, P = principal.
 *
 * Tier thresholds (industry-standard CRE / SBA underwriting):
 *   excellent      ≥ 1.40
 *   qualifying     1.20 – < 1.40   (most CRE lenders' floor; SBA 504 wants 1.25)
 *   marginal       1.00 – < 1.20   (positive cash flow but rejected by most CRE)
 *   non-qualifying 0    – < 1.00   (cash flow doesn't cover debt; universally rejected)
 *   negative       NOI ≤ 0          (property loses money before debt; DSCR ≤ 0)
 *
 * References:
 *   Fannie Mae Multifamily Selling Guide §B6: https://www.fanniemae.com/multifamily/selling-guide
 *   SBA SOP 50 10 6: https://www.sba.gov/document/sop-50-10-6-lender-and-development-company-loan-programs
 *   Investor.gov DSCR overview: https://www.investor.gov
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** Industry-standard CRE qualifying floor (most banks; Fannie Mae Multifamily). */
export const DSCR_QUALIFYING_THRESHOLD = 1.2;

/** Simple-mode inputs: caller has already computed NOI + annual debt service. */
export interface DscrSimpleInputs {
  /** Net Operating Income (annual, USD). May be negative — flagged as "negative" tier. */
  noi: number;
  /** Annual debt service (annual P&I, USD). Must be ≥ 0. */
  annualDebtService: number;
}

/** Detailed-mode inputs: derive NOI + debt service from underlying components. */
export interface DscrDetailedInputs {
  /** Annual gross rental income at 100% occupancy (USD). */
  grossRentalIncome: number;
  /** Vacancy rate as a decimal (0.05 = 5%). 0 ≤ rate ≤ 1. */
  vacancyRate: number;
  /** Other annual income — laundry, parking, fees (USD). Optional. */
  otherIncome?: number;
  /** Annual operating expenses — taxes, insurance, mgmt, repairs, utilities (USD). */
  operatingExpenses: number;
  /** Loan principal (USD). Must be > 0. */
  loanAmount: number;
  /** Annual interest rate as a percent (e.g. 7.5 means 7.5%). 0 ≤ rate ≤ 50. */
  interestRate: number;
  /** Loan amortization term in years. Must be a positive integer. */
  loanTermYears: number;
}

/**
 * Combined input type. Caller may pass simple-mode keys, detailed-mode keys, or
 * both. When both are present we prefer simple mode (caller passed the final
 * figures and likely doesn't want them re-derived).
 */
export type DscrInputs =
  | DscrSimpleInputs
  | DscrDetailedInputs
  | (DscrSimpleInputs & DscrDetailedInputs);

export type DscrTier =
  | "excellent"
  | "qualifying"
  | "marginal"
  | "non-qualifying"
  | "negative";

export interface DscrResult {
  /** The ratio. May be Infinity (zero debt service), or negative when NOI < 0. */
  dscr: number;
  /** Net Operating Income (annual) — passed through in simple mode, derived in detailed mode. */
  noi: number;
  /** Annual debt service (annual P&I). */
  annualDebtService: number;
  /** Effective gross income (gross rents × (1 − vacancy) + other income). Only in detailed mode. */
  effectiveGrossIncome: number | null;
  /** Monthly P&I payment. */
  monthlyDebtService: number;
  tier: DscrTier;
  /** The standard CRE qualifying floor (1.20). Returned alongside for UI display. */
  qualifyingThreshold: number;
  /** NOI minus annual debt service — annual dollar cushion (positive) or deficit (negative). */
  surplusOrShortfall: number;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

function hasSimpleInputs(
  inputs: DscrInputs,
): inputs is DscrSimpleInputs | (DscrSimpleInputs & DscrDetailedInputs) {
  return (
    typeof (inputs as DscrSimpleInputs).noi === "number" &&
    typeof (inputs as DscrSimpleInputs).annualDebtService === "number"
  );
}

function hasDetailedInputs(
  inputs: DscrInputs,
): inputs is DscrDetailedInputs | (DscrSimpleInputs & DscrDetailedInputs) {
  const i = inputs as DscrDetailedInputs;
  return (
    typeof i.grossRentalIncome === "number" &&
    typeof i.vacancyRate === "number" &&
    typeof i.operatingExpenses === "number" &&
    typeof i.loanAmount === "number" &&
    typeof i.interestRate === "number" &&
    typeof i.loanTermYears === "number"
  );
}

/**
 * Standard amortizing mortgage payment. Pure function — no rounding inside the
 * formula so callers downstream control display precision.
 */
export function computeMortgagePayment(
  principal: number,
  annualRatePct: number,
  termYears: number,
): number {
  assertPositive(principal, "loanAmount");
  assertFinite(annualRatePct, "interestRate");
  if (annualRatePct < 0 || annualRatePct > 50) {
    throw new RangeError(
      `interestRate must be between 0 and 50 (percent); got ${annualRatePct}`,
    );
  }
  assertPositive(termYears, "loanTermYears");
  if (!Number.isInteger(termYears)) {
    throw new RangeError(`loanTermYears must be a positive integer; got ${termYears}`);
  }

  const r = annualRatePct / 100 / 12;
  const n = termYears * 12;

  if (r === 0) {
    return principal / n;
  }

  const compounded = Math.pow(1 + r, n);
  return (principal * (r * compounded)) / (compounded - 1);
}

function classifyTier(dscr: number, noi: number, annualDebtService: number): DscrTier {
  // Negative tier covers NOI ≤ 0 — property loses money before debt service.
  if (noi <= 0) {
    // Edge case: NOI = 0 with positive debt service → DSCR = 0 → "non-qualifying".
    // Only flag "negative" when NOI is strictly < 0.
    if (noi < 0) return "negative";
    if (annualDebtService > 0) return "non-qualifying";
    // NOI = 0 AND debt service = 0 — degenerate. Treat as non-qualifying.
    return "non-qualifying";
  }

  // NOI > 0 from here.
  if (annualDebtService === 0) {
    // Infinite DSCR — no debt to service. Treat as excellent.
    return "excellent";
  }

  if (dscr >= 1.4) return "excellent";
  if (dscr >= 1.2) return "qualifying";
  if (dscr >= 1.0) return "marginal";
  return "non-qualifying";
}

export function computeDscr(inputs: DscrInputs): DscrResult {
  const simpleProvided = hasSimpleInputs(inputs);
  const detailedProvided = hasDetailedInputs(inputs);

  if (!simpleProvided && !detailedProvided) {
    throw new RangeError(
      "computeDscr: provide either { noi, annualDebtService } (simple mode) or the full detailed-mode input set.",
    );
  }

  let noi: number;
  let annualDebtService: number;
  let monthlyDebtService: number;
  let effectiveGrossIncome: number | null = null;

  // Simple mode wins when both are provided — caller passed final figures.
  if (simpleProvided) {
    const { noi: simpleNoi, annualDebtService: simpleDs } = inputs as DscrSimpleInputs;
    assertFinite(simpleNoi, "noi");
    assertNonNegative(simpleDs, "annualDebtService");

    noi = simpleNoi;
    annualDebtService = simpleDs;
    monthlyDebtService = annualDebtService / 12;
  } else {
    // Detailed mode — derive NOI and debt service.
    const det = inputs as DscrDetailedInputs;
    const {
      grossRentalIncome,
      vacancyRate,
      otherIncome = 0,
      operatingExpenses,
      loanAmount,
      interestRate,
      loanTermYears,
    } = det;

    assertNonNegative(grossRentalIncome, "grossRentalIncome");
    assertFinite(vacancyRate, "vacancyRate");
    if (vacancyRate < 0 || vacancyRate > 1) {
      throw new RangeError(`vacancyRate must be between 0 and 1; got ${vacancyRate}`);
    }
    assertNonNegative(otherIncome, "otherIncome");
    assertNonNegative(operatingExpenses, "operatingExpenses");

    effectiveGrossIncome =
      grossRentalIncome * (1 - vacancyRate) + otherIncome;
    noi = effectiveGrossIncome - operatingExpenses;

    monthlyDebtService = computeMortgagePayment(
      loanAmount,
      interestRate,
      loanTermYears,
    );
    annualDebtService = monthlyDebtService * 12;
  }

  let dscr: number;
  if (annualDebtService === 0) {
    // No debt to service. Mathematically Infinity for any positive NOI; 0 for
    // NOI = 0; -Infinity for NOI < 0 by sign. We surface Infinity for the
    // "no debt" case and let the tier classifier handle the NOI sign separately.
    if (noi > 0) {
      dscr = Infinity;
    } else if (noi === 0) {
      dscr = 0;
    } else {
      dscr = -Infinity;
    }
  } else {
    dscr = noi / annualDebtService;
  }

  const tier = classifyTier(dscr, noi, annualDebtService);
  const surplusOrShortfall = noi - annualDebtService;

  return {
    dscr: Number.isFinite(dscr) ? round4(dscr) : dscr,
    noi: round2(noi),
    annualDebtService: round2(annualDebtService),
    effectiveGrossIncome:
      effectiveGrossIncome === null ? null : round2(effectiveGrossIncome),
    monthlyDebtService: round2(monthlyDebtService),
    tier,
    qualifyingThreshold: DSCR_QUALIFYING_THRESHOLD,
    surplusOrShortfall: round2(surplusOrShortfall),
  };
}
