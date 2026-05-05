/**
 * Payroll Tax (First Hire) — fully-loaded employer cost for a first W-2 hire.
 *
 * Computes the "true" cost of an employee beyond the gross wage: employer-side
 * FICA (Social Security + Medicare), federal unemployment (FUTA), state
 * unemployment (SUTA), workers' compensation insurance, and benefits. The
 * "effective load" output (fully-loaded ÷ gross) is the headline number an
 * owner needs to budget the hire honestly — the conventional 1.25-1.4x rule
 * of thumb is verifiable, not a guess.
 *
 * Sources:
 * - IRS Publication 15 (Circular E), Employer's Tax Guide:
 *   https://www.irs.gov/forms-pubs/about-publication-15
 * - IRS Publication 15-T, Federal Income Tax Withholding Methods:
 *   https://www.irs.gov/forms-pubs/about-publication-15-t
 * - SSA Contribution and Benefit Base (SS wage base):
 *   https://www.ssa.gov/oact/cola/cbb.html
 * - DOL Federal Unemployment Tax Act (FUTA):
 *   https://www.dol.gov/agencies/whd/state/contractors
 * - National Council on Compensation Insurance (NCCI), workers' comp class codes:
 *   https://www.ncci.com
 *
 * NOT included (out of scope, document in FAQ):
 * - Employee-side withholding (Pub 15-T) — calculator returns employer cost only.
 * - State income tax withholding (employer doesn't pay it, but withholds it).
 * - State disability insurance (CA SDI, NY SDI/PFL, NJ TDI/FLI) — varies by
 *   state; document in FAQ as a callout.
 * - Local payroll taxes (NYC MCTMT, San Francisco gross receipts, etc.).
 *
 * FIXME (annual refresh): Constants below are 2026 values. Refresh every
 * December for the upcoming tax year. State SUTA rates and wage bases shift
 * yearly; SS wage base shifts annually with COLA; FUTA credit reduction
 * states change yearly per DOL credit-reduction notice.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

/**
 * Module-scoped tax-year constants. Prefixed `PAYROLL_` to avoid collision
 * with sibling tax-calc modules (quarterly-tax, self-employment-tax) that
 * export their own TAX_YEAR / PAYROLL_SS_WAGE_BASE_2026 from the same barrel.
 * Re-validate every December for the upcoming tax year.
 */
export const PAYROLL_TAX_YEAR = 2026;

// --- Federal constants (2026) -----------------------------------------------
export const PAYROLL_SS_WAGE_BASE_2026 = 176_100;
export const EMPLOYER_FICA_SS_RATE = 0.062;
export const EMPLOYER_FICA_MEDICARE_RATE = 0.0145;
export const FUTA_WAGE_BASE = 7_000;
/** Net FUTA rate after the standard 5.4% state UI tax credit. */
export const FUTA_RATE_NORMAL_CREDIT = 0.006;
/** Gross FUTA rate (no state credit; for credit-reduction states). */
export const FUTA_RATE_NO_CREDIT = 0.060;

// --- State SUTA presets (2026, "new employer" rates) ------------------------
// Approximate new-employer rates as of 2026; rates change yearly + depend on
// industry experience rating. Confirm with the state's Department of Labor /
// Workforce Agency before relying on these for legal/compliance purposes.
// FIXME (2026-12 refresh): re-validate every wageBase + rate against state DOL.
export interface SutaPreset {
  rate: number | null;
  wageBase: number | null;
  /** Display name. Null for "custom" so callers know to render their own. */
  label: string;
}

