/**
 * State Solar Incentive Stacker — hierarchical net-cost-after-incentives engine.
 *
 * Stacks every available solar incentive layer into a single net system cost.
 * This is a PURE-MATH estimator — it sums the dollar value of the incentive
 * layers you enter (federal credit, state income-tax credit, SREC program
 * revenue, property-tax exemption, sales-tax exemption, utility rebate) and
 * subtracts the total from the gross installed cost. Every amount and rate is
 * a USER INPUT — this tool does not look up your state's programs and does not
 * assert any incentive figure as fact. You supply the numbers from the DSIRE
 * database, your state energy office, and the controlling tax code; the engine
 * does the present-value math and the stacking arithmetic.
 *
 * The math, in one line:
 *
 *   net cost = max(0, grossCost − Σ incentive layers)
 *
 * Detail:
 *
 *   1. SREC layer (present value). A Solar Renewable Energy Certificate
 *      represents 1 MWh (1,000 kWh) of generation. The system earns:
 *        srecAnnualCount = annualProductionKwh / 1000          (SRECs/yr = MWh/yr)
 *        annualSrecIncome = srecAnnualCount × srecPricePerMwh   ($/yr)
 *      Because that income arrives over many years, it is worth less than its
 *      undiscounted sum today. The engine values it as an ordinary annuity:
 *        srecPresentValue = annualSrecIncome × annuityPV(srecYears, srecDiscountPct)
 *
 *   2. Property-tax exemption layer (present value). A state solar property-tax
 *      exemption saves a fixed annual amount over the exemption window. Same
 *      annuity treatment:
 *        propertyTaxPresentValue =
 *          propertyTaxAnnualSavings × annuityPV(propertyTaxExemptionYears, propertyTaxDiscountPct)
 *
 *   3. Lump-sum layers are taken at face value: the federal credit, the state
 *      income-tax credit, the sales-tax exemption, and the utility rebate are
 *      one-time dollar amounts entered directly.
 *
 *   4. The layers are summed in a fixed, reportable order (Federal, State income
 *      tax credit, SREC PV, Property-tax PV, Sales-tax exemption, Utility rebate)
 *      to give totalIncentiveValue. The net cost is the gross cost minus that
 *      total, floored at zero (an over-incentivized system cannot net below $0):
 *        netCost = max(0, grossCost − totalIncentiveValue)
 *      The effective incentive rate is computed on the CAPPED net, so it never
 *      exceeds 100%:
 *        effectiveIncentiveRatePct = (grossCost − netCost) / grossCost × 100
 *
 * Annuity present value of $1/yr for n years at rate r%:
 *        annuityPV(n, r) = (1 − (1 + r)^−n) / r        for r > 0
 *        annuityPV(n, 0) = n                            (no discounting — straight sum)
 *
 * On the federal layer: the residential clean-energy credit under IRC §25D —
 * the 30% federal credit that covered residential solar — EXPIRED on December
 * 31, 2025 (the One Big Beautiful Bill Act / OBBBA did not extend it). For new
 * residential installations in 2026 and beyond it is no longer available, so
 * `federalCredit` DEFAULTS TO 0. The credit that remains in federal law, IRC
 * §48E (Clean Electricity Investment Credit), is a commercial/industrial credit
 * — not a residential one — so leave the federal layer at 0 unless a commercial
 * §48E structure genuinely applies to your project.
 *
 * Sources (used as dated context — you enter your own figures; this is not a
 * per-program quote):
 *   - DSIRE — Database of State Incentives for Renewables & Efficiency
 *     (NC Clean Energy Technology Center, NC State University, DOE-funded):
 *       https://www.dsireusa.org
 *   - IRC §48E — Clean Electricity Investment Credit (the controlling federal
 *     authority after §25D's December 31, 2025 expiration):
 *       https://www.law.cornell.edu/uscode/text/26/48E
 *   - EIA Form EIA-861 — Annual Electric Power Industry Report (utility rate data):
 *       https://www.eia.gov/electricity/data/eia861/
 *   - NREL PVWatts — production-estimate methodology:
 *       https://pvwatts.nrel.gov
 *
 * Disclaimer: this calculator is educational and NOT tax advice. Incentive
 * amounts and program availability change frequently — verify current program
 * terms with the DSIRE database, your state energy office, and a licensed tax
 * professional before signing an installation contract. SREC values fluctuate
 * with market supply and demand; the present values here reflect the figures
 * and discount rate you enter, not guaranteed future income.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface SolarIncentiveInputs {
  /** Gross installed system cost before any incentives, in dollars. Must be > 0. */
  grossCost: number;
  /** Estimated annual production in kWh (>= 0). Drives the SREC count (kWh / 1000 = MWh = SRECs/yr). */
  annualProductionKwh: number;
  /**
   * Federal tax-credit dollar value. Optional; defaults to 0. The residential
   * §25D credit expired Dec 31, 2025 — leave at 0 unless a commercial §48E
   * structure applies.
   */
  federalCredit?: number;
  /** Dollar value of the state income-tax credit. Optional; defaults to 0. */
  stateIncomeTaxCredit?: number;
  /** SREC price in dollars per MWh. Optional; defaults to 0. */
  srecPricePerMwh?: number;
  /** Number of years SREC income is earned. Optional; defaults to 10. Integer in [0, 20]. */
  srecYears?: number;
  /** Discount rate applied to the SREC income annuity, in percent. Optional; defaults to 5. Range [0, 20]. */
  srecDiscountPct?: number;
  /** Annual property-tax savings from a solar exemption, in dollars. Optional; defaults to 0. */
  propertyTaxAnnualSavings?: number;
  /** Number of years the property-tax exemption applies. Optional; defaults to 20. Integer in [0, 30]. */
  propertyTaxExemptionYears?: number;
  /** Discount rate applied to the property-tax annuity, in percent. Optional; defaults to 5. Range [0, 20]. */
  propertyTaxDiscountPct?: number;
  /** One-time sales-tax exemption on equipment, in dollars. Optional; defaults to 0. */
  salesTaxExemption?: number;
  /** One-time upfront utility rebate, in dollars. Optional; defaults to 0. */
  utilityRebate?: number;
}

