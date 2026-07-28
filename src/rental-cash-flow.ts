/**
 * Rental property cash flow analyzer.
 *
 * Full pro-forma: gross rent → vacancy → operating expenses → NOI →
 * debt service → CapEx reserves → annual cash flow → cash-on-cash
 * return. Plus DSCR (debt-coverage ratio), break-even occupancy, and a
 * 5-year IRR projection with adjustable rent-growth + appreciation +
 * exit-cap assumptions.
 *
 * The CapEx reserve line is the most-abused metric in industry practice.
 * Listing pro-formas systematically lump CapEx-grade items (replacement
 * roof, HVAC) into "repairs and maintenance" to inflate NOI and
 * cash-on-cash. This calculator tracks CapEx separately as a reserve
 * fund — NOI excludes it (per the canonical NOI definition), but cash
 * flow subtracts it (because the cash actually has to go somewhere).
 *
 * Sources:
 *   - Fannie Mae Selling Guide §B6 — multifamily underwriting + DSCR:
 *       https://selling-guide.fanniemae.com/sel/b6
 *   - IRC §168 — depreciation (residential 27.5y, commercial 39y):
 *       https://www.law.cornell.edu/uscode/text/26/168
 *   - IRC §469 — passive activity loss limitations:
 *       https://www.law.cornell.edu/uscode/text/26/469
 *   - NCREIF Property Index — quarterly cap-rate benchmarks:
 *       https://www.ncreif.org/
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed real-estate broker, agent, mortgage originator, or CPA.
 * Investment decisions should be confirmed with qualified
 * professionals.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface RentalCashFlowInputs {
  /** Annual gross potential rent. */
  grossPotentialRent: number;
  /** Vacancy + credit loss as a percentage. */
  vacancyAndCreditLossPct: number;
  /** Other income (laundry, parking, application fees). */
  otherIncome?: number;

  // Operating expenses (excluding debt service, depreciation, CapEx)
  propertyTax: number;
  insurance: number;
  /** Property management fee — dollar amount (not %). */
  propertyManagement: number;
  repairsAndMaintenance: number;
  /** Landlord-paid utilities. */
  utilities: number;
  hoa: number;
  marketingAndLeasing: number;
  accountingAndLegal: number;
  otherExpenses?: number;

  // CapEx reserve (separate from operating expenses)
  /** CapEx reserve as a percentage of effective gross income. Default 5-10%. */
  capExReservePct: number;

  // Acquisition + financing
  purchasePrice: number;
  closingCostsPct?: number;
  initialRehab?: number;
  /** Loan amount. */
  loanAmount: number;
  /** Annual interest rate (percent). */
  annualInterestRatePct: number;
  /** Amortization period in years. */
  amortizationYears: number;
  /** Loan term in years (typically equals amortization for residential; differs for balloon products). */
  loanTermYears?: number;

  // Optional 5-year IRR projection assumptions
  /** Annual rent growth percent (default 3%). */
  rentGrowthPct?: number;
  /** Annual appreciation percent (default 3%). */
  appreciationPct?: number;
  /** Annual operating-expense inflation percent (default 3%). */
  expenseInflationPct?: number;
  /** Exit cap rate at year 5 sale (default = current cap rate). */
  exitCapRatePct?: number;
  /** Sale-side closing costs percent (default 7%). */
  saleClosingCostsPct?: number;
  /** Hold period in years for IRR projection (default 5). */
  holdYears?: number;
}

export interface RentalYearProjection {
  year: number;
  effectiveGrossIncome: number;
  totalExpenses: number;
  noi: number;
  annualDebtService: number;
  capExReserve: number;
  cashFlow: number;
  /** Property value at end of year (appreciation × current value). */
  propertyValue: number;
  /** Outstanding loan balance at end of year. */
  loanBalance: number;
  equity: number;
}

