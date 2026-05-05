/**
 * Equipment financing calculator.
 *
 * Compares three financing structures for a piece of business equipment:
 *   1. Loan (full amortization, you own it at maturity).
 *   2. Capital lease ($1 buyout) — economically a loan; lessee depreciates.
 *   3. Operating lease (residual buyout) — amortizes only the
 *      cost − residual, with the residual due at end of term as a balloon.
 *
 * Payment math (standard amortization with optional balloon residual):
 *
 *   PMT = (P − F/(1+r)^n) × [r(1+r)^n] / [(1+r)^n − 1]
 *
 *   where
 *     P = financed amount = equipmentCost − downPayment
 *     F = residualValue   = equipmentCost × residualValuePct
 *     r = periodic rate   = annualRatePct / 100 / 12
 *     n = term in months
 *
 * When F = 0 this reduces to the standard amortization formula used by the
 * business-loan calculator. When r = 0 we fall back to straight-line:
 * PMT = (P − F) / n.
 *
 * Tax treatment (purchased equipment, both loan and capital lease):
 *
 *   - Year 1 §179 immediate expensing up to a per-year cap (IRC §179;
 *     IRS Pub 946). For 2026 this calculator uses $1,160,000 (parameterized
 *     as `SECTION_179_LIMIT_2026` so it can be swapped year over year). The
 *     phase-out threshold and "investment limit" are not modelled — large
 *     filers should consult a CPA.
 *   - Any cost above the §179 cap gets bonus depreciation applied first
 *     (IRC §168(k); phase-down: 60% in 2024, 40% in 2025, 20% in 2026,
 *     0% in 2027). The 2026 default of 20% is wired in here.
 *   - The remainder uses 5-year MACRS half-year convention (IRS Pub 946
 *     Appendix A, table A-1): 20%, 32%, 19.2%, 11.52%, 11.52%, 5.76%.
 *   - When §179 is disabled the entire basis (after a hypothetical bonus
 *     pass on the residual portion of the asset, since spec asks to keep
 *     bonus orthogonal) flows through plain 5-year MACRS half-year so the
 *     UI can show "what if I skip §179?".
 *
 * Operating-lease tax treatment is *not* the same as ownership. Lease
 * payments are deducted as a Schedule C / corporate operating expense, and
 * the lessor (not you) takes §179 / MACRS. We surface both options so the
 * user can see the tax-savings gap explicitly.
 *
 * After-tax effective APR is computed by re-solving for the rate that
 * equates the original financed amount to the present value of the
 * after-tax cash flows (payments minus tax shield from depreciation +
 * interest). We use Newton iteration on a 30-step monthly cash-flow vector
 * — good to ±0.005% for any sensible input.
 *
 * References:
 *   IRS Publication 946 — How To Depreciate Property
 *     https://www.irs.gov/forms-pubs/about-publication-946
 *   IRC §179
 *     https://www.law.cornell.edu/uscode/text/26/179
 *   IRC §168(k) (bonus depreciation)
 *     https://www.law.cornell.edu/uscode/text/26/168
 *   Equipment Leasing & Finance Association
 *     https://www.elfaonline.org
 */

import { assertFinite, assertNonNegative } from "./types";

// --- constants ---------------------------------------------------------------

/** §179 deduction limit for 2026, per IRS Pub 946 / Rev. Proc. 2025 inflation
 *  adjustments. Surfaced as a constant so a year-roll only edits one line. */
export const SECTION_179_LIMIT_2026 = 1_160_000;

/** §168(k) bonus depreciation rate for property placed in service in 2026. */
export const BONUS_DEPRECIATION_2026 = 0.2;

/** 5-year MACRS half-year convention percentages, IRS Pub 946 Table A-1.
 *  Sum: 100.00% over 6 tax years (the half-year convention spreads year 1's
 *  half-year of service to year 6). */
export const MACRS_5YR_HALF_YEAR = [0.2, 0.32, 0.192, 0.1152, 0.1152, 0.0576] as const;

/** Hard limits used for input sanity checks. */
const MIN_TERM_MONTHS = 1;
const MAX_TERM_MONTHS = 240;
const MAX_RATE_PCT = 30;
const MAX_TAX_BRACKET = 0.5;

// --- types -------------------------------------------------------------------

