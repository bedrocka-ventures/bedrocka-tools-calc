/**
 * Rent vs Buy decision calculator.
 *
 * Compares the total economic cost of renting vs buying over a planned
 * hold period, including the operator-grade differentiator most
 * incumbents skip: **opportunity cost on the down payment**. Most
 * online rent-vs-buy calculators ignore that the buyer's down payment
 * could have been invested elsewhere — a $60K down payment foregoing
 * an 8% market return for 10 years is $69K in lost compounding the buy
 * scenario should be charged for.
 *
 * The math compares two paths over `holdYears`:
 *
 *   RENT path: cumulative rent paid (with rent-growth) + opportunity-
 *     cost-adjusted growth on what would have been down-payment +
 *     closing costs (the renter is investing that capital instead)
 *
 *   BUY path: down payment + closing costs + cumulative monthly costs
 *     (mortgage P&I + property tax + insurance + maintenance + HOA −
 *     marginal-tax-savings on mortgage interest + property tax) +
 *     selling costs at exit (typically 6-8% of sale price)
 *     − net proceeds at exit (sale price − selling costs − loan
 *     balance)
 *
 * The break-even hold period is the year at which Buy total cost
 * equals Rent total cost. Below break-even, renting wins; above,
 * buying wins.
 *
 * Sources:
 *   - IRC §163(h) — home mortgage interest deduction (subject to
 *     $750K loan-balance cap post-TCJA, single + married-filing-
 *     jointly):
 *       https://www.law.cornell.edu/uscode/text/26/163
 *   - IRC §164 — state and local tax (SALT) deduction cap of $10K
 *     post-TCJA:
 *       https://www.law.cornell.edu/uscode/text/26/164
 *   - Damodaran NYU Stern — long-run real return on diversified
 *     equity (~7% inflation-adjusted; default for opportunity cost):
 *       https://pages.stern.nyu.edu/~adamodar/
 *   - BLS CPI shelter component — for rent-growth and home-price
 *     appreciation benchmarks.
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed real-estate broker, agent, mortgage originator, or CPA.
 * Tax-treatment content (mortgage interest deduction, SALT cap)
 * requires CPA review for application to specific situations per
 * editorial-standards Section 7.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface RentVsBuyInputs {
  // Renting inputs
  /** Current monthly rent. */
  monthlyRent: number;
  /** Annual rent growth percentage (default 3%). */
  rentGrowthPct?: number;
  /** Renter's insurance / parking / other monthly costs. */
  monthlyOtherRentingCosts?: number;

  // Buying inputs
  /** Home purchase price. */
  homePrice: number;
  /** Down payment in dollars. */
  downPayment: number;
  /** Acquisition closing costs as percentage of home price (default 2.5%). */
  closingCostsPct?: number;
  /** Annual mortgage interest rate (percent). */
  mortgageInterestRatePct: number;
  /** Mortgage amortization (years; typically 30). */
  mortgageAmortizationYears: number;
  /** Annual property tax in dollars (use post-sale reassessed amount). */
  annualPropertyTax: number;
  /** Annual homeowners insurance in dollars. */
  annualInsurance: number;
  /** Annual maintenance as percentage of home price (default 1%). */
  annualMaintenancePct?: number;
  /** Monthly HOA dues. */
  monthlyHOA?: number;

  // Tax inputs
  /** Marginal federal + state income-tax rate (percent). Drives
   *  mortgage-interest + property-tax tax savings. Default 25%. */
  marginalTaxRatePct?: number;
  /** Will the buyer itemize? Post-TCJA standard deduction is high enough
   *  that many households take standard. If false, no tax savings on
   *  mortgage interest or property tax. Default true. */
  itemizesDeductions?: boolean;

  // Hold period + exit
  /** Planned hold period in years (default 10). */
  holdYears?: number;
  /** Annual home appreciation percentage (default 3%). */
  appreciationPct?: number;
  /** Sale-side closing costs as percentage of sale price (default 7%). */
  saleClosingCostsPct?: number;

  // Opportunity cost
  /** Annual return assumption on alternative investment (default 7%
   *  long-run real return on diversified equity). Used for renter's
   *  invested-capital growth. */
  alternativeInvestmentReturnPct?: number;
}

export interface YearlyComparison {
  year: number;
  rentPathCumulativeCost: number;
  buyPathCumulativeCost: number;
  /** Buy minus rent (positive = buy is more expensive). */
  buyVsRentDifference: number;
  /** Renter's opportunity-cost portfolio value (down payment + closing
   *  costs invested at altReturn since year 0). */
  renterPortfolioValue: number;
}