export interface RentalCashFlowResult {
  /** Year-1 NOI. */
  noi: number;
  /** Year-1 expense ratio = expenses / EGI. */
  expenseRatio: number;
  /** Annual debt service (P&I × 12). */
  annualDebtService: number;
  /** Year-1 CapEx reserve. */
  capExReserveAnnual: number;
  /** Year-1 annual cash flow (NOI − debt service − CapEx reserve). */
  annualCashFlow: number;
  /** Year-1 monthly cash flow. */
  monthlyCashFlow: number;
  /** Total cash invested = down payment + closing costs + initial rehab. */
  totalCashInvested: number;
  /** Cash-on-cash return = annual cash flow / total cash invested. */
  cashOnCashPct: number;
  /** DSCR = NOI / annual debt service (Fannie Mae §B6 framing). */
  dscr: number;
  /** DSCR with CapEx subtracted (more conservative; what carriers should use). */
  dscrAfterCapEx: number;
  /** Cap rate from NOI / purchase price. */
  capRatePct: number;
  /** Break-even occupancy: vacancy at which cash flow = 0. */
  breakEvenOccupancyPct: number;
  /** Optional multi-year projection. */
  projection?: RentalYearProjection[];
  /** Year-5 IRR (if projection provided). */
  fiveYearIRRPct?: number;
  /** Total profit at exit (year 5 sale net of closing costs + remaining loan balance − initial cash invested). */
  exitTotalProfit?: number;
}

const DEFAULT_RENT_GROWTH = 3;
const DEFAULT_APPRECIATION = 3;
const DEFAULT_EXPENSE_INFLATION = 3;
const DEFAULT_SALE_CLOSING_PCT = 7;
const DEFAULT_HOLD_YEARS = 5;
const DEFAULT_CLOSING_COSTS_PCT = 2.5;

