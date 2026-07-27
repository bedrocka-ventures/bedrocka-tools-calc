/**
 * Cap rate calculator + direct-cap valuation reverse + band-of-investment
 * derivation.
 *
 * Three modes implemented in one module:
 *
 *   1. Cap rate from NOI + property value — the foundational
 *      income-property metric.
 *
 *   2. Direct-cap valuation — reverse the formula to back into property
 *      value from NOI + a target cap rate.
 *
 *   3. Band-of-investment derivation — compute a "fair" cap rate from
 *      underlying debt + equity returns weighted by their share of the
 *      capital stack. Surfaces the relationship between cap-rate
 *      compression and interest-rate cycles.
 *
 * Plus an NOI builder that breaks gross potential rent → vacancy →
 * operating expenses (tax, insurance, management, repairs, utilities,
 * HOA, marketing/leasing, accounting/legal) into the canonical NOI
 * line. Excludes debt service, depreciation, CapEx, and income taxes
 * by definition (NOI is unlevered, pre-tax, pre-depreciation,
 * pre-CapEx).
 *
 * Sources:
 *   - Aswath Damodaran NYU Stern — sector cost of capital, real-estate
 *     equity risk premiums:
 *       https://pages.stern.nyu.edu/~adamodar/
 *   - NCREIF Property Index — quarterly cap-rate benchmarks:
 *       https://www.ncreif.org/
 *   - Fannie Mae Selling Guide §B6 — multifamily underwriting + DSCR:
 *       https://selling-guide.fanniemae.com/sel/b6
 *   - FRED — Federal Reserve interest-rate series:
 *       https://fred.stlouisfed.org/
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed real-estate broker, agent, mortgage originator, or CPA.
 * Investment decisions should be confirmed with qualified
 * professionals.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface OperatingExpenses {
  propertyTax: number;
  insurance: number;
  /** Management fee (often 8-10% of effective rent — input the dollar amount). */
  propertyManagement: number;
  repairsAndMaintenance: number;
  /** Utilities the landlord pays (NOT tenant-paid). */
  utilities: number;
  hoa: number;
  marketingAndLeasing: number;
  accountingAndLegal: number;
  /** Catch-all for line items not captured above. */
  other: number;
}

export interface NOIInputs {
  /** Annual gross potential rent (full occupancy × market rent). */
  grossPotentialRent: number;
  /** Vacancy + credit loss as a percentage (e.g., 7 = 7%). */
  vacancyAndCreditLossPct: number;
  /** Other income (laundry, parking, application fees, late fees). */
  otherIncome?: number;
  expenses: OperatingExpenses;
}

export interface NOIResult {
  grossPotentialRent: number;
  vacancyLoss: number;
  effectiveGrossIncome: number;
  totalExpenses: number;
  noi: number;
  /** Operating-expense ratio = expenses / EGI (typically 35-45% for stabilized). */
  expenseRatio: number;
}

export interface CapRateInputs {
  /** NOI in dollars (annual). */
  noi: number;
  /** Property value in dollars. */
  propertyValue: number;
}

export interface DirectCapInputs {
  noi: number;
  /** Target cap rate (percent; e.g., 6.5 = 6.5%). */
  targetCapRatePct: number;
}

export interface BandOfInvestmentInputs {
  /** Loan-to-value as a percentage (e.g., 70 = 70%). */
  ltvPct: number;
  /** Annual mortgage interest rate (percent). */
  annualInterestRatePct: number;
  /** Amortization period in years. */
  amortizationYears: number;
  /** Target cash-on-cash equity yield (percent). */
  targetEquityYieldPct: number;
}

export interface BandOfInvestmentResult {
  /** Mortgage constant: annual debt service / loan amount. */
  mortgageConstant: number;
  /** Weighted contribution from debt portion. */
  debtContribution: number;
  /** Weighted contribution from equity portion. */
  equityContribution: number;
  /** Derived "fair" cap rate (percent). */
  derivedCapRatePct: number;
}

/**
 * Compute NOI from gross potential rent, vacancy, and itemized operating
 * expenses. Excludes debt service, depreciation, CapEx, and income taxes
 * by definition.
 */