export const SUTA_PRESETS_2026: Record<string, SutaPreset> = {
  CA: { rate: 0.034, wageBase: 7_000, label: "California" },
  TX: { rate: 0.027, wageBase: 9_000, label: "Texas" },
  NY: { rate: 0.041, wageBase: 12_500, label: "New York" },
  FL: { rate: 0.027, wageBase: 7_000, label: "Florida" },
  IL: { rate: 0.0395, wageBase: 13_590, label: "Illinois" },
  PA: { rate: 0.036, wageBase: 10_000, label: "Pennsylvania" },
  OH: { rate: 0.027, wageBase: 9_000, label: "Ohio" },
  GA: { rate: 0.027, wageBase: 9_500, label: "Georgia" },
  WA: { rate: 0.019, wageBase: 67_600, label: "Washington" },
  MA: { rate: 0.0218, wageBase: 15_000, label: "Massachusetts" },
  NC: { rate: 0.01, wageBase: 28_700, label: "North Carolina" },
  AZ: { rate: 0.02, wageBase: 7_000, label: "Arizona" },
  custom: { rate: null, wageBase: null, label: "Custom (other state)" },
};

// --- Workers' comp presets (NCCI class-code rough averages) -----------------
// Rates expressed as a decimal of payroll. NCCI publishes class-code rates
// per $100 of payroll; these are approximate national medians per class.
// Actual rate depends on state, carrier, and the employer's experience mod.
// FIXME (2026-12 refresh): re-validate against NCCI's annual rate publications.
export interface WorkersCompPreset {
  rate: number | null;
  label: string;
  /** A representative NCCI class code for context (not exhaustive). */
  classCode: string;
}

export const WORKERS_COMP_PRESETS: Record<string, WorkersCompPreset> = {
  office_clerical: { rate: 0.003, label: "Office / clerical", classCode: "8810" },
  professional_services: {
    rate: 0.005,
    label: "Professional services",
    classCode: "8742 / 8820",
  },
  retail: { rate: 0.015, label: "Retail store", classCode: "8017 / 8033" },
  restaurant: { rate: 0.025, label: "Restaurant", classCode: "9082 / 9083" },
  light_manufacturing: {
    rate: 0.04,
    label: "Light manufacturing",
    classCode: "varies (3000-series)",
  },
  construction: { rate: 0.09, label: "Construction (general)", classCode: "varies" },
  roofing: { rate: 0.18, label: "Roofing", classCode: "5551" },
  custom: { rate: null, label: "Custom (other industry)", classCode: "—" },
};

// ---------------------------------------------------------------------------
// Inputs / outputs
// ---------------------------------------------------------------------------

export interface PayrollTaxFirstHireInputs {
  /** Annual gross wage paid to the employee (W-2 box 1 equivalent). */
  annualGrossWage: number;
  /**
   * Two-letter state code matching a key in SUTA_PRESETS_2026, or "custom"
   * to use the customSutaRate + customSutaWageBase fields.
   */
  state: string;
  /** Required when state === "custom". Decimal (0.025 = 2.5%). */
  customSutaRate?: number;
  /** Required when state === "custom". Dollar amount of taxable wage base. */
  customSutaWageBase?: number;
  /**
   * Industry class key matching a key in WORKERS_COMP_PRESETS, or "custom"
   * to use customWorkersCompRate.
   */
  industryClass: string;
  /** Required when industryClass === "custom". Decimal (0.025 = 2.5%). */
  customWorkersCompRate?: number;
  /** Monthly benefits cost (health, dental, 401k match, etc.). Default 0. */
  monthlyBenefitsCost?: number;
}

export interface PayrollTaxBreakdownItem {
  label: string;
  amount: number;
  /** Share of fully-loaded cost (0-1). */
  share: number;
}

export interface PayrollTaxFirstHireResult {
  taxYear: number;
  grossWageAnnual: number;
  /** Employer Social Security tax: min(wage, SS base) × 6.2%. */
  employerFicaSS: number;
  /** Employer Medicare tax: wage × 1.45% (uncapped). */
  employerFicaMedicare: number;
  /** FUTA: min(wage, $7,000) × 0.6% (assumes state credit). */
  employerFuta: number;
  /** SUTA: min(wage, state wage base) × state new-employer rate. */
  employerSuta: number;
  /** State wage base actually used (for transparency). */
  sutaWageBaseUsed: number;
  /** SUTA rate actually used (decimal). */
  sutaRateUsed: number;
  /** Workers' comp premium: wage × industry rate. */
  workersComp: number;
  /** Workers' comp rate used (decimal). */
  workersCompRateUsed: number;
  /** Annualized benefits cost (monthly × 12). */
  benefitsAnnual: number;
  /** Sum of wage + all employer-side adders. */
  fullyLoadedCost: number;
  /**
   * fullyLoadedCost ÷ grossWageAnnual. Typically 1.10-1.30 for low-risk
   * office work, 1.40+ for construction/roofing. NaN when grossWage is 0.
   */
  effectiveLoad: number;
  /**
   * Component breakdown for stacked-bar visualization, in fixed order:
   * Wage, FICA SS, FICA Medicare, FUTA, SUTA, Workers Comp, Benefits.
   * Each item's `share` is the fraction of fullyLoadedCost. Shares sum to 1.0.
   */
  breakdown: PayrollTaxBreakdownItem[];
}