export function computeRentalCashFlow(
  inputs: RentalCashFlowInputs,
): RentalCashFlowResult {
  const {
    grossPotentialRent,
    vacancyAndCreditLossPct,
    otherIncome = 0,
    propertyTax,
    insurance,
    propertyManagement,
    repairsAndMaintenance,
    utilities,
    hoa,
    marketingAndLeasing,
    accountingAndLegal,
    otherExpenses = 0,
    capExReservePct,
    purchasePrice,
    closingCostsPct = DEFAULT_CLOSING_COSTS_PCT,
    initialRehab = 0,
    loanAmount,
    annualInterestRatePct,
    amortizationYears,
    rentGrowthPct = DEFAULT_RENT_GROWTH,
    appreciationPct = DEFAULT_APPRECIATION,
    expenseInflationPct = DEFAULT_EXPENSE_INFLATION,
    exitCapRatePct,
    saleClosingCostsPct = DEFAULT_SALE_CLOSING_PCT,
    holdYears = DEFAULT_HOLD_YEARS,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(grossPotentialRent, "grossPotentialRent");
  assertNonNegative(vacancyAndCreditLossPct, "vacancyAndCreditLossPct");
  if (vacancyAndCreditLossPct >= 100) {
    throw new RangeError(
      `vacancyAndCreditLossPct must be < 100; got ${vacancyAndCreditLossPct}`,
    );
  }
  assertNonNegative(otherIncome, "otherIncome");
  assertNonNegative(propertyTax, "propertyTax");
  assertNonNegative(insurance, "insurance");
  assertNonNegative(propertyManagement, "propertyManagement");
  assertNonNegative(repairsAndMaintenance, "repairsAndMaintenance");
  assertNonNegative(utilities, "utilities");
  assertNonNegative(hoa, "hoa");
  assertNonNegative(marketingAndLeasing, "marketingAndLeasing");
  assertNonNegative(accountingAndLegal, "accountingAndLegal");
  assertNonNegative(otherExpenses, "otherExpenses");
  assertNonNegative(capExReservePct, "capExReservePct");
  if (capExReservePct >= 100) {
    throw new RangeError(`capExReservePct must be < 100; got ${capExReservePct}`);
  }
  assertPositive(purchasePrice, "purchasePrice");
  assertNonNegative(closingCostsPct, "closingCostsPct");
  assertNonNegative(initialRehab, "initialRehab");
  assertNonNegative(loanAmount, "loanAmount");
  if (loanAmount > purchasePrice) {
    throw new RangeError(
      `loanAmount (${loanAmount}) cannot exceed purchasePrice (${purchasePrice})`,
    );
  }
  assertNonNegative(annualInterestRatePct, "annualInterestRatePct");
  assertPositive(amortizationYears, "amortizationYears");
  assertPositive(holdYears, "holdYears");
  if (!Number.isInteger(holdYears)) {
    throw new RangeError(`holdYears must be an integer; got ${holdYears}`);
  }

  // --- Year 1 NOI --------------------------------------------------------
  const vacancyLoss = grossPotentialRent * (vacancyAndCreditLossPct / 100);
  const effectiveGrossIncome = grossPotentialRent - vacancyLoss + otherIncome;
  const totalExpenses =
    propertyTax +
    insurance +
    propertyManagement +
    repairsAndMaintenance +
    utilities +
    hoa +
    marketingAndLeasing +
    accountingAndLegal +
    otherExpenses;
  const noi = effectiveGrossIncome - totalExpenses;
  const expenseRatio = effectiveGrossIncome === 0 ? 0 : totalExpenses / effectiveGrossIncome;

  // --- Debt service ------------------------------------------------------
  const annualDebtService = computeAnnualDebtService(
    loanAmount,
    annualInterestRatePct,
    amortizationYears,
  );

  // --- CapEx reserve -----------------------------------------------------
  const capExReserveAnnual = effectiveGrossIncome * (capExReservePct / 100);

  // --- Cash flow ---------------------------------------------------------
  const annualCashFlow = noi - annualDebtService - capExReserveAnnual;
  const monthlyCashFlow = annualCashFlow / 12;

  // --- Total cash invested ----------------------------------------------
  const downPayment = purchasePrice - loanAmount;
  const closingCosts = purchasePrice * (closingCostsPct / 100);
  const totalCashInvested = downPayment + closingCosts + initialRehab;

  const cashOnCashPct =
    totalCashInvested === 0 ? 0 : (annualCashFlow / totalCashInvested) * 100;

  // --- DSCR --------------------------------------------------------------
  const dscr = annualDebtService === 0 ? Infinity : noi / annualDebtService;
  const dscrAfterCapEx =
    annualDebtService === 0
      ? Infinity
      : (noi - capExReserveAnnual) / annualDebtService;

  // --- Cap rate ----------------------------------------------------------
  const capRatePct = (noi / purchasePrice) * 100;

  // --- Break-even occupancy ---------------------------------------------
  // Solve: 0 = (gross × occupancy + otherIncome) − expenses − debt − capex
  // Note: capex scales with EGI, so this is approximate (treats capex as
  // proportional to gross × occupancy).
  // 0 = gross × occupancy − expenses − debt − (capex_pct × gross × occupancy)
  // gross × occupancy × (1 − capex_pct) = expenses + debt − otherIncome × (1 − capex_pct)
  const capExFactor = capExReservePct / 100;
  const totalRequiredAtFullOccupancy =
    totalExpenses +
    annualDebtService -
    otherIncome * (1 - capExFactor);
  const breakEvenOccupancyPct =
    grossPotentialRent === 0
      ? 0
      : (totalRequiredAtFullOccupancy / (grossPotentialRent * (1 - capExFactor))) *
        100;

  // --- Optional 5-year IRR projection -----------------------------------
  let projection: RentalYearProjection[] | undefined;
  let fiveYearIRRPct: number | undefined;
  let exitTotalProfit: number | undefined;

  if (holdYears > 0) {
    projection = [];
    let currentEGI = effectiveGrossIncome;
    let currentExpenses = totalExpenses;
    let currentValue = purchasePrice;
    let currentBalance = loanAmount;
    const monthlyRate = annualInterestRatePct / 100 / 12;
    const totalPayments = amortizationYears * 12;

    for (let yr = 1; yr <= holdYears; yr++) {
      // Apply growth at year boundaries (year 1 = base; years 2+ grow)
      if (yr > 1) {
        currentEGI *= 1 + rentGrowthPct / 100;
        currentExpenses *= 1 + expenseInflationPct / 100;
        currentValue *= 1 + appreciationPct / 100;
      }

      const yrNOI = currentEGI - currentExpenses;
      const yrCapEx = currentEGI * (capExReservePct / 100);
      const yrCashFlow = yrNOI - annualDebtService - yrCapEx;

      // Compute end-of-year loan balance via amortization
      currentBalance = computeLoanBalanceAfterPayments(
        loanAmount,
        monthlyRate,
        totalPayments,
        yr * 12,
      );

      projection.push({
        year: yr,
        effectiveGrossIncome: round0(currentEGI),
        totalExpenses: round0(currentExpenses),
        noi: round0(yrNOI),
        annualDebtService: round0(annualDebtService),
        capExReserve: round0(yrCapEx),
        cashFlow: round0(yrCashFlow),
        propertyValue: round0(currentValue),
        loanBalance: round0(currentBalance),
        equity: round0(currentValue - currentBalance),
      });
    }

    // IRR: cash flows are -totalCashInvested at year 0, +annualCashFlow each
    // year, +exit proceeds at year `holdYears`.
    const exitNOI = projection[projection.length - 1]!.noi;
    const exitCap = exitCapRatePct ?? capRatePct;
    const exitValue = exitNOI / (exitCap / 100);
    const saleClosingCosts = exitValue * (saleClosingCostsPct / 100);
    const exitProceeds =
      exitValue -
      saleClosingCosts -
      projection[projection.length - 1]!.loanBalance;

    const yearlyCashFlows = projection.map((p) => p.cashFlow);
    const cashFlowsForIRR = [-totalCashInvested, ...yearlyCashFlows];
    cashFlowsForIRR[cashFlowsForIRR.length - 1]! += exitProceeds;

    fiveYearIRRPct = solveIRRMultiPeriod(cashFlowsForIRR) * 100;

    const totalCashFlows = yearlyCashFlows.reduce((a, b) => a + b, 0);
    exitTotalProfit = totalCashFlows + exitProceeds - totalCashInvested;
  }

  return {
    noi: round0(noi),
    expenseRatio: round4(expenseRatio),
    annualDebtService: round0(annualDebtService),
    capExReserveAnnual: round0(capExReserveAnnual),
    annualCashFlow: round0(annualCashFlow),
    monthlyCashFlow: round0(monthlyCashFlow),
    totalCashInvested: round0(totalCashInvested),
    cashOnCashPct: round4(cashOnCashPct),
    dscr: round4(dscr),
    dscrAfterCapEx: round4(dscrAfterCapEx),
    capRatePct: round4(capRatePct),
    breakEvenOccupancyPct: round4(breakEvenOccupancyPct),
    projection,
    fiveYearIRRPct: fiveYearIRRPct === undefined ? undefined : round4(fiveYearIRRPct),
    exitTotalProfit: exitTotalProfit === undefined ? undefined : round0(exitTotalProfit),
  };
}

/**
 * Compute annual debt service from loan amount + rate + amortization.
 * Standard mortgage P&I formula.
 */
export function computeAnnualDebtService(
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
 * Loan balance after N monthly payments. Standard amortization formula.
 */
function computeLoanBalanceAfterPayments(
  initialBalance: number,
  monthlyRate: number,
  totalPayments: number,
  paymentsMade: number,
): number {
  if (initialBalance === 0) return 0;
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

/**
 * Multi-period IRR via Newton-Raphson + bisection fallback.
 * Solves NPV = 0 for r given an array of cash flows where index = year.
 */
function solveIRRMultiPeriod(cashFlows: number[]): number {
  if (cashFlows.length < 2) return 0;
  const sumAll = cashFlows.reduce((a, b) => a + b, 0);
  if (sumAll <= 0) return 0; // all-loss scenarios have no positive IRR

  // Bisection between [-0.99, 5.0]
  let low = -0.99;
  let high = 5.0;
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    const npv = cashFlows.reduce(
      (acc, cf, idx) => acc + cf / Math.pow(1 + mid, idx),
      0,
    );
    if (Math.abs(npv) < 1) return mid;
    // NPV is monotonically decreasing in r for normal-sign cash flows
    if (npv > 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

function round0(n: number): number {
  return Math.round(n);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