export interface IncentiveLayer {
  /** Human-readable name of the incentive layer. */
  label: string;
  /** Dollar value of the layer (present value for the SREC and property-tax layers). */
  value: number;
}

export interface SolarIncentiveResult {
  /** Gross installed cost, echoed back (rounded to cents). */
  grossCost: number;
  /** SRECs earned per year = annualProductionKwh / 1000 (rounded to 2 dp). */
  srecAnnualCount: number;
  /** Present value of the SREC income stream over srecYears at srecDiscountPct. */
  srecPresentValue: number;
  /** Present value of the property-tax savings over the exemption window. */
  propertyTaxPresentValue: number;
  /**
   * The incentive layers in a fixed, reportable order:
   * Federal, State income-tax credit, SREC PV, Property-tax PV,
   * Sales-tax exemption, Utility rebate.
   */
  layers: IncentiveLayer[];
  /** Sum of every layer's value. */
  totalIncentiveValue: number;
  /** Net system cost after all incentives = max(0, grossCost − totalIncentiveValue). */
  netCost: number;
  /** Effective incentive rate on the capped net = (grossCost − netCost) / grossCost × 100. */
  effectiveIncentiveRatePct: number;
}

/** Default SREC income horizon in years (typical program term). */
export const DEFAULT_SREC_YEARS = 10;
/** Default property-tax exemption horizon in years. */
export const DEFAULT_PROPERTY_TAX_EXEMPTION_YEARS = 20;
/** Default discount rate applied to multi-year incentive annuities (percent). */
export const DEFAULT_DISCOUNT_PCT = 5;

const KWH_PER_MWH = 1000;
const MAX_SREC_YEARS = 20;
const MAX_PROPERTY_TAX_YEARS = 30;
const MAX_DISCOUNT_PCT = 20;

/**
 * Present value of an ordinary annuity of $1 per year for `years` years at a
 * per-period rate of `ratePct` percent.
 *
 *   ratePct > 0  →  (1 − (1 + r)^−n) / r       where r = ratePct / 100
 *   ratePct == 0 →  n                           (no discounting — straight sum)
 *
 * Caller is responsible for validating ranges; this helper assumes
 * `years >= 0` and `ratePct >= 0`.
 */
export function annuityPV(years: number, ratePct: number): number {
  if (years <= 0) return 0;
  if (ratePct === 0) return years;
  const r = ratePct / 100;
  return (1 - Math.pow(1 + r, -years)) / r;
}