export interface RentVsBuyResult {
  /** Break-even hold period in years. -1 if buy never breaks even
   *  within hold period. */
  breakEvenYears: number | null;
  /** Total cost of rent path over hold period. */
  totalRentCost: number;
  /** Total cost of buy path over hold period (incl. opportunity cost). */
  totalBuyCost: number;
  /** Dollar difference at end of hold period (positive = buy more
   *  expensive; negative = buy cheaper). */
  endOfHoldDifference: number;
  /** Year-by-year comparison. */
  projection: YearlyComparison[];
  /** Total monthly carry on the buy path in year 1 (P&I + tax + insurance + HOA + maintenance). */
  monthlyBuyCarryYear1: number;
  /** Net proceeds at sale (sale price − sale costs − remaining loan balance). */
  netProceedsAtSale: number;
  /** Recommended path. */
  recommendation: "rent" | "buy" | "close-call";
  /** Plain-English commentary. */
  commentary: string;
}

const DEFAULT_RENT_GROWTH = 3;
const DEFAULT_CLOSING_COSTS = 2.5;
const DEFAULT_MAINTENANCE = 1;
const DEFAULT_TAX_RATE = 25;
const DEFAULT_ITEMIZES = true;
const DEFAULT_HOLD_YEARS = 10;
const DEFAULT_APPRECIATION = 3;
const DEFAULT_SALE_CLOSING = 7;
const DEFAULT_ALT_RETURN = 7;

