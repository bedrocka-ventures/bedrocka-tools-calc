/**
 * True total cost of vehicle ownership (TCO) over an N-year hold.
 *
 * Assembles the six universally-recognized cost categories of owning and
 * operating a car into a single all-in number, then divides that total down
 * into the figures buyers actually compare against — cost per year, cost per
 * month, and cost per mile. This is a PURE-MATH estimator: it computes a value
 * from the inputs you give it plus widely-cited primary-source methodology. It
 * makes NO vehicle, lender, insurer, or purchase-path recommendation, so it
 * does not require a credentialed reviewer.
 *
 * The math, in one line:
 *
 *   total cost = depreciation + financing + insurance + maintenance
 *                + registration + fuel
 *
 * Detail — the six cost categories (mirrors the AAA "Your Driving Costs"
 * methodology, which itemizes ownership into depreciation, finance charges,
 * insurance, license/registration/taxes, fuel, and maintenance/repair/tires):
 *
 *   1. Depreciation = purchasePrice − estimatedResaleValue. The value the
 *      vehicle loses over the hold. For most owners this is the single largest
 *      line — and the one that never appears on a monthly statement, which is
 *      exactly why buyers underweight it. It is independent of the hold-year
 *      count here because it is expressed as the start-to-end loss the owner
 *      supplies directly (purchase price in, resale value out).
 *
 *   2. Financing = financingInterestTotal. Total interest paid across the loan,
 *      passed in directly so this estimator stays decoupled from any specific
 *      amortization schedule (use the Auto Loan Amortization calculator to
 *      derive it). A cash buyer enters 0; the opportunity cost of cash is out
 *      of scope (see Assumptions on the page).
 *
 *   3. Insurance = annualInsurance × ownershipYears.
 *   4. Maintenance = annualMaintenance × ownershipYears (service, tires, repair).
 *   5. Registration = annualRegistrationFees × ownershipYears (registration,
 *      title/plate renewals, and any annual value-based excise/property tax).
 *   6. Fuel = (milesPerYear / mpg × fuelPricePerGallon) × ownershipYears. Gallons
 *      burned per year times the pump price, times the hold. For an EV, enter the
 *      MPGe rating and the equivalent per-"gallon" energy cost.
 *
 * Derived figures:
 *   - costPerYear  = totalCost / ownershipYears
 *   - costPerMonth = totalCost / (ownershipYears × 12)
 *   - costPerMile  = totalCost / (milesPerYear × ownershipYears)
 *   - breakdown    = each category with its share (pct) of totalCost, so the
 *      page can render a pie/bar and the owner can see at a glance which line
 *      dominates (almost always depreciation, then fuel or insurance).
 *
 * Why this matters: the IRS publishes a single standard mileage rate each year
 * (e.g. 67¢/mile for 2024 under Rev. Proc. 2024-14) precisely because the true
 * cost of a mile is a blend of all six categories above — not just fuel. The
 * BLS Consumer Expenditure Survey consistently shows transportation as the
 * second-largest household spending category after housing, and the AAA study
 * puts the all-in average above $12,000/year for a new vehicle. A "cheap"
 * monthly payment routinely hides an expensive car once depreciation and fuel
 * are counted.
 *
 * Sources:
 *   - AAA "Your Driving Costs" annual report (six-category ownership-cost
 *     methodology; new-vehicle averages):
 *       https://newsroom.aaa.com/auto/your-driving-costs/
 *   - IRS standard mileage rate — Rev. Proc. 2024-14 (all-in cents-per-mile
 *     blend used for business-expense deductions under IRC §162):
 *       https://www.irs.gov/tax-professionals/standard-mileage-rates
 *   - U.S. Bureau of Labor Statistics — Consumer Expenditure Survey
 *     (transportation as a share of household spending):
 *       https://www.bls.gov/cex/
 *   - EPA / DOE Fuel Economy (fuel-cost and MPG methodology):
 *       https://www.fueleconomy.gov/
 *
 * Disclaimer: this calculator is educational. It does NOT recommend a specific
 * vehicle, lender, insurer, financing path, or purchase decision. Figures are
 * estimates driven entirely by the inputs you provide.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface OwnershipCostInputs {
  /** Out-the-door purchase price of the vehicle. Must be >= 0. */
  purchasePrice: number;
  /** Estimated resale/trade-in value at the end of the hold. Must be >= 0. */
  estimatedResaleValue: number;
  /** Number of years the vehicle is held. Must be > 0. */
  ownershipYears: number;
  /** Total interest paid across the auto loan (0 for a cash purchase). Must be >= 0. */
  financingInterestTotal: number;
  /** Insurance premium per year. Must be >= 0. */
  annualInsurance: number;
  /** Maintenance, repair, and tires per year. Must be >= 0. */
  annualMaintenance: number;
  /** Registration, title/plate renewal, and any annual excise/value tax per year. Must be >= 0. */
  annualRegistrationFees: number;
  /** Miles driven per year. Must be > 0. */
  milesPerYear: number;
  /** Vehicle fuel economy in miles per gallon (or MPGe for an EV). Must be > 0. */
  mpg: number;
  /** Fuel price per gallon (or equivalent energy cost for an EV). Must be >= 0. */
  fuelPricePerGallon: number;
}