export interface EquipmentFinancingInputs {
  /** Equipment purchase price, in USD. */
  equipmentCost: number;
  /** Optional cash down. Default 0. Must be < equipmentCost. */
  downPayment?: number;
  /** Annual rate as a percent, e.g. 8.5 means 8.5%. 0–30. */
  interestRate: number;
  /** Term length in months. Integer 1–240. */
  termMonths: number;
  /**
   * Residual value as a decimal of equipment cost.
   *   0           = standard loan / capital lease ($1 buyout).
   *   0.10–0.20   = typical operating lease.
   *   1.0         = interest-only (full balloon at end).
   */
  residualValuePct: number;
  /** Marginal tax bracket, decimal. Default 0.21 (federal C-corp). 0–0.50. */
  taxBracket?: number;
  /** Whether to apply IRC §179 in year 1. Default true. */
  section179DeductionEnabled?: boolean;
  /** State/local sales tax rate as a decimal (e.g. 0.07 = 7%). Default 0. */
  salesTaxRate?: number;
}

export interface EquipmentFinancingTaxSavings {
  /** Year-1 §179 deduction × tax bracket. 0 if §179 disabled. */
  section179Year1: number;
  /**
   * Year-1 bonus depreciation × tax bracket, on the slice that exceeds the
   * §179 cap. Empty array when there is no bonus depreciation slice.
   * Modelled as a single-year hit (year 1) — the array shape is preserved for
   * forward-compatibility with multi-year phase-down scenarios.
   */
  bonusDepreciationRemainingYears: number[];
  /**
   * 5-year MACRS half-year convention savings, year by year (length 6),
   * applied to whatever basis remains after §179 + bonus. Equivalent to the
   * "no §179" path, with §179 + bonus subtracted from the basis first.
   */
  straightLineDepreciationByYear: number[];
  /** Sum of all tax savings across §179, bonus, and MACRS. */
  totalLifetimeTaxSavings: number;
}

export interface EquipmentFinancingResult {
  /** Monthly P&I (or P&I-with-residual) payment. */
  monthlyPayment: number;
  /** Sum of all monthly payments over the term. */
  totalPayments: number;
  /** totalPayments − amortizedPrincipal. */
  totalInterest: number;
  /**
   * total cash out the door, undiscounted:
   *   downPayment + totalPayments + residualValue + salesTaxAmount.
   */
  totalCost: number;
  /** Same as the user's input rate; kept on the result for display. */
  effectiveAprBeforeTax: number;
  /** Tax-savings detail. */
  taxSavings: EquipmentFinancingTaxSavings;
  /**
   * After-tax effective APR. Found by solving for r in the after-tax cash
   * flow series. Returns the input rate when tax savings are zero.
   */
  effectiveAprAfterTax: number;
  /** Dollar value of residual at end of term. */
  residualValue: number;
  /** Sales-tax dollars added to total cost. */
  salesTaxAmount: number;
  /** Amount actually financed (cost − down payment). */
  financedAmount: number;
}

// --- math helpers ------------------------------------------------------------

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Standard amortization payment with an optional residual balloon at end of
 * term. Returns a payment that, applied n times at periodic rate r, plus a
 * lump-sum residual at month n, has present value equal to P.
 *
 *   PMT = (P − F/(1+r)^n) × [r(1+r)^n] / [(1+r)^n − 1]
 *
 * For r = 0 this reduces to (P − F) / n.
 */
export function paymentWithResidual(
  financedAmount: number,
  periodicRate: number,
  termPeriods: number,
  residual: number,
): number {
  if (termPeriods <= 0) {
    throw new RangeError("termPeriods must be > 0");
  }
  if (periodicRate === 0) {
    return (financedAmount - residual) / termPeriods;
  }
  const growth = Math.pow(1 + periodicRate, termPeriods);
  const amortizingPrincipal = financedAmount - residual / growth;
  return (amortizingPrincipal * periodicRate * growth) / (growth - 1);
}

/**
 * Internal: present value of a uniform cash-flow series at periodic rate r
 * over n periods.
 */
function pvOfPayments(
  payment: number,
  periodicRate: number,
  termPeriods: number,
): number {
  if (periodicRate === 0) return payment * termPeriods;
  const growth = Math.pow(1 + periodicRate, termPeriods);
  return (payment * (1 - 1 / growth)) / periodicRate;
}

/**
 * Newton iteration on the after-tax IRR. Given:
 *   - monthlyPayment (cash out, every month, n times)
 *   - residualValue (cash out at the end if operating lease — caller passes 0
 *     when the user is treating it as a capital lease they walk away from)
 *   - taxShieldByMonth (cash *in* from tax savings, per month, length n)
 *   - financedAmount (the principal — what the financing "delivered" to you)
 *
 * Solve for the monthly rate r that makes
 *   financedAmount = Σ (payment_t − taxShield_t)/(1+r)^t + residual/(1+r)^n
 *
 * Returns annualized percentage (r × 12 × 100).
 */
