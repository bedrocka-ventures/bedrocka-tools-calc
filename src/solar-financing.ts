/**
 * Solar Financing Comparator — Cash vs. Solar Loan vs. Lease/PPA on the
 * 25-year NET PRESENT VALUE of the homeowner's position (pure arithmetic).
 *
 * Three ways to put solar on a roof are not the same kind of dollar, and a
 * monthly-payment comparison hides the two facts that decide the outcome:
 *
 *   1. WHO OWNS THE SYSTEM — and therefore who captures the incentives. A cash
 *      buyer and a loan borrower OWN the system, so the rebates/credits the
 *      homeowner enters (`totalIncentives`) reduce THEIR upfront cost. Under a
 *      lease or PPA a THIRD PARTY owns the system, so those incentives flow to
 *      the installer, NOT the homeowner — the lease/PPA path captures none of
 *      them. (Note: the federal §25D residential clean-energy credit expired on
 *      Dec 31, 2025. Any incentive entered here is whatever the OWNER actually
 *      qualifies for — state/utility/local — not an assumed federal credit.)
 *
 *   2. THE COST OF MONEY OVER TIME — a loan carries interest, and a future
 *      dollar of utility-bill savings is worth less than a dollar today. Every
 *      path is reduced to one number by discounting each year's net cash flow
 *      back to present value at the homeowner's `discountRatePct`.
 *
 * The shared savings stream (same physical system, same roof) per year t in
 * 1..projectionYears:
 *
 *   production_t = annualProductionKwh × (1 − degradationPct/100)^(t−1)
 *   rate_t       = utilityRatePerKwh   × (1 + utilityEscalationPct/100)^(t−1)
 *   savings_t    = production_t × rate_t        (the avoided utility bill)
 *
 * Per option, over the horizon:
 *
 *   CASH
 *     upfront      = grossCost − totalIncentives        (owner keeps incentives)
 *     payment_t    = 0
 *     npv          = −upfront + Σ savings_t / (1 + disc)^t
 *
 *   SOLAR LOAN
 *     financed     = grossCost − totalIncentives − loanDownPayment
 *     monthly      = computeAmortization(financed, loanRatePct, loanTermYears, 12)
 *                    .scheduledPayment   (the SAME engine the loan calcs use)
 *     loanPayment_t= monthly × 12     for t ≤ loanTermYears, else 0
 *     upfront      = loanDownPayment
 *     npv          = −upfront + Σ (savings_t − loanPayment_t) / (1 + disc)^t
 *
 *   LEASE / PPA   (third party owns the system)
 *     upfront      = 0
 *     leasePayment_t = leaseMonthlyPayment × 12 × (1 + leaseEscalationPct/100)^(t−1)
 *     NO incentive capture — the installer owns the system and keeps them.
 *     npv          = Σ (savings_t − leasePayment_t) / (1 + disc)^t
 *
 * The best option is the one with the highest NPV (ties resolve to the first in
 * Cash → Loan → Lease/PPA order). The module STATES the arithmetic; it does not
 * tell anyone which way to finance — that depends on whether the homeowner has
 * the cash, can qualify for a loan, values owning the asset, or simply wants the
 * lowest-friction path. Not financial advice.
 *
 * Sources (used as dated context, not as a per-home quote):
 *   - NREL PVWatts Calculator — modeled annual production by location/system:
 *       https://pvwatts.nrel.gov
 *   - U.S. EIA Form EIA-861 — annual electric power industry report (state
 *     average residential retail rates behind utilityRatePerKwh):
 *       https://www.eia.gov/electricity/data/eia861/
 *   - EnergySage Solar Marketplace Report 2024 — installed cost, loan terms,
 *     lease/PPA escalation norms:
 *       https://www.energysage.com/solar-panels/solar-panel-cost/
 *   - IRC §25D — residential clean energy credit (EXPIRED Dec 31, 2025; no
 *     federal credit is assumed by this calculator):
 *       https://www.law.cornell.edu/uscode/text/26/25D
 *
 * Disclaimer: this calculator is educational and produces deterministic math.
 * It does not appraise a specific home, guarantee production or savings, quote a
 * lender or installer, or recommend a financing structure. The lease/PPA path
 * captures NO incentives and the homeowner does NOT own the system. The §25D
 * residential credit expired Dec 31, 2025; enter only incentives you actually
 * qualify for. Not financial advice — consult a CPA or financial advisor.
 */