/** One slice of the cost breakdown: a labeled category, its dollar amount, and its share of the total. */
export interface OwnershipCostBreakdownSlice {
  /** Human-readable category label (e.g. "Depreciation"). */
  label: string;
  /** Dollar cost of this category over the full hold. */
  amount: number;
  /** Share of totalCost, as a percent 0–100 (rounded to 1 dp). 0 when totalCost is 0. */
  pct: number;
}

export interface OwnershipCostResult {
  /** purchasePrice − estimatedResaleValue. Value lost over the hold. */
  depreciation: number;
  /** Total loan interest over the hold (passed through from input). */
  financing: number;
  /** annualInsurance × ownershipYears. */
  insurance: number;
  /** annualMaintenance × ownershipYears. */
  maintenance: number;
  /** annualRegistrationFees × ownershipYears. */
  registration: number;
  /** (milesPerYear / mpg × fuelPricePerGallon) × ownershipYears. */
  fuel: number;
  /** Sum of all six categories. */
  totalCost: number;
  /** totalCost / ownershipYears. */
  costPerYear: number;
  /** totalCost / (ownershipYears × 12). */
  costPerMonth: number;
  /** totalCost / (milesPerYear × ownershipYears). */
  costPerMile: number;
  /** Per-category breakdown with each share of the total, largest-first. */
  breakdown: OwnershipCostBreakdownSlice[];
}

export function computeOwnershipCost(inputs: OwnershipCostInputs): OwnershipCostResult {
  const {
    purchasePrice,
    estimatedResaleValue,
    ownershipYears,
    financingInterestTotal,
    annualInsurance,
    annualMaintenance,
    annualRegistrationFees,
    milesPerYear,
    mpg,
    fuelPricePerGallon,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(purchasePrice, "purchasePrice");
  assertNonNegative(estimatedResaleValue, "estimatedResaleValue");
  assertPositive(ownershipYears, "ownershipYears");
  assertNonNegative(financingInterestTotal, "financingInterestTotal");
  assertNonNegative(annualInsurance, "annualInsurance");
  assertNonNegative(annualMaintenance, "annualMaintenance");
  assertNonNegative(annualRegistrationFees, "annualRegistrationFees");
  assertPositive(milesPerYear, "milesPerYear");
  assertPositive(mpg, "mpg");
  assertNonNegative(fuelPricePerGallon, "fuelPricePerGallon");
  if (estimatedResaleValue > purchasePrice) {
    throw new RangeError(
      `estimatedResaleValue (${estimatedResaleValue}) cannot exceed purchasePrice (${purchasePrice}); a vehicle cannot be worth more at resale than at purchase in this model`,
    );
  }

  // --- The six cost categories -------------------------------------------
  const depreciation = purchasePrice - estimatedResaleValue;
  const financing = financingInterestTotal;
  const insurance = annualInsurance * ownershipYears;
  const maintenance = annualMaintenance * ownershipYears;
  const registration = annualRegistrationFees * ownershipYears;
  // Gallons per year = milesPerYear / mpg; × price = annual fuel spend; × years = total.
  const fuel = (milesPerYear / mpg) * fuelPricePerGallon * ownershipYears;

  const totalCost = depreciation + financing + insurance + maintenance + registration + fuel;

  // --- Derived per-unit figures ------------------------------------------
  const costPerYear = totalCost / ownershipYears;
  const costPerMonth = totalCost / (ownershipYears * 12);
  const costPerMile = totalCost / (milesPerYear * ownershipYears);

  // --- Breakdown with shares ---------------------------------------------
  const rawBreakdown: { label: string; amount: number }[] = [
    { label: "Depreciation", amount: depreciation },
    { label: "Fuel", amount: fuel },
    { label: "Insurance", amount: insurance },
    { label: "Maintenance", amount: maintenance },
    { label: "Financing", amount: financing },
    { label: "Registration & taxes", amount: registration },
  ];

  const breakdown: OwnershipCostBreakdownSlice[] = rawBreakdown
    .map((slice) => ({
      label: slice.label,
      amount: round2(slice.amount),
      pct: totalCost > 0 ? round1((slice.amount / totalCost) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    depreciation: round2(depreciation),
    financing: round2(financing),
    insurance: round2(insurance),
    maintenance: round2(maintenance),
    registration: round2(registration),
    fuel: round2(fuel),
    totalCost: round2(totalCost),
    costPerYear: round2(costPerYear),
    costPerMonth: round2(costPerMonth),
    costPerMile: round4(costPerMile),
    breakdown,
  };
}

// ---------- helpers -----------------------------------------------------

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