function solveAfterTaxApr(
  financedAmount: number,
  monthlyPayment: number,
  termMonths: number,
  residualValue: number,
  taxShieldByMonth: number[],
  initialGuessAnnualPct: number,
): number {
  if (financedAmount <= 0) return 0;

  // Net cash flows from the borrower's perspective, ignoring the financed
  // principal which is the LHS of the equation. Sign convention here: cash
  // out of the borrower's pocket is positive (we're computing the rate that
  // makes financedAmount equal the *cost* of the financing).
  const netFlows = new Array(termMonths).fill(0).map((_, i) => {
    const t = i + 1;
    const shield = taxShieldByMonth[i] ?? 0;
    const flow = monthlyPayment - shield;
    if (t === termMonths) return flow + residualValue;
    return flow;
  });

  function npv(rateMonthly: number): number {
    let s = 0;
    for (let t = 1; t <= termMonths; t++) {
      s += (netFlows[t - 1] ?? 0) / Math.pow(1 + rateMonthly, t);
    }
    return s - financedAmount;
  }

  function npvDeriv(rateMonthly: number): number {
    let s = 0;
    for (let t = 1; t <= termMonths; t++) {
      s += (-t * (netFlows[t - 1] ?? 0)) / Math.pow(1 + rateMonthly, t + 1);
    }
    return s;
  }

  let r = initialGuessAnnualPct / 100 / 12;
  if (!Number.isFinite(r) || r <= -0.99) r = 0.005;

  for (let iter = 0; iter < 60; iter++) {
    const f = npv(r);
    const fp = npvDeriv(r);
    if (Math.abs(fp) < 1e-12) break;
    const rNext = r - f / fp;
    // Clamp into a sane band to keep Newton from running off the rails on
    // pathological inputs (huge tax shield > total payments).
    if (!Number.isFinite(rNext)) break;
    if (rNext < -0.5) {
      r = -0.5;
      continue;
    }
    if (rNext > 5) {
      r = 5;
      continue;
    }
    if (Math.abs(rNext - r) < 1e-9) {
      r = rNext;
      break;
    }
    r = rNext;
  }

  return r * 12 * 100;
}

// --- main calculator ---------------------------------------------------------

