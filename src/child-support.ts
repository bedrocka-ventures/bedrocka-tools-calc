/**
 * Child support estimator — simplified cross-model guideline math.
 *
 * Estimates a monthly child-support obligation under the three guideline
 * frameworks the U.S. states use, then layers in the most common add-ons
 * (health insurance, work-related childcare) and a SIMPLE shared-custody
 * adjustment. This is a PURE-MATH ESTIMATOR — it applies a model's arithmetic
 * to the figures the user supplies. It is NOT legal advice, NOT a case-outcome
 * prediction, and NOT a substitute for a family-law attorney. Family law
 * varies by state and county; an actual support order requires court filing.
 *
 * Why state guideline figures are USER INPUTS, never hardcoded:
 *
 *   Each state publishes its own guideline tables (the basic obligation for a
 *   combined income + number of children), its own obligor percentage schedule,
 *   and its own self-support reserve. Those tables are revised on a rolling
 *   4-year federal review cycle (45 CFR §302.56). Baking any single state's
 *   numbers into this engine would silently mislead users in the other 49
 *   states. So the engine takes the guideline figure as an input the user
 *   looks up from their own state's worksheet, and applies only the MODEL
 *   MECHANICS — which are stable and well-documented across states.
 *
 * THE THREE MODELS (the same family income can produce ~30% different
 * obligations across them):
 *
 *   1. Income Shares (38 states + DC). Both parents' incomes combine; the
 *      state's table assigns a "basic obligation" for that combined income and
 *      number of children; the obligor pays their proportional share of it.
 *        combinedIncome      = obligor + custodial
 *        obligorIncomeShare% = obligor / combined × 100
 *        baseObligation      = basicObligation × obligorIncomeShare% / 100
 *        add-ons (health + childcare) are apportioned by the same income share.
 *
 *   2. Percentage of Obligor Income (6 states). Only the obligor's income
 *      matters; the obligation is a flat statutory percentage that scales by
 *      the number of children.
 *        combinedIncome      = obligorMonthlyIncome   (custodial ignored)
 *        obligorIncomeShare% = 100
 *        baseObligation      = obligorMonthlyIncome × obligorPercentagePct / 100
 *        add-ons are added in FULL to the obligor (no income-share split).
 *
 *   3. Melson Formula (3 states — Delaware, Hawaii, Montana). A hybrid: first
 *      reserve a self-support amount for the obligor, then apportion the
 *      children's primary need by income share, then add a Standard of Living
 *      Allowance (SOLA) as a percentage of the obligor's remaining income.
 *        available           = max(0, obligorMonthlyIncome − selfSupportReserve)
 *        primaryNeed         = basicObligation × (obligor / combined)
 *        sola                = available × solaPct / 100
 *        baseObligation      = primaryNeed + sola
 *        add-ons are apportioned by income share (as in Income Shares).
 *
 * SHARED-CUSTODY ADJUSTMENT (a documented SIMPLIFICATION):
 *
 *   Most state guidelines reduce the obligation once overnights with the
 *   non-custodial parent cross a threshold (commonly 92, 110, or 128 nights),
 *   but the actual mechanic differs widely (sliding-scale vs cross-credit vs
 *   outside-guidelines for equal time). This engine uses ONE simple linear
 *   reduction so the direction and magnitude are visible — it is not any one
 *   state's formula:
 *
 *     if overnights > threshold:
 *       adjustment% = min(50, (overnights − threshold) / (365 − threshold) × 50)
 *     else:
 *       adjustment% = 0
 *
 *   i.e. zero reduction at/below the threshold, scaling linearly up to a 50%
 *   cap as overnights approach a full year. Treat shared-custody outputs as
 *   directional estimates only.
 *
 * FINAL OBLIGATION:
 *
 *     monthlyObligation = max(0, (baseObligation + addOnsApportioned)
 *                                  × (1 − adjustment% / 100))
 *     annualObligation  = monthlyObligation × 12
 *
 * NOT MODELED (by design — these are where the real order most often diverges):
 *   - Judicial deviations (extraordinary medical, private school, high-income
 *     stepdown, travel for visitation).
 *   - Imputed income for voluntarily unemployed / underemployed parents.
 *   - State-specific shared-custody cross-credit mechanics.
 *   - Cash medical support and uninsured-medical apportionment beyond premiums.
 *
 * Sources (used as dated context, not as a per-case quote):
 *   - HHS Office of Child Support Services (OCSS) — guideline models reference:
 *       https://www.acf.hhs.gov/css
 *   - 45 CFR §302.56 — state guideline review requirement (4-year cycle):
 *       https://www.law.cornell.edu/cfr/text/45/302.56
 *
 * Disclaimer: this calculator is educational. It is a simplified estimate using
 * the state guideline figures you enter — not legal advice. Consult a licensed
 * family-law attorney in your state.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/** The three U.S. child-support guideline frameworks. */
export type SupportModel = "income-shares" | "percentage-obligor" | "melson";