// ---------------------------------------------------------------------------
// Compute
// ---------------------------------------------------------------------------

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

export function computePayrollTaxFirstHire(
  inputs: PayrollTaxFirstHireInputs,
): PayrollTaxFirstHireResult {
  // --- Validate ------------------------------------------------------------
  // Allow $0 wage (returns all-zero breakdown) but reject negative + non-finite.
  assertNonNegative(inputs.annualGrossWage, "annualGrossWage");
  if (inputs.annualGrossWage < 0) {
    throw new RangeError(
      `annualGrossWage must be ≥ 0; got ${inputs.annualGrossWage}`,
    );
  }

  if (typeof inputs.state !== "string" || inputs.state.length === 0) {
    throw new RangeError(`state must be a non-empty string; got ${inputs.state}`);
  }
  const sutaPreset = SUTA_PRESETS_2026[inputs.state];
  if (!sutaPreset) {
    throw new RangeError(
      `state "${inputs.state}" is not a recognized SUTA preset. Use one of: ${Object.keys(
        SUTA_PRESETS_2026,
      ).join(", ")}`,
    );
  }

  if (typeof inputs.industryClass !== "string" || inputs.industryClass.length === 0) {
    throw new RangeError(
      `industryClass must be a non-empty string; got ${inputs.industryClass}`,
    );
  }
  const wcPreset = WORKERS_COMP_PRESETS[inputs.industryClass];
  if (!wcPreset) {
    throw new RangeError(
      `industryClass "${inputs.industryClass}" is not a recognized workers' comp preset. Use one of: ${Object.keys(
        WORKERS_COMP_PRESETS,
      ).join(", ")}`,
    );
  }

  // Resolve SUTA rate + wage base (preset OR custom).
  let sutaRate: number;
  let sutaWageBase: number;
  if (inputs.state === "custom") {
    if (inputs.customSutaRate === undefined || inputs.customSutaWageBase === undefined) {
      throw new RangeError(
        'state="custom" requires customSutaRate and customSutaWageBase to be provided.',
      );
    }
    assertNonNegative(inputs.customSutaRate, "customSutaRate");
    assertPositive(inputs.customSutaWageBase, "customSutaWageBase");
    if (inputs.customSutaRate > 1) {
      throw new RangeError(
        `customSutaRate must be ≤ 1 (it's a decimal); got ${inputs.customSutaRate}`,
      );
    }
    sutaRate = inputs.customSutaRate;
    sutaWageBase = inputs.customSutaWageBase;
  } else {
    // Non-null asserted by the preset lookup branch above.
    sutaRate = sutaPreset.rate as number;
    sutaWageBase = sutaPreset.wageBase as number;
  }

  // Resolve workers' comp rate.
  let wcRate: number;
  if (inputs.industryClass === "custom") {
    if (inputs.customWorkersCompRate === undefined) {
      throw new RangeError(
        'industryClass="custom" requires customWorkersCompRate to be provided.',
      );
    }
    assertNonNegative(inputs.customWorkersCompRate, "customWorkersCompRate");
    if (inputs.customWorkersCompRate > 1) {
      throw new RangeError(
        `customWorkersCompRate must be ≤ 1 (it's a decimal); got ${inputs.customWorkersCompRate}`,
      );
    }
    wcRate = inputs.customWorkersCompRate;
  } else {
    wcRate = wcPreset.rate as number;
  }

  // Validate benefits.
  const monthlyBenefits = inputs.monthlyBenefitsCost ?? 0;
  if (monthlyBenefits !== 0) {
    assertNonNegative(monthlyBenefits, "monthlyBenefitsCost");
  } else {
    // Still guard against NaN explicitly when 0.
    assertFinite(monthlyBenefits, "monthlyBenefitsCost");
  }

  const wage = inputs.annualGrossWage;

  // --- Federal payroll taxes ----------------------------------------------
  // Employer SS: 6.2% on the first $176,100 of wages (2026 SS wage base).
  const employerFicaSS = Math.min(wage, PAYROLL_SS_WAGE_BASE_2026) * EMPLOYER_FICA_SS_RATE;

  // Employer Medicare: 1.45% on all wages (uncapped). Note: the 0.9%
  // "Additional Medicare Tax" on wages above $200K is employee-side only —
  // the employer doesn't match it.
  const employerFicaMedicare = wage * EMPLOYER_FICA_MEDICARE_RATE;

  // FUTA: 6.0% gross, reduced to 0.6% net for employers in states that pay
  // their state UI taxes on time (the "5.4% credit"). Almost every employer
  // qualifies for the credit; credit-reduction states (announced annually
  // by DOL) lose part of it. We assume standard credit by default.
  const employerFuta = Math.min(wage, FUTA_WAGE_BASE) * FUTA_RATE_NORMAL_CREDIT;

  // --- State SUTA ----------------------------------------------------------
  const employerSuta = Math.min(wage, sutaWageBase) * sutaRate;

  // --- Workers' comp ------------------------------------------------------
  // Premium ≈ payroll × class-rate. Real-world quotes layer on the experience
  // mod (E-Mod) and state assessments; this is the unmodified base premium.
  const workersComp = wage * wcRate;

  // --- Benefits -----------------------------------------------------------
  const benefitsAnnual = monthlyBenefits * 12;

  // --- Totals -------------------------------------------------------------
  const fullyLoadedCost =
    wage +
    employerFicaSS +
    employerFicaMedicare +
    employerFuta +
    employerSuta +
    workersComp +
    benefitsAnnual;

  // Effective load = fully-loaded ÷ gross. NaN when gross is 0 (no meaningful
  // multiplier on a zero base).
  const effectiveLoad = wage > 0 ? fullyLoadedCost / wage : Number.NaN;

  // --- Breakdown for chart ------------------------------------------------
  const components: Array<{ label: string; amount: number }> = [
    { label: "Gross wage", amount: wage },
    { label: "Employer SS (6.2%)", amount: employerFicaSS },
    { label: "Employer Medicare (1.45%)", amount: employerFicaMedicare },
    { label: "FUTA", amount: employerFuta },
    { label: "SUTA", amount: employerSuta },
    { label: "Workers' comp", amount: workersComp },
    { label: "Benefits", amount: benefitsAnnual },
  ];
  const breakdown: PayrollTaxBreakdownItem[] = components.map((c) => ({
    label: c.label,
    amount: round2(c.amount),
    share: fullyLoadedCost > 0 ? round4(c.amount / fullyLoadedCost) : 0,
  }));

  return {
    taxYear: PAYROLL_TAX_YEAR,
    grossWageAnnual: round2(wage),
    employerFicaSS: round2(employerFicaSS),
    employerFicaMedicare: round2(employerFicaMedicare),
    employerFuta: round2(employerFuta),
    employerSuta: round2(employerSuta),
    sutaWageBaseUsed: round2(sutaWageBase),
    sutaRateUsed: round4(sutaRate),
    workersComp: round2(workersComp),
    workersCompRateUsed: round4(wcRate),
    benefitsAnnual: round2(benefitsAnnual),
    fullyLoadedCost: round2(fullyLoadedCost),
    effectiveLoad: Number.isFinite(effectiveLoad) ? round4(effectiveLoad) : effectiveLoad,
    breakdown,
  };
}