export function computeNOI(inputs: NOIInputs): NOIResult {
  const {
    grossPotentialRent,
    vacancyAndCreditLossPct,
    otherIncome = 0,
    expenses,
  } = inputs;

  assertNonNegative(grossPotentialRent, "grossPotentialRent");
  assertNonNegative(vacancyAndCreditLossPct, "vacancyAndCreditLossPct");
  if (vacancyAndCreditLossPct >= 100) {
    throw new RangeError(
      `vacancyAndCreditLossPct must be < 100; got ${vacancyAndCreditLossPct}`,
    );
  }
  assertNonNegative(otherIncome, "otherIncome");
  for (const [k, v] of Object.entries(expenses)) {
    assertNonNegative(v as number, `expenses.${k}`);
  }

  const vacancyLoss = grossPotentialRent * (vacancyAndCreditLossPct / 100);
  const effectiveGrossIncome = grossPotentialRent - vacancyLoss + otherIncome;

  const totalExpenses =
    expenses.propertyTax +
    expenses.insurance +
    expenses.propertyManagement +
    expenses.repairsAndMaintenance +
    expenses.utilities +
    expenses.hoa +
    expenses.marketingAndLeasing +
    expenses.accountingAndLegal +
    expenses.other;

  const noi = effectiveGrossIncome - totalExpenses;

  const expenseRatio =
    effectiveGrossIncome === 0 ? 0 : totalExpenses / effectiveGrossIncome;

  return {
    grossPotentialRent: round0(grossPotentialRent),
    vacancyLoss: round0(vacancyLoss),
    effectiveGrossIncome: round0(effectiveGrossIncome),
    totalExpenses: round0(totalExpenses),
    noi: round0(noi),
    expenseRatio: round4(expenseRatio),
  };
}

/**
 * Compute cap rate from NOI + property value.
 * Cap rate = NOI / property value.
 *
 * Returns the cap rate as a percentage (e.g., 6.5 for 6.5%).
 */
export function computeCapRate(inputs: CapRateInputs): number {
  const { noi, propertyValue } = inputs;
  assertFinite(noi, "noi");
  assertPositive(propertyValue, "propertyValue");
  return round4((noi / propertyValue) * 100);
}

/**
 * Direct-cap valuation: solve for property value given NOI + target cap rate.
 * Property value = NOI / cap rate.
 */
export function computeDirectCapValuation(inputs: DirectCapInputs): number {
  const { noi, targetCapRatePct } = inputs;
  assertFinite(noi, "noi");
  assertPositive(targetCapRatePct, "targetCapRatePct");
  return round0(noi / (targetCapRatePct / 100));
}

/**
 * Band-of-investment cap rate derivation.
 *
 *   Cap rate = (LTV × mortgage constant) + ((1 − LTV) × equity yield)
 *
 *   Mortgage constant = annual debt service / loan amount
 *
 * Reveals the relationship between debt cost and the market's required
 * cap rate. When rates fall, mortgage constants fall, weighted-average
 * required cap rate falls, prices rise — that's cap-rate compression.
 */
export function computeBandOfInvestment(
  inputs: BandOfInvestmentInputs,
): BandOfInvestmentResult {
  const { ltvPct, annualInterestRatePct, amortizationYears, targetEquityYieldPct } = inputs;

  assertNonNegative(ltvPct, "ltvPct");
  if (ltvPct >= 100) {
    throw new RangeError(`ltvPct must be < 100; got ${ltvPct}`);
  }
  assertNonNegative(annualInterestRatePct, "annualInterestRatePct");
  assertPositive(amortizationYears, "amortizationYears");
  assertNonNegative(targetEquityYieldPct, "targetEquityYieldPct");

  const ltv = ltvPct / 100;
  const monthlyRate = annualInterestRatePct / 100 / 12;
  const totalPayments = amortizationYears * 12;

  // Mortgage constant on a $1 loan: annual debt service / $1
  // Monthly P&I per $1 of loan = r × (1+r)^n / ((1+r)^n − 1)
  let mortgageConstant: number;
  if (monthlyRate === 0) {
    // Zero-interest case — mortgage constant is just 1 / years
    mortgageConstant = 1 / amortizationYears;
  } else {
    const monthlyPaymentPerDollar =
      (monthlyRate * Math.pow(1 + monthlyRate, totalPayments)) /
      (Math.pow(1 + monthlyRate, totalPayments) - 1);
    mortgageConstant = monthlyPaymentPerDollar * 12;
  }

  const equityYield = targetEquityYieldPct / 100;
  const debtContribution = ltv * mortgageConstant;
  const equityContribution = (1 - ltv) * equityYield;
  const derivedCapRate = debtContribution + equityContribution;

  return {
    mortgageConstant: round4(mortgageConstant),
    debtContribution: round4(debtContribution),
    equityContribution: round4(equityContribution),
    derivedCapRatePct: round4(derivedCapRate * 100),
  };
}