import { computeAmortization } from "./amortization";
import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface SolarFinancingInputs {
  /** Gross installed system cost before any incentives. Must be > 0. */
  grossCost: number;
  /**
   * Total incentives (state/utility/local rebates + credits) the OWNER
   * qualifies for. Must be >= 0. Captured by cash & loan (owner keeps them);
   * NOT captured by lease/PPA (a third party owns the system). The federal
   * §25D residential credit expired Dec 31, 2025 — do not include it.
   */
  totalIncentives: number;
  /** Year-1 annual production in kWh (e.g. NREL PVWatts estimate). Must be > 0. */
  annualProductionKwh: number;
  /** Current utility rate per kWh (e.g. 0.16 = $0.16/kWh). Must be > 0. */
  utilityRatePerKwh: number;
  /**
   * Annual utility-rate escalation, percent. Optional; defaults to 2.8 — a
   * typical long-run residential retail-rate trend, user-overridable.
   */
  utilityEscalationPct?: number;
  /**
   * Annual panel-output degradation, percent. Optional; defaults to 0.5 — a
   * typical modern-module figure, user-overridable.
   */
  degradationPct?: number;
  /**
   * Discount rate for NPV, percent. Optional; defaults to 7. The homeowner's
   * opportunity cost of capital — a future dollar is worth less than one today.
   */
  discountRatePct?: number;
  /** Projection horizon in years. Optional; defaults to 25. Integer in [1, 40]. */
  projectionYears?: number;

  // --- solar loan path ---------------------------------------------------
  /** Loan APR as a percent (e.g. 6.5 = 6.5%). In [0, 20]. */
  loanRatePct: number;
  /** Loan term in years (e.g. 15). Integer in [1, 30]. */
  loanTermYears: number;
  /** Cash down on the loan. Optional; defaults to 0. Must be >= 0. */
  loanDownPayment?: number;

  // --- lease / PPA path --------------------------------------------------
  /** Year-1 monthly lease/PPA payment. Must be >= 0. */
  leaseMonthlyPayment: number;
  /**
   * Annual lease/PPA escalation, percent. Optional; defaults to 2.9 — a
   * typical contract escalator, user-overridable.
   */
  leaseEscalationPct?: number;
}

export interface FinancingOptionResult {
  /** "Cash Purchase" | "Solar Loan" | "Lease / PPA". */
  option: string;
  /** Cash needed at signing: cash = net cost; loan = down payment; lease = 0. */
  upfrontCost: number;
  /** Year-1 net cash flow = year-1 savings − (loan or lease) year-1 payment. */
  year1NetCashFlow: number;
  /** Undiscounted production×rate savings summed over the horizon. */
  totalSavings25yr: number;
  /** Upfront + every payment made over the horizon (loan/lease payments). */
  totalOutlay25yr: number;
  /** −upfront + Σ (savings − payment) / (1 + disc)^t. Incentives cut cash/loan upfront. */
  npv: number;
}

export interface SolarFinancingResult {
  /** Per-option results in Cash → Loan → Lease/PPA order. */
  options: FinancingOptionResult[];
  /** The option with the highest NPV (ties resolve to the first). */
  bestNpvOption: string;
  /** Year-1 avoided utility bill = annualProductionKwh × utilityRatePerKwh. */
  annualSavingsYear1: number;
}

/** Typical default annual utility-rate escalation (percent). */
const DEFAULT_UTILITY_ESCALATION_PCT = 2.8;
/** Typical default annual panel degradation (percent). */
const DEFAULT_DEGRADATION_PCT = 0.5;
/** Default NPV discount rate (percent). */
const DEFAULT_DISCOUNT_RATE_PCT = 7;
/** Default projection horizon (years). */
const DEFAULT_PROJECTION_YEARS = 25;
/** Typical default lease/PPA annual escalator (percent). */
const DEFAULT_LEASE_ESCALATION_PCT = 2.9;