export function computeIncentiveStack(inputs: SolarIncentiveInputs): SolarIncentiveResult {
  const {
    grossCost,
    annualProductionKwh,
    federalCredit = 0,
    stateIncomeTaxCredit = 0,
    srecPricePerMwh = 0,
    srecYears = DEFAULT_SREC_YEARS,
    srecDiscountPct = DEFAULT_DISCOUNT_PCT,
    propertyTaxAnnualSavings = 0,
    propertyTaxExemptionYears = DEFAULT_PROPERTY_TAX_EXEMPTION_YEARS,
    propertyTaxDiscountPct = DEFAULT_DISCOUNT_PCT,
    salesTaxExemption = 0,
    utilityRebate = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(grossCost, "grossCost");
  assertNonNegative(annualProductionKwh, "annualProductionKwh");
  assertNonNegative(federalCredit, "federalCredit");
  assertNonNegative(stateIncomeTaxCredit, "stateIncomeTaxCredit");
  assertNonNegative(srecPricePerMwh, "srecPricePerMwh");
  assertNonNegative(propertyTaxAnnualSavings, "propertyTaxAnnualSavings");
  assertNonNegative(salesTaxExemption, "salesTaxExemption");
  assertNonNegative(utilityRebate, "utilityRebate");

  assertFinite(srecYears, "srecYears");
  if (!Number.isInteger(srecYears) || srecYears < 0 || srecYears > MAX_SREC_YEARS) {
    throw new RangeError(
      `srecYears must be an integer between 0 and ${MAX_SREC_YEARS}; got ${srecYears}`,
    );
  }

  assertFinite(propertyTaxExemptionYears, "propertyTaxExemptionYears");
  if (
    !Number.isInteger(propertyTaxExemptionYears) ||
    propertyTaxExemptionYears < 0 ||
    propertyTaxExemptionYears > MAX_PROPERTY_TAX_YEARS
  ) {
    throw new RangeError(
      `propertyTaxExemptionYears must be an integer between 0 and ${MAX_PROPERTY_TAX_YEARS}; got ${propertyTaxExemptionYears}`,
    );
  }

  assertFinite(srecDiscountPct, "srecDiscountPct");
  if (srecDiscountPct < 0 || srecDiscountPct > MAX_DISCOUNT_PCT) {
    throw new RangeError(`srecDiscountPct must be between 0 and ${MAX_DISCOUNT_PCT}; got ${srecDiscountPct}`);
  }

  assertFinite(propertyTaxDiscountPct, "propertyTaxDiscountPct");
  if (propertyTaxDiscountPct < 0 || propertyTaxDiscountPct > MAX_DISCOUNT_PCT) {
    throw new RangeError(
      `propertyTaxDiscountPct must be between 0 and ${MAX_DISCOUNT_PCT}; got ${propertyTaxDiscountPct}`,
    );
  }

  // --- SREC layer (present value) ----------------------------------------
  const srecAnnualCount = annualProductionKwh / KWH_PER_MWH;
  const annualSrecIncome = srecAnnualCount * srecPricePerMwh;
  const srecPresentValue = annualSrecIncome * annuityPV(srecYears, srecDiscountPct);

  // --- Property-tax exemption layer (present value) ----------------------
  const propertyTaxPresentValue =
    propertyTaxAnnualSavings * annuityPV(propertyTaxExemptionYears, propertyTaxDiscountPct);

  // --- Stack the layers in the fixed reporting order ---------------------
  const layers: IncentiveLayer[] = [
    { label: "Federal credit (§25D expired Dec 2025; §48E commercial only)", value: round2(federalCredit) },
    { label: "State income tax credit", value: round2(stateIncomeTaxCredit) },
    { label: "SREC income (present value)", value: round2(srecPresentValue) },
    { label: "Property-tax exemption (present value)", value: round2(propertyTaxPresentValue) },
    { label: "Sales-tax exemption", value: round2(salesTaxExemption) },
    { label: "Utility rebate", value: round2(utilityRebate) },
  ];

  // Sum the UNROUNDED layer values for the total so rounding never drifts.
  const totalIncentiveValueRaw =
    federalCredit +
    stateIncomeTaxCredit +
    srecPresentValue +
    propertyTaxPresentValue +
    salesTaxExemption +
    utilityRebate;

  const netCostRaw = Math.max(0, grossCost - totalIncentiveValueRaw);
  // Effective rate is computed on the CAPPED net so it never exceeds 100%.
  const effectiveIncentiveRatePct = ((grossCost - netCostRaw) / grossCost) * 100;

  return {
    grossCost: round2(grossCost),
    srecAnnualCount: round2(srecAnnualCount),
    srecPresentValue: round2(srecPresentValue),
    propertyTaxPresentValue: round2(propertyTaxPresentValue),
    layers,
    totalIncentiveValue: round2(totalIncentiveValueRaw),
    netCost: round2(netCostRaw),
    effectiveIncentiveRatePct: round2(effectiveIncentiveRatePct),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