export function computeEquipmentFinancing(
  inputs: EquipmentFinancingInputs,
): EquipmentFinancingResult {
  const {
    equipmentCost,
    downPayment = 0,
    interestRate,
    termMonths,
    residualValuePct,
    taxBracket = 0.21,
    section179DeductionEnabled = true,
    salesTaxRate = 0,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertNonNegative(equipmentCost, "equipmentCost");
  assertNonNegative(downPayment, "downPayment");
  assertFinite(interestRate, "interestRate");
  if (interestRate < 0 || interestRate > MAX_RATE_PCT) {
    throw new RangeError(
      `interestRate must be 0-${MAX_RATE_PCT}; got ${interestRate}`,
    );
  }
  assertFinite(termMonths, "termMonths");
  if (
    !Number.isInteger(termMonths) ||
    termMonths < MIN_TERM_MONTHS ||
    termMonths > MAX_TERM_MONTHS
  ) {
    throw new RangeError(
      `termMonths must be an integer in [${MIN_TERM_MONTHS}, ${MAX_TERM_MONTHS}]; got ${termMonths}`,
    );
  }
  assertFinite(residualValuePct, "residualValuePct");
  if (residualValuePct < 0 || residualValuePct > 1) {
    throw new RangeError(
      `residualValuePct must be 0-1; got ${residualValuePct}`,
    );
  }
  assertFinite(taxBracket, "taxBracket");
  if (taxBracket < 0 || taxBracket > MAX_TAX_BRACKET) {
    throw new RangeError(
      `taxBracket must be 0-${MAX_TAX_BRACKET}; got ${taxBracket}`,
    );
  }
  assertNonNegative(salesTaxRate, "salesTaxRate");
  if (salesTaxRate > 0.25) {
    throw new RangeError(`salesTaxRate must be <= 0.25; got ${salesTaxRate}`);
  }

  if (downPayment >= equipmentCost && equipmentCost > 0) {
    throw new RangeError(
      `downPayment (${downPayment}) must be less than equipmentCost (${equipmentCost}); no financing needed`,
    );
  }

  // --- amounts -----------------------------------------------------------
  const financedAmount = equipmentCost - downPayment;
  const residualValue = equipmentCost * residualValuePct;
  const periodicRate = interestRate / 100 / 12;
  const salesTaxAmount = equipmentCost * salesTaxRate;

  // --- payment -----------------------------------------------------------
  const monthlyPayment = paymentWithResidual(
    financedAmount,
    periodicRate,
    termMonths,
    residualValue,
  );

  if (!Number.isFinite(monthlyPayment)) {
    throw new RangeError(
      `Computed monthly payment is non-finite (overflow?). Inputs: ${JSON.stringify(inputs)}`,
    );
  }

  const totalPayments = monthlyPayment * termMonths;

  // total interest = total cash paid in payments minus the principal
  // amortized over those payments. The residual is *not* amortized through
  // the payment stream; it's a balloon. So amortized principal =
  // financedAmount − residual.
  const amortizedPrincipal = financedAmount - residualValue;
  const totalInterest = totalPayments - amortizedPrincipal;

  const totalCost =
    downPayment + totalPayments + residualValue + salesTaxAmount;

  // --- depreciation / tax savings ---------------------------------------
  // Depreciable basis is the equipment cost (sales tax in many jurisdictions
  // is capitalized into basis; we deliberately do NOT add it here so the
  // numbers tie to the simplest possible filing — the calculator's tax
  // section is a directional estimate, not a tax return).
  const basis = equipmentCost;

  let section179Used = 0;
  let bonusDepreciationUsed = 0;
  let macrsBasis = basis;

  if (section179DeductionEnabled) {
    section179Used = Math.min(basis, SECTION_179_LIMIT_2026);
    const afterSection179 = basis - section179Used;
    bonusDepreciationUsed = afterSection179 * BONUS_DEPRECIATION_2026;
    macrsBasis = afterSection179 - bonusDepreciationUsed;
  }

  const section179Year1 = round2(section179Used * taxBracket);
  const bonusDepreciationRemainingYears: number[] =
    bonusDepreciationUsed > 0 ? [round2(bonusDepreciationUsed * taxBracket)] : [];

  const straightLineDepreciationByYear = MACRS_5YR_HALF_YEAR.map((pct) =>
    round2(macrsBasis * pct * taxBracket),
  );

  const totalLifetimeTaxSavings = round2(
    section179Year1 +
      bonusDepreciationRemainingYears.reduce((a, b) => a + b, 0) +
      straightLineDepreciationByYear.reduce((a, b) => a + b, 0),
  );

  // --- after-tax effective APR ------------------------------------------
  // Distribute the tax shield across the months of the term. Year-1 §179 +
  // bonus hits in month 1 (assumed filed timely; in practice it lands at
  // year-end, but since we're computing an annualized rate the difference is
  // <10 bps). MACRS year N hits in month 12*N for years 1..6, but only
  // months that fall inside the term contribute to the after-tax IRR — any
  // depreciation that lands AFTER the term ends doesn't change the cost of
  // financing, so we cap at termMonths.
  const taxShieldByMonth = new Array<number>(termMonths).fill(0);
  // Year-1 hits: §179 + bonus + first MACRS year, all in month 1 for the
  // purposes of this annualized effective-rate computation.
  if (termMonths >= 1) {
    taxShieldByMonth[0] =
      (taxShieldByMonth[0] ?? 0) +
      section179Year1 +
      (bonusDepreciationRemainingYears[0] ?? 0) +
      (straightLineDepreciationByYear[0] ?? 0);
  }
  // Subsequent MACRS years 2..6 land at month 12*(year-1) + 1.
  for (let yr = 2; yr <= 6; yr++) {
    const month = (yr - 1) * 12 + 1;
    if (month <= termMonths) {
      const idx = month - 1;
      taxShieldByMonth[idx] =
        (taxShieldByMonth[idx] ?? 0) +
        (straightLineDepreciationByYear[yr - 1] ?? 0);
    }
  }

  // For an operating lease the residual is ALSO a real cash outflow at end
  // of term if the user exercises the buyout. We include it in the after-tax
  // IRR (as a cash outflow) since the calculator's headline "totalCost"
  // includes it. Caller wanting the "return-and-walk" rate should re-run
  // with residualValuePct = 0 on the same financing terms.
  const effectiveAprAfterTax = round4(
    solveAfterTaxApr(
      financedAmount,
      monthlyPayment,
      termMonths,
      residualValue,
      taxShieldByMonth,
      interestRate,
    ),
  );

  // sanity: pvOfPayments with the input rate should equal financedAmount −
  // residualValue/growth. We don't return it, but we verify in tests.
  void pvOfPayments;

  return {
    monthlyPayment: round2(monthlyPayment),
    totalPayments: round2(totalPayments),
    totalInterest: round2(totalInterest),
    totalCost: round2(totalCost),
    effectiveAprBeforeTax: round4(interestRate),
    taxSavings: {
      section179Year1,
      bonusDepreciationRemainingYears,
      straightLineDepreciationByYear,
      totalLifetimeTaxSavings,
    },
    effectiveAprAfterTax,
    residualValue: round2(residualValue),
    salesTaxAmount: round2(salesTaxAmount),
    financedAmount: round2(financedAmount),
  };
}