export interface ChildSupportInputs {
  /** Which guideline framework to apply. */
  model: SupportModel;
  /** Obligor (paying parent) gross monthly income. Must be > 0. */
  obligorMonthlyIncome: number;
  /**
   * Custodial parent gross monthly income. Must be >= 0. Used by income-shares
   * and melson; IGNORED for percentage-obligor (that model looks only at the
   * obligor's income).
   */
  custodialMonthlyIncome: number;
  /** Number of children covered by the order. Integer in [1, 10]. */
  numChildren: number;
  /**
   * The state guideline BASIC OBLIGATION for the combined income + number of
   * children — looked up by the user from their state's worksheet. Must be >= 0.
   * Required for income-shares and melson (the children's primary need).
   */
  basicObligation?: number;
  /**
   * The state's obligor PERCENTAGE for this number of children (percent, 0-60).
   * Required for percentage-obligor.
   */
  obligorPercentagePct?: number;
  /**
   * Melson: monthly self-support amount the obligor retains before any
   * obligation is computed. Must be >= 0. Required for melson.
   */
  selfSupportReserve?: number;
  /**
   * Melson: Standard of Living Allowance percentage applied to the obligor's
   * remaining (post-reserve) income (percent, 0-30). Required for melson.
   */
  solaPct?: number;
  /**
   * Overnights per year the children spend with the NON-CUSTODIAL parent.
   * Optional; defaults to 0. Integer in [0, 365].
   */
  overnights?: number;
  /**
   * Overnights threshold above which the shared-custody reduction applies.
   * Optional; defaults to 92 (a common value — real thresholds vary by state).
   * Integer in [1, 364].
   */
  sharedCustodyThreshold?: number;
  /** Child's portion of the monthly health-insurance premium. Optional; >= 0; default 0. */
  healthInsurancePremium?: number;
  /** Work-related monthly childcare cost. Optional; >= 0; default 0. */
  childcareCost?: number;
}

export interface ChildSupportResult {
  /** Echo of the model applied. */
  model: SupportModel;
  /**
   * Combined parental income: obligor + custodial for income-shares/melson;
   * equals the obligor's income for percentage-obligor.
   */
  combinedIncome: number;
  /**
   * Obligor's share of combined income, percent (2 dp). 100 for
   * percentage-obligor (only the obligor's income is considered).
   */
  obligorIncomeSharePct: number;
  /**
   * Model-specific base monthly obligation on the obligor, BEFORE add-ons and
   * the shared-custody adjustment.
   */
  baseObligation: number;
  /**
   * Add-ons (health insurance + childcare) attributed to the obligor: by income
   * share for income-shares/melson, in full for percentage-obligor.
   */
  addOnsApportioned: number;
  /** Shared-custody reduction percent applied (2 dp); 0 when at/below threshold. */
  sharedCustodyAdjustmentPct: number;
  /** Final monthly support after add-ons + custody adjustment, floored at 0. */
  monthlyObligation: number;
  /** monthlyObligation × 12. */
  annualObligation: number;
}

/** Common default overnights threshold for the shared-custody reduction. */
export const DEFAULT_SHARED_CUSTODY_THRESHOLD = 92;

const MIN_CHILDREN = 1;
const MAX_CHILDREN = 10;
const MAX_OBLIGOR_PERCENTAGE_PCT = 60;
const MAX_SOLA_PCT = 30;
const DAYS_IN_YEAR = 365;
const MAX_SHARED_CUSTODY_REDUCTION_PCT = 50;