/**
 * One-shot helper: compute NOI + cap rate + band-of-investment in one call.
 * Used by the calculator UI to render the full analysis from inputs.
 */
export interface FullCapRateAnalysisInputs {
  noi: NOIInputs;
  propertyValue: number;
  targetCapRatePct?: number;
  bandOfInvestment?: BandOfInvestmentInputs;
}

export interface FullCapRateAnalysisResult {
  noiBreakdown: NOIResult;
  capRatePct: number;
  /** Direct-cap valuation at the user's target cap rate (if provided). */
  directCapValuation?: number;
  /** Band-of-investment derivation (if inputs provided). */
  bandOfInvestment?: BandOfInvestmentResult;
  /** Spread between observed cap rate and band-of-investment derived rate. */
  capRateSpreadVsBOI?: number;
  /** Plain-English commentary on the result. */
  commentary: string;
}

export function computeFullCapRateAnalysis(
  inputs: FullCapRateAnalysisInputs,
): FullCapRateAnalysisResult {
  const noiBreakdown = computeNOI(inputs.noi);
  const capRatePct = computeCapRate({
    noi: noiBreakdown.noi,
    propertyValue: inputs.propertyValue,
  });

  const directCapValuation = inputs.targetCapRatePct
    ? computeDirectCapValuation({
        noi: noiBreakdown.noi,
        targetCapRatePct: inputs.targetCapRatePct,
      })
    : undefined;

  const bandOfInvestment = inputs.bandOfInvestment
    ? computeBandOfInvestment(inputs.bandOfInvestment)
    : undefined;

  const capRateSpreadVsBOI = bandOfInvestment
    ? round4(capRatePct - bandOfInvestment.derivedCapRatePct)
    : undefined;

  let commentary: string;
  if (capRateSpreadVsBOI !== undefined) {
    if (capRateSpreadVsBOI > 1.5) {
      commentary = `Observed cap rate of ${capRatePct.toFixed(2)}% is ${capRateSpreadVsBOI.toFixed(2)}% above the band-of-investment derived rate of ${bandOfInvestment!.derivedCapRatePct.toFixed(2)}%. Either the market is pricing in distress / risk premium, or the deal is mispriced relative to underlying capital costs. Worth investigating why.`;
    } else if (capRateSpreadVsBOI < -1.5) {
      commentary = `Observed cap rate of ${capRatePct.toFixed(2)}% is ${Math.abs(capRateSpreadVsBOI).toFixed(2)}% below the band-of-investment derived rate. The market is pricing in rent growth or future rate falls — confirm the assumption is defensible (NCREIF historical benchmarks; market-specific rent-growth comp set). Cap-rate compression cycles can reverse violently.`;
    } else {
      commentary = `Observed cap rate of ${capRatePct.toFixed(2)}% is roughly aligned (within ±1.5%) with the band-of-investment derived rate of ${bandOfInvestment!.derivedCapRatePct.toFixed(2)}%. The deal is priced consistently with underlying debt + equity costs.`;
    }
  } else {
    commentary = `Cap rate of ${capRatePct.toFixed(2)}% on NOI ${formatUsd(noiBreakdown.noi)}. Operating expense ratio: ${(noiBreakdown.expenseRatio * 100).toFixed(1)}% of effective gross income. Compare against NCREIF quarterly benchmarks for your sector + region. Provide band-of-investment inputs (LTV, interest rate, equity yield target) for a "fair cap rate" cross-check.`;
  }

  return {
    noiBreakdown,
    capRatePct,
    directCapValuation,
    bandOfInvestment,
    capRateSpreadVsBOI,
    commentary,
  };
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