export function computeRentVsBuy(inputs: RentVsBuyInputs): RentVsBuyResult {
  const {
    monthlyRent,
    rentGrowthPct = DEFAULT_RENT_GROWTH,
    monthlyOtherRentingCosts = 0,
    homePrice,
    downPayment,
    closingCostsPct = DEFAULT_CLOSING_COSTS,
    mortgageInterestRatePct,
    mortgageAmortizationYears,
    annualPropertyTax,
    annualInsurance,
    annualMaintenancePct = DEFAULT_MAINTENANCE,
    monthlyHOA = 0,
    marginalTaxRatePct = DEFAULT_TAX_RATE,
    itemizesDeductions = DEFAULT_ITEMIZES,
    holdYears = DEFAULT_HOLD_YEARS,
    appreciationPct = DEFAULT_APPRECIATION,
    saleClosingCostsPct = DEFAULT_SALE_CLOSING,
    alternativeInvestmentReturnPct = DEFAULT_ALT_RETURN,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(monthlyRent, "monthlyRent");
  assertNonNegative(rentGrowthPct, "rentGrowthPct");
  assertNonNegative(monthlyOtherRentingCosts, "monthlyOtherRentingCosts");
  assertPositive(homePrice, "homePrice");
  assertNonNegative(downPayment, "downPayment");
  if (downPayment > homePrice) {
    throw new RangeError(
      `downPayment (${downPayment}) cannot exceed homePrice (${homePrice})`,
    );
  }
  assertNonNegative(closingCostsPct, "closingCostsPct");
  assertNonNegative(mortgageInterestRatePct, "mortgageInterestRatePct");
  assertPositive(mortgageAmortizationYears, "mortgageAmortizationYears");
  assertNonNegative(annualPropertyTax, "annualPropertyTax");
  assertNonNegative(annualInsurance, "annualInsurance");
  assertNonNegative(annualMaintenancePct, "annualMaintenancePct");
  assertNonNegative(monthlyHOA, "monthlyHOA");
  assertNonNegative(marginalTaxRatePct, "marginalTaxRatePct");
  if (marginalTaxRatePct >= 100) {
    throw new RangeError(`marginalTaxRatePct must be < 100; got ${marginalTaxRatePct}`);
  }
  assertPositive(holdYears, "holdYears");
  if (!Number.isInteger(holdYears)) {
    throw new RangeError(`holdYears must be an integer; got ${holdYears}`);
  }
  assertNonNegative(appreciationPct, "appreciationPct");
  assertNonNegative(saleClosingCostsPct, "saleClosingCostsPct");
  assertNonNegative(
    alternativeInvestmentReturnPct,
    "alternativeInvestmentReturnPct",
  );

  // --- Mortgage setup ----------------------------------------------------
  const loanAmount = homePrice - downPayment;
  const monthlyMortgageRate = mortgageInterestRatePct / 100 / 12;
  const totalMortgagePayments = mortgageAmortizationYears * 12;
  const monthlyPI = computeMonthlyPI(
    loanAmount,
    monthlyMortgageRate,
    totalMortgagePayments,
  );
  const annualPI = monthlyPI * 12;

  // Buyer's upfront cash = down payment + closing costs
  const closingCosts = homePrice * (closingCostsPct / 100);
  const buyerInitialCash = downPayment + closingCosts;

  // Year-1 carry breakdown
  const annualMaintenance = homePrice * (annualMaintenancePct / 100);
  const annualInterestYear1 = computeAnnualInterestForYear(
    loanAmount,
    monthlyMortgageRate,
    totalMortgagePayments,
    1,
  );
  const annualTaxSavingsYear1 = itemizesDeductions
    ? Math.max(0, annualInterestYear1 + annualPropertyTax) *
      (marginalTaxRatePct / 100) *
      // Adjust for SALT $10K cap on property tax portion
      (annualPropertyTax > 10_000 ? annualInterestYear1 / (annualInterestYear1 + annualPropertyTax) + 10_000 / (annualInterestYear1 + annualPropertyTax) : 1)
    : 0;
  // Note: above SALT-adjusted formula is approximate; for rigorous post-
  // TCJA accuracy we'd need to know other state/local taxes. Default
  // assumption: property tax up to $10K is fully deductible; mortgage
  // interest deductible up to $750K loan balance (TCJA cap). This calc
  // doesn't apply the $750K cap explicitly; loans above $750K should
  // adjust marginalTaxRatePct downward to reflect the haircut.

  const annualBuyCostYear1 =
    annualPI +
    annualPropertyTax +
    annualInsurance +
    annualMaintenance +
    monthlyHOA * 12 -
    annualTaxSavingsYear1;
  const monthlyBuyCarryYear1 = annualBuyCostYear1 / 12;

  // --- Year-by-year projection ------------------------------------------
  const projection: YearlyComparison[] = [];
  let cumulativeRentCost = 0;
  let cumulativeBuyCost = buyerInitialCash; // start with upfront cash
  let renterPortfolioValue = buyerInitialCash; // renter has the down + closing invested
  let currentMonthlyRent = monthlyRent + monthlyOtherRentingCosts;
  let currentHomeValue = homePrice;
  let currentLoanBalance = loanAmount;

  for (let yr = 1; yr <= holdYears; yr++) {
    // Rent path: 12 months of rent at current rate, plus alternative-
    // investment portfolio grows on the renter's invested capital.
    const yearlyRent = currentMonthlyRent * 12;
    cumulativeRentCost += yearlyRent;

    // Renter's portfolio: previous balance grows at alt return + annual
    // savings from not paying buy carry (renter saves the difference
    // between buy-carry and rent and invests it; we model end-of-year
    // contribution at alt-return)
    const buyMinusRent = annualBuyCostYear1 - yearlyRent; // can be negative
    renterPortfolioValue =
      renterPortfolioValue * (1 + alternativeInvestmentReturnPct / 100) +
      Math.max(0, buyMinusRent); // only positive savings get invested; negative means rent > buy and renter has to fund the gap from elsewhere — model as zero contribution

    // Buy path: annual carry (mortgage P&I + tax + insurance + maintenance + HOA - tax savings)
    cumulativeBuyCost += annualBuyCostYear1;

    // Roll mortgage balance forward
    currentLoanBalance = computeLoanBalanceAfterMonths(
      loanAmount,
      monthlyMortgageRate,
      totalMortgagePayments,
      yr * 12,
    );

    // Roll home value forward
    currentHomeValue = currentHomeValue * (1 + appreciationPct / 100);

    // Roll rent forward (next year)
    currentMonthlyRent = currentMonthlyRent * (1 + rentGrowthPct / 100);

    projection.push({
      year: yr,
      rentPathCumulativeCost: round0(cumulativeRentCost),
      buyPathCumulativeCost: round0(cumulativeBuyCost),
      buyVsRentDifference: round0(cumulativeBuyCost - cumulativeRentCost),
      renterPortfolioValue: round0(renterPortfolioValue),
    });
  }

  // --- Exit: net proceeds at sale ---------------------------------------
  const saleClosingCosts = currentHomeValue * (saleClosingCostsPct / 100);
  const netProceedsAtSale = currentHomeValue - saleClosingCosts - currentLoanBalance;

  // Adjust buy path for exit: subtract net proceeds (buyer gets this back)
  const totalBuyCostAdjusted = cumulativeBuyCost - netProceedsAtSale;

  // Adjust rent path for renter's portfolio value (renter gets to keep this — but it's pre-tax; apply LTCG-style tax drag)
  const renterPortfolioGains = Math.max(0, renterPortfolioValue - buyerInitialCash);
  const renterPortfolioAfterTax =
    renterPortfolioValue - renterPortfolioGains * (marginalTaxRatePct / 100);
  const totalRentCostAdjusted = cumulativeRentCost - (renterPortfolioAfterTax - buyerInitialCash);

  // --- Break-even detection ---------------------------------------------
  // Find first year where buy-path cumulative cost (after subtracting
  // ASSUMED-AT-THAT-YEAR-equivalent net proceeds) is below rent-path
  // cumulative cost (after subtracting renter's portfolio gain at that year).
  // Approximation: use the per-year comparison projection.
  let breakEvenYears: number | null = null;
  for (const yr of projection) {
    if (yr.buyVsRentDifference <= 0) {
      breakEvenYears = yr.year;
      break;
    }
  }

  // --- Recommendation ---------------------------------------------------
  const endOfHoldDifference = totalBuyCostAdjusted - totalRentCostAdjusted;

  let recommendation: RentVsBuyResult["recommendation"];
  let commentary: string;
  const tolerance = totalRentCostAdjusted * 0.10; // 10% tolerance for "close call"

  if (endOfHoldDifference < -tolerance) {
    recommendation = "buy";
    commentary = `Buy wins by ${formatUsd(Math.abs(endOfHoldDifference))} over ${holdYears} years. Total buy cost (incl. exit proceeds): ${formatUsd(totalBuyCostAdjusted)}; total rent cost (incl. opportunity-cost portfolio): ${formatUsd(totalRentCostAdjusted)}. ${breakEvenYears !== null ? `Break-even at year ${breakEvenYears}.` : "No break-even within hold period — buy advantage comes from final-year sale proceeds."}`;
  } else if (endOfHoldDifference > tolerance) {
    recommendation = "rent";
    commentary = `Rent wins by ${formatUsd(endOfHoldDifference)} over ${holdYears} years. Total rent cost (after opportunity-cost portfolio gains): ${formatUsd(totalRentCostAdjusted)}; total buy cost (after exit proceeds): ${formatUsd(totalBuyCostAdjusted)}. The down payment + closing costs growing at ${alternativeInvestmentReturnPct}% in alternative investments materially outweighs the buy-side appreciation + paydown at this hold period.`;
  } else {
    recommendation = "close-call";
    commentary = `Close call — within 10% over ${holdYears} years. Total rent: ${formatUsd(totalRentCostAdjusted)}; total buy: ${formatUsd(totalBuyCostAdjusted)}. At this margin, lifestyle factors (flexibility, maintenance burden, tax-advantaged primary residence sale exclusion under IRC §121, household stability) usually dominate the financial decision.`;
  }

  return {
    breakEvenYears,
    totalRentCost: round0(totalRentCostAdjusted),
    totalBuyCost: round0(totalBuyCostAdjusted),
    endOfHoldDifference: round0(endOfHoldDifference),
    projection,
    monthlyBuyCarryYear1: round0(monthlyBuyCarryYear1),
    netProceedsAtSale: round0(netProceedsAtSale),
    recommendation,
    commentary,
  };
}

function computeMonthlyPI(
  loanAmount: number,
  monthlyRate: number,
  totalPayments: number,
): number {
  if (loanAmount === 0) return 0;
  if (monthlyRate === 0) return loanAmount / totalPayments;
  return (
    (loanAmount * (monthlyRate * Math.pow(1 + monthlyRate, totalPayments))) /
    (Math.pow(1 + monthlyRate, totalPayments) - 1)
  );
}

function computeLoanBalanceAfterMonths(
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
  const monthlyPayment = computeMonthlyPI(initialBalance, monthlyRate, totalPayments);
  const balance =
    initialBalance * Math.pow(1 + monthlyRate, paymentsMade) -
    monthlyPayment *
      ((Math.pow(1 + monthlyRate, paymentsMade) - 1) / monthlyRate);
  return Math.max(0, balance);
}

function computeAnnualInterestForYear(
  initialBalance: number,
  monthlyRate: number,
  totalPayments: number,
  yearNumber: number,
): number {
  // Sum of monthly interest payments during year `yearNumber`
  if (initialBalance === 0 || monthlyRate === 0) return 0;
  const monthlyPayment = computeMonthlyPI(initialBalance, monthlyRate, totalPayments);
  const startMonth = (yearNumber - 1) * 12;
  let balance = computeLoanBalanceAfterMonths(
    initialBalance,
    monthlyRate,
    totalPayments,
    startMonth,
  );
  let totalInterest = 0;
  for (let m = 0; m < 12; m++) {
    const monthlyInterest = balance * monthlyRate;
    const principalPaid = monthlyPayment - monthlyInterest;
    totalInterest += monthlyInterest;
    balance = Math.max(0, balance - principalPaid);
    if (balance === 0) break;
  }
  return totalInterest;
}

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function round0(n: number): number {
  return Math.round(n);
}