export function computeChildSupport(inputs: ChildSupportInputs): ChildSupportResult {
  const {
    model,
    obligorMonthlyIncome,
    custodialMonthlyIncome,
    numChildren,
    basicObligation,
    obligorPercentagePct,
    selfSupportReserve,
    solaPct,
    overnights = 0,
    sharedCustodyThreshold = DEFAULT_SHARED_CUSTODY_THRESHOLD,
    healthInsurancePremium = 0,
    childcareCost = 0,
  } = inputs;

  // --- Validation: model ------------------------------------------------
  if (model !== "income-shares" && model !== "percentage-obligor" && model !== "melson") {
    throw new RangeError(
      `model must be one of "income-shares" | "percentage-obligor" | "melson"; got ${String(model)}`,
    );
  }

  // --- Validation: shared inputs ----------------------------------------
  assertPositive(obligorMonthlyIncome, "obligorMonthlyIncome");
  assertNonNegative(custodialMonthlyIncome, "custodialMonthlyIncome");

  assertFinite(numChildren, "numChildren");
  if (!Number.isInteger(numChildren) || numChildren < MIN_CHILDREN || numChildren > MAX_CHILDREN) {
    throw new RangeError(
      `numChildren must be an integer between ${MIN_CHILDREN} and ${MAX_CHILDREN}; got ${numChildren}`,
    );
  }

  assertNonNegative(healthInsurancePremium, "healthInsurancePremium");
  assertNonNegative(childcareCost, "childcareCost");

  assertFinite(overnights, "overnights");
  if (!Number.isInteger(overnights) || overnights < 0 || overnights > DAYS_IN_YEAR) {
    throw new RangeError(`overnights must be an integer between 0 and ${DAYS_IN_YEAR}; got ${overnights}`);
  }

  assertFinite(sharedCustodyThreshold, "sharedCustodyThreshold");
  if (
    !Number.isInteger(sharedCustodyThreshold) ||
    sharedCustodyThreshold < 1 ||
    sharedCustodyThreshold > DAYS_IN_YEAR - 1
  ) {
    throw new RangeError(
      `sharedCustodyThreshold must be an integer between 1 and ${DAYS_IN_YEAR - 1}; got ${sharedCustodyThreshold}`,
    );
  }

  // --- Income share -----------------------------------------------------
  // For percentage-obligor the custodial income is ignored: combined income is
  // just the obligor's income, and the obligor's share is 100% by definition.
  const combinedIncome =
    model === "percentage-obligor"
      ? obligorMonthlyIncome
      : obligorMonthlyIncome + custodialMonthlyIncome;

  // combinedIncome >= obligorMonthlyIncome > 0, so the division is always safe.
  const obligorIncomeShare =
    model === "percentage-obligor" ? 1 : obligorMonthlyIncome / combinedIncome;
  const obligorIncomeSharePct = obligorIncomeShare * 100;

  // --- Base obligation by model -----------------------------------------
  let baseObligation: number;

  if (model === "income-shares") {
    assertNonNegative(requireField(basicObligation, "basicObligation", model), "basicObligation");
    baseObligation = (basicObligation as number) * obligorIncomeShare;
  } else if (model === "percentage-obligor") {
    const pct = requireField(obligorPercentagePct, "obligorPercentagePct", model);
    assertNonNegative(pct, "obligorPercentagePct");
    if (pct > MAX_OBLIGOR_PERCENTAGE_PCT) {
      throw new RangeError(
        `obligorPercentagePct must be between 0 and ${MAX_OBLIGOR_PERCENTAGE_PCT}; got ${pct}`,
      );
    }
    baseObligation = (obligorMonthlyIncome * pct) / 100;
  } else {
    // melson
    const primaryNeedBase = requireField(basicObligation, "basicObligation", model);
    assertNonNegative(primaryNeedBase, "basicObligation");
    const reserve = requireField(selfSupportReserve, "selfSupportReserve", model);
    assertNonNegative(reserve, "selfSupportReserve");
    const sola = requireField(solaPct, "solaPct", model);
    assertNonNegative(sola, "solaPct");
    if (sola > MAX_SOLA_PCT) {
      throw new RangeError(`solaPct must be between 0 and ${MAX_SOLA_PCT}; got ${sola}`);
    }

    const available = Math.max(0, obligorMonthlyIncome - reserve);
    const primaryNeed = primaryNeedBase * obligorIncomeShare;
    const solaAmount = (available * sola) / 100;
    baseObligation = primaryNeed + solaAmount;
  }

  // --- Add-ons ----------------------------------------------------------
  // Income-shares + melson apportion add-ons by income share; percentage-obligor
  // adds them in full (the custodial income is not in the picture).
  const addOnsTotal = healthInsurancePremium + childcareCost;
  const addOnsApportioned =
    model === "percentage-obligor" ? addOnsTotal : addOnsTotal * obligorIncomeShare;

  // --- Shared-custody adjustment (simple linear, documented simplification) --
  const sharedCustodyAdjustmentPct =
    overnights > sharedCustodyThreshold
      ? Math.min(
          MAX_SHARED_CUSTODY_REDUCTION_PCT,
          ((overnights - sharedCustodyThreshold) / (DAYS_IN_YEAR - sharedCustodyThreshold)) *
            MAX_SHARED_CUSTODY_REDUCTION_PCT,
        )
      : 0;

  // --- Final obligation -------------------------------------------------
  const monthlyObligation = Math.max(
    0,
    (baseObligation + addOnsApportioned) * (1 - sharedCustodyAdjustmentPct / 100),
  );
  const annualObligation = monthlyObligation * 12;

  return {
    model,
    combinedIncome: round2(combinedIncome),
    obligorIncomeSharePct: round2(obligorIncomeSharePct),
    baseObligation: round2(baseObligation),
    addOnsApportioned: round2(addOnsApportioned),
    sharedCustodyAdjustmentPct: round2(sharedCustodyAdjustmentPct),
    monthlyObligation: round2(monthlyObligation),
    annualObligation: round2(annualObligation),
  };
}

// ---------- helpers -----------------------------------------------------

/**
 * Guard for model-specific required fields: throws RangeError if the field
 * was omitted for a model that requires it. Returns the value so the caller
 * can keep narrowing in one expression.
 */
function requireField(value: number | undefined, label: string, model: SupportModel): number {
  if (value === undefined) {
    throw new RangeError(`${label} is required for the "${model}" model; got undefined`);
  }
  return value;
}

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