const MIN_YEARS = 1;
const MAX_YEARS = 40;
const MIN_LOAN_TERM_YEARS = 1;
const MAX_LOAN_TERM_YEARS = 30;
const MAX_LOAN_RATE_PCT = 20;

const OPTION_CASH = "Cash Purchase";
const OPTION_LOAN = "Solar Loan";
const OPTION_LEASE = "Lease / PPA";

export function computeSolarFinancing(inputs: SolarFinancingInputs): SolarFinancingResult {
  const {
    grossCost,
    totalIncentives,
    annualProductionKwh,
    utilityRatePerKwh,
    utilityEscalationPct = DEFAULT_UTILITY_ESCALATION_PCT,
    degradationPct = DEFAULT_DEGRADATION_PCT,
    discountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
    projectionYears = DEFAULT_PROJECTION_YEARS,
    loanRatePct,
    loanTermYears,
    loanDownPayment = 0,
    leaseMonthlyPayment,
    leaseEscalationPct = DEFAULT_LEASE_ESCALATION_PCT,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertPositive(grossCost, "grossCost");
  assertNonNegative(totalIncentives, "totalIncentives");
  assertPositive(annualProductionKwh, "annualProductionKwh");
  assertPositive(utilityRatePerKwh, "utilityRatePerKwh");

  assertFinite(utilityEscalationPct, "utilityEscalationPct");
  assertFinite(degradationPct, "degradationPct");
  if (degradationPct < 0 || degradationPct > 100) {
    throw new RangeError(`degradationPct must be between 0 and 100; got ${degradationPct}`);
  }
  assertFinite(discountRatePct, "discountRatePct");
  if (discountRatePct <= -100) {
    throw new RangeError(`discountRatePct must be > −100; got ${discountRatePct}`);
  }

  assertFinite(projectionYears, "projectionYears");
  if (!Number.isInteger(projectionYears) || projectionYears < MIN_YEARS || projectionYears > MAX_YEARS) {
    throw new RangeError(
      `projectionYears must be an integer between ${MIN_YEARS} and ${MAX_YEARS}; got ${projectionYears}`,
    );
  }

  assertFinite(loanRatePct, "loanRatePct");
  if (loanRatePct < 0 || loanRatePct > MAX_LOAN_RATE_PCT) {
    throw new RangeError(`loanRatePct must be between 0 and ${MAX_LOAN_RATE_PCT}; got ${loanRatePct}`);
  }
  assertFinite(loanTermYears, "loanTermYears");
  if (
    !Number.isInteger(loanTermYears) ||
    loanTermYears < MIN_LOAN_TERM_YEARS ||
    loanTermYears > MAX_LOAN_TERM_YEARS
  ) {
    throw new RangeError(
      `loanTermYears must be an integer between ${MIN_LOAN_TERM_YEARS} and ${MAX_LOAN_TERM_YEARS}; got ${loanTermYears}`,
    );
  }
  assertNonNegative(loanDownPayment, "loanDownPayment");
  assertNonNegative(leaseMonthlyPayment, "leaseMonthlyPayment");
  assertFinite(leaseEscalationPct, "leaseEscalationPct");

  // --- shared savings stream + discount factors --------------------------
  const degRetention = 1 - degradationPct / 100;
  const escGrowth = 1 + utilityEscalationPct / 100;
  const discFactor = 1 + discountRatePct / 100;
  const leaseGrowth = 1 + leaseEscalationPct / 100;

  // savings_t and discounted savings_t, plus the year-by-year payment streams.
  const savings: number[] = new Array(projectionYears);
  const loanPayments: number[] = new Array(projectionYears);
  const leasePayments: number[] = new Array(projectionYears);

  // --- cash & loan upfront (owners capture incentives) -------------------
  const cashUpfront = grossCost - totalIncentives;
  const loanFinanced = grossCost - totalIncentives - loanDownPayment;

  // Loan monthly payment via the shared amortization engine (12 payments/yr).
  // When there is nothing to finance (down/incentives cover the cost), the
  // loan carries no payments at all — degenerate but valid.
  let loanMonthlyPayment = 0;
  if (loanFinanced > 0) {
    const amort = computeAmortization({
      principal: loanFinanced,
      annualRatePct: loanRatePct,
      termYears: loanTermYears,
      paymentsPerYear: 12,
    });
    loanMonthlyPayment = amort.scheduledPayment;
  }
  const loanAnnualPayment = loanMonthlyPayment * 12;

  // Discounted accumulators for each option's NPV.
  let cashDiscountedSavings = 0;
  let loanDiscountedNet = 0;
  let leaseDiscountedNet = 0;

  let totalSavingsUndiscounted = 0;
  let totalLoanPaymentsUndiscounted = 0;
  let totalLeasePaymentsUndiscounted = 0;

  for (let t = 1; t <= projectionYears; t++) {
    const i = t - 1;
    const production = annualProductionKwh * Math.pow(degRetention, i);
    const rate = utilityRatePerKwh * Math.pow(escGrowth, i);
    const savings_t = production * rate;
    savings[i] = savings_t;
    totalSavingsUndiscounted += savings_t;

    // Loan payments run for the loan term only, then stop.
    const loanPayment_t = t <= loanTermYears ? loanAnnualPayment : 0;
    loanPayments[i] = loanPayment_t;
    totalLoanPaymentsUndiscounted += loanPayment_t;

    // Lease/PPA payment escalates every year for the whole horizon.
    const leasePayment_t = leaseMonthlyPayment * 12 * Math.pow(leaseGrowth, i);
    leasePayments[i] = leasePayment_t;
    totalLeasePaymentsUndiscounted += leasePayment_t;

    const disc = Math.pow(discFactor, t);
    cashDiscountedSavings += savings_t / disc;
    loanDiscountedNet += (savings_t - loanPayment_t) / disc;
    leaseDiscountedNet += (savings_t - leasePayment_t) / disc;
  }

  // --- per-option assembly -----------------------------------------------
  const year1Savings = savings[0] ?? 0;

  const cashNpv = -cashUpfront + cashDiscountedSavings;
  const cashResult: FinancingOptionResult = {
    option: OPTION_CASH,
    upfrontCost: round2(cashUpfront),
    year1NetCashFlow: round2(year1Savings),
    totalSavings25yr: round2(totalSavingsUndiscounted),
    totalOutlay25yr: round2(cashUpfront),
    npv: round2(cashNpv),
  };

  const loanNpv = -loanDownPayment + loanDiscountedNet;
  const loanResult: FinancingOptionResult = {
    option: OPTION_LOAN,
    upfrontCost: round2(loanDownPayment),
    year1NetCashFlow: round2(year1Savings - (loanPayments[0] ?? 0)),
    totalSavings25yr: round2(totalSavingsUndiscounted),
    totalOutlay25yr: round2(loanDownPayment + totalLoanPaymentsUndiscounted),
    npv: round2(loanNpv),
  };

  // Lease/PPA captures NO incentives and has no upfront cost.
  const leaseNpv = leaseDiscountedNet;
  const leaseResult: FinancingOptionResult = {
    option: OPTION_LEASE,
    upfrontCost: 0,
    year1NetCashFlow: round2(year1Savings - (leasePayments[0] ?? 0)),
    totalSavings25yr: round2(totalSavingsUndiscounted),
    totalOutlay25yr: round2(totalLeasePaymentsUndiscounted),
    npv: round2(leaseNpv),
  };

  const options = [cashResult, loanResult, leaseResult];
  const bestNpvOption = pickBestNpv(options);

  return {
    options,
    bestNpvOption,
    annualSavingsYear1: round2(annualProductionKwh * utilityRatePerKwh),
  };
}

// ---------- helpers -----------------------------------------------------

/** Highest NPV wins; ties resolve to the first option in array order. */
function pickBestNpv(options: FinancingOptionResult[]): string {
  let best = options[0]!;
  for (let i = 1; i < options.length; i++) {
    const o = options[i]!;
    // Strictly greater so ties keep the earlier (Cash → Loan → Lease) option.
    if (o.npv > best.npv) best = o;
  }
  return best.option;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}
