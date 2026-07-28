/**
 * Solar payback & 25-year NPV projector — residential cash-purchase cash-flow model.
 *
 * Builds a year-by-year cash-flow schedule for a residential solar installation
 * and reduces it to the four numbers that actually drive the decision: simple
 * payback period, 25-year net present value (NPV), internal rate of return
 * (IRR), and total undiscounted lifetime savings. This is a PURE-MATH estimator
 * — every dollar, rate, and production figure is a USER INPUT. It does not call
 * PVWatts, does not look up your utility tariff, and does not quote incentives.
 * The defaults are dated, cited assumptions you can (and should) override.
 *
 * The math, per projected year t (1-based):
 *
 *   1. Production degrades. Panels lose output as they age (light-induced
 *      degradation plus slow UV / thermal wear):
 *        production(t) = annualProductionKwh × (1 − degradationPct/100)^(t−1)
 *
 *   2. The avoided utility rate escalates. Each kWh you generate avoids a kWh
 *      you would otherwise have bought, and that avoided rate climbs over time:
 *        rate(t) = utilityRatePerKwh × (1 + utilityEscalationPct/100)^(t−1)
 *
 *   3. Gross savings is production valued at the avoided rate:
 *        grossSavings(t) = production(t) × rate(t)
 *
 *   4. Operating costs net out. Optional flat O&M scales with system size;
 *      an optional one-time inverter replacement hits a single year:
 *        omCost(t)       = includeOM ? omPerKwYear × systemSizeKw : 0
 *        inverterCost(t) = (includeInverterReplacement && t === inverterReplacementYear)
 *                            ? inverterReplacementCost : 0
 *        netCashFlow(t)  = grossSavings(t) − omCost(t) − inverterCost(t)
 *
 *   5. Cumulative cash flow runs as a running total of netCashFlow. The simple
 *      payback period is the first year the cumulative undiscounted cash flow
 *      reaches the net system cost, interpolated to a fraction of a year.
 *
 *   6. Discounting brings each year's cash flow back to today's dollars:
 *        discountedCashFlow(t) = netCashFlow(t) / (1 + discountRatePct/100)^t
 *      NPV = −netCost + Σ discountedCashFlow(t)
 *
 *   7. IRR is the discount rate that makes NPV exactly zero. Solved by bisection
 *      over r ∈ [−0.9, 1.0] on f(r) = −netCost + Σ netCashFlow(t)/(1+r)^t. If the
 *      endpoints don't bracket a root (no sign change), IRR is null.
 *
 * Net cost is the only place incentives enter:
 *   netCost = grossCost − totalIncentives
 *
 * On incentives and the expired federal credit: the federal §25D residential
 * clean-energy credit (the 30% homeowner credit) EXPIRED on Dec 31, 2025 under
 * the One Big Beautiful Bill Act (OBBBA). This calculator does NOT bake in any
 * 30% federal credit. `totalIncentives` is a single user-entered figure meant
 * to capture STATE and utility-level incentives and rebates only. Verify the
 * current law and your own eligibility before relying on any incentive figure.
 *
 * On the defaults (all user-overridable — they are cited assumptions, not facts
 * about your install):
 *   - utilityEscalationPct = 2.8 — EIA Form EIA-861 historical national-average
 *     residential price growth (~$0.1224/kWh in 2015 → ~$0.1561/kWh in 2024,
 *     ≈ 2.8% CAGR). The npvScenarios field re-runs NPV at 1% / 2.8% / 5%.
 *   - degradationPct = 0.5 — LBNL Tracking the Sun median residential panel
 *     degradation rate (≈ 88% of original output retained by year 25).
 *   - omPerKwYear = 17 — NREL median residential O&M estimate ($/kW/yr).
 *   - discountRatePct = 7 — NREL guidance for a residential real discount rate
 *     (opportunity cost of capital).
 *   - inverterReplacementCost = 2000, inverterReplacementYear = 12 — typical
 *     string-inverter mid-project replacement; microinverters often carry
 *     25-year warranties and may not incur this.
 *   - projectionYears = 25 — standard residential panel power-warranty horizon.
 *
 * Sources (used as dated context, not as a per-install quote):
 *   - NREL PVWatts Calculator — production estimator (the user supplies the kWh):
 *       https://pvwatts.nrel.gov
 *   - Lawrence Berkeley National Laboratory — Tracking the Sun (degradation,
 *     installed-cost, and payback benchmarks):
 *       https://emp.lbl.gov/tracking-the-sun
 *   - U.S. EIA Form EIA-861 — Annual Electric Power Industry Report (utility
 *     rate escalation):
 *       https://www.eia.gov/electricity/data/eia861/
 *   - DSIRE — Database of State Incentives for Renewables & Efficiency
 *     (state-level incentives for the totalIncentives input):
 *       https://www.dsireusa.org
 *
 * Disclaimer: this calculator is educational and is NOT financial advice. It
 * does not appraise a specific installation, account for net-metering tariff
 * structures (NEM 3.0 export rates, time-of-use arbitrage), tax treatment, or
 * financing. Consult a licensed solar professional and a financial advisor, and
 * verify current incentive law, before making any installation decision.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface SolarPaybackInputs {
  /** Nameplate system size in kW DC. Must be > 0. */
  systemSizeKw: number;
  /** Gross installed cost in dollars (before any incentives). Must be > 0. */
  grossCost: number;
  /**
   * Total state / utility incentives and rebates applied, in dollars (>= 0).
   * Net cost = grossCost − totalIncentives. The expired federal §25D 30% credit
   * is intentionally NOT applied here — see the file doc-comment.
   */
  totalIncentives: number;
  /** Year-1 production in kWh (e.g. from an NREL PVWatts estimate). Must be > 0. */
  annualProductionKwh: number;
  /** Current avoided utility rate in $/kWh. Must be > 0. */
  utilityRatePerKwh: number;
  /**
   * Annual utility rate escalation, in percent. Optional; default 2.8 (EIA
   * historical national average). Range [-5, 15].
   */
  utilityEscalationPct?: number;
  /**
   * Annual panel production degradation, in percent. Optional; default 0.5
   * (LBNL Tracking the Sun median). Range [0, 2].
   */
  degradationPct?: number;
  /**
   * Discount rate used for NPV, in percent. Optional; default 7 (NREL
   * residential real-discount guidance). Range [0, 20].
   */
  discountRatePct?: number;
  /** Include flat annual O&M cost? Optional; default true. */
  includeOM?: boolean;
  /**
   * O&M cost per kW of system size per year, in dollars. Optional; default 17
   * (NREL median). Must be >= 0.
   */
  omPerKwYear?: number;
  /** Include a one-time inverter replacement cost? Optional; default false. */
  includeInverterReplacement?: boolean;
  /** One-time inverter replacement cost in dollars. Optional; default 2000. Must be >= 0. */
  inverterReplacementCost?: number;
  /**
   * Year the inverter replacement is incurred. Optional; default 12. Integer in
   * [1, projectionYears].
   */
  inverterReplacementYear?: number;
  /** Number of years to project. Optional; default 25. Integer in [1, 40]. */
  projectionYears?: number;
}

export interface SolarYearRow {
  /** 1-based year index. */
  year: number;
  /** Degraded production for this year, in kWh. */
  productionKwh: number;
  /** Escalated avoided utility rate for this year, in $/kWh. */
  utilityRate: number;
  /** Production valued at the avoided rate (production × rate). */
  grossSavings: number;
  /** Flat annual O&M cost charged this year (0 if O&M is off). */
  omCost: number;
  /** One-time inverter replacement cost charged this year (0 except its year). */
  inverterCost: number;
  /** grossSavings − omCost − inverterCost. */
  netCashFlow: number;
  /** Running total of netCashFlow through this year. */
  cumulativeCashFlow: number;
  /** netCashFlow discounted to today: netCashFlow / (1 + discount)^year. */
  discountedCashFlow: number;
}

export interface SolarPaybackResult {
  /** grossCost − totalIncentives. */
  netCost: number;
  /** Per-year cash-flow schedule, length === projectionYears. */
  schedule: SolarYearRow[];
  /**
   * Simple payback in years — the first year cumulative cash flow reaches
   * netCost, interpolated to a fraction. Null if it never pays back.
   */
  simplePaybackYears: number | null;
  /** Net present value at the base escalation: −netCost + Σ discountedCashFlow. */
  npv: number;
  /** NPV recomputed at 1% / 2.8% / 5% utility escalation (all else held). */
  npvScenarios: { low: number; mid: number; high: number };
  /** Internal rate of return in percent (NPV = 0). Null if no sign change. */
  irrPct: number | null;
  /** Sum of undiscounted netCashFlow over the projection. */
  totalLifetimeSavings: number;
}

/** EIA historical national-average residential rate escalation (percent/yr). */
export const DEFAULT_UTILITY_ESCALATION_PCT = 2.8;
/** LBNL Tracking the Sun median residential panel degradation (percent/yr). */
export const DEFAULT_DEGRADATION_PCT = 0.5;
/** NREL residential real-discount guidance for NPV (percent). */
export const DEFAULT_DISCOUNT_RATE_PCT = 7;
/** NREL median residential O&M estimate ($/kW/yr). */
export const DEFAULT_OM_PER_KW_YEAR = 17;

const DEFAULT_INVERTER_REPLACEMENT_COST = 2000;
const DEFAULT_INVERTER_REPLACEMENT_YEAR = 12;
const DEFAULT_PROJECTION_YEARS = 25;

const MIN_PROJECTION_YEARS = 1;
const MAX_PROJECTION_YEARS = 40;
const MIN_ESCALATION_PCT = -5;
const MAX_ESCALATION_PCT = 15;
const MIN_DEGRADATION_PCT = 0;
const MAX_DEGRADATION_PCT = 2;
const MIN_DISCOUNT_PCT = 0;
const MAX_DISCOUNT_PCT = 20;

/** The three escalation scenarios re-run for npvScenarios (percent). */
const SCENARIO_ESCALATIONS = { low: 1, mid: 2.8, high: 5 } as const;

export function computeSolarPaybackNPV(inputs: SolarPaybackInputs): SolarPaybackResult {
  const {
    systemSizeKw,
    grossCost,
    totalIncentives,
    annualProductionKwh,
    utilityRatePerKwh,
    utilityEscalationPct = DEFAULT_UTILITY_ESCALATION_PCT,
    degradationPct = DEFAULT_DEGRADATION_PCT,
    discountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
    includeOM = true,
    omPerKwYear = DEFAULT_OM_PER_KW_YEAR,
    includeInverterReplacement = false,
    inverterReplacementCost = DEFAULT_INVERTER_REPLACEMENT_COST,
    inverterReplacementYear = DEFAULT_INVERTER_REPLACEMENT_YEAR,
    projectionYears = DEFAULT_PROJECTION_YEARS,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(systemSizeKw, "systemSizeKw");
  assertPositive(grossCost, "grossCost");
  assertNonNegative(totalIncentives, "totalIncentives");
  assertPositive(annualProductionKwh, "annualProductionKwh");
  assertPositive(utilityRatePerKwh, "utilityRatePerKwh");

  assertFinite(utilityEscalationPct, "utilityEscalationPct");
  if (utilityEscalationPct < MIN_ESCALATION_PCT || utilityEscalationPct > MAX_ESCALATION_PCT) {
    throw new RangeError(
      `utilityEscalationPct must be between ${MIN_ESCALATION_PCT} and ${MAX_ESCALATION_PCT}; got ${utilityEscalationPct}`,
    );
  }

  assertFinite(degradationPct, "degradationPct");
  if (degradationPct < MIN_DEGRADATION_PCT || degradationPct > MAX_DEGRADATION_PCT) {
    throw new RangeError(
      `degradationPct must be between ${MIN_DEGRADATION_PCT} and ${MAX_DEGRADATION_PCT}; got ${degradationPct}`,
    );
  }

  assertFinite(discountRatePct, "discountRatePct");
  if (discountRatePct < MIN_DISCOUNT_PCT || discountRatePct > MAX_DISCOUNT_PCT) {
    throw new RangeError(
      `discountRatePct must be between ${MIN_DISCOUNT_PCT} and ${MAX_DISCOUNT_PCT}; got ${discountRatePct}`,
    );
  }

  assertNonNegative(omPerKwYear, "omPerKwYear");
  assertNonNegative(inverterReplacementCost, "inverterReplacementCost");

  assertFinite(projectionYears, "projectionYears");
  if (
    !Number.isInteger(projectionYears) ||
    projectionYears < MIN_PROJECTION_YEARS ||
    projectionYears > MAX_PROJECTION_YEARS
  ) {
    throw new RangeError(
      `projectionYears must be an integer between ${MIN_PROJECTION_YEARS} and ${MAX_PROJECTION_YEARS}; got ${projectionYears}`,
    );
  }

  // The replacement year only constrains the model when a replacement is
  // actually included; an out-of-range default is harmless when the toggle is
  // off, so we only validate it in the path that uses it.
  if (includeInverterReplacement) {
    assertFinite(inverterReplacementYear, "inverterReplacementYear");
    if (
      !Number.isInteger(inverterReplacementYear) ||
      inverterReplacementYear < 1 ||
      inverterReplacementYear > projectionYears
    ) {
      throw new RangeError(
        `inverterReplacementYear must be an integer between 1 and projectionYears (${projectionYears}); got ${inverterReplacementYear}`,
      );
    }
  }

  // --- Net cost ----------------------------------------------------------
  const netCost = grossCost - totalIncentives;

  // --- Schedule (degradation + escalation cash flows) --------------------
  const degradationRetention = 1 - degradationPct / 100;
  const escalationGrowth = 1 + utilityEscalationPct / 100;
  const discountGrowth = 1 + discountRatePct / 100;
  const annualOm = includeOM ? omPerKwYear * systemSizeKw : 0;

  // Raw (unrounded) net cash flows, kept for exact payback / NPV / IRR math.
  const rawNetCashFlows: number[] = [];
  const schedule: SolarYearRow[] = [];
  let cumulative = 0;
  let totalLifetimeSavings = 0;

  for (let year = 1; year <= projectionYears; year++) {
    const productionKwh = annualProductionKwh * degradationRetention ** (year - 1);
    const utilityRate = utilityRatePerKwh * escalationGrowth ** (year - 1);
    const grossSavings = productionKwh * utilityRate;
    const omCost = annualOm;
    const inverterCost =
      includeInverterReplacement && year === inverterReplacementYear ? inverterReplacementCost : 0;
    const netCashFlow = grossSavings - omCost - inverterCost;
    cumulative += netCashFlow;
    const discountedCashFlow = netCashFlow / discountGrowth ** year;

    rawNetCashFlows.push(netCashFlow);
    totalLifetimeSavings += netCashFlow;

    schedule.push({
      year,
      productionKwh: round2(productionKwh),
      utilityRate: round4(utilityRate),
      grossSavings: round2(grossSavings),
      omCost: round2(omCost),
      inverterCost: round2(inverterCost),
      netCashFlow: round2(netCashFlow),
      cumulativeCashFlow: round2(cumulative),
      discountedCashFlow: round2(discountedCashFlow),
    });
  }

  // --- Simple payback (interpolated) -------------------------------------
  const simplePaybackYears = computeSimplePayback(rawNetCashFlows, netCost);

  // --- NPV (base escalation) ---------------------------------------------
  const npv = -netCost + sumDiscounted(rawNetCashFlows, discountRatePct);

  // --- NPV scenarios (re-run cash flows at fixed escalations) ------------
  const npvScenarios = {
    low: round2(computeScenarioNpv(inputs, SCENARIO_ESCALATIONS.low)),
    mid: round2(computeScenarioNpv(inputs, SCENARIO_ESCALATIONS.mid)),
    high: round2(computeScenarioNpv(inputs, SCENARIO_ESCALATIONS.high)),
  };

  // --- IRR (bisection) ---------------------------------------------------
  const irrPct = computeIrr(rawNetCashFlows, netCost);

  return {
    netCost: round2(netCost),
    schedule,
    simplePaybackYears: simplePaybackYears === null ? null : round2(simplePaybackYears),
    npv: round2(npv),
    npvScenarios,
    irrPct: irrPct === null ? null : round2(irrPct),
    totalLifetimeSavings: round2(totalLifetimeSavings),
  };
}

// ---------- internals ---------------------------------------------------

/**
 * First year cumulative undiscounted cash flow reaches `netCost`, interpolated
 * to a fraction within the crossing year. Returns null if it never reaches it.
 *
 *   payback = (yearBeforeCrossing) + (netCost − cumBefore) / cashFlowInCrossingYear
 *
 * Where `cumBefore` is the cumulative total at the end of the prior year. If the
 * very first year already covers netCost, the prior cumulative is 0 and the
 * fraction is taken against year-1's cash flow.
 */
function computeSimplePayback(netCashFlows: number[], netCost: number): number | null {
  // Already paid back at t=0 (e.g. incentives exceed gross cost): instant.
  if (netCost <= 0) return 0;

  let cumBefore = 0;
  for (let i = 0; i < netCashFlows.length; i++) {
    const cf = netCashFlows[i]!;
    const cumAfter = cumBefore + cf;
    if (cumAfter >= netCost) {
      // Guard against a zero/negative cash-flow crossing year (can't interpolate).
      if (cf <= 0) return i + 1;
      const fraction = (netCost - cumBefore) / cf;
      return i + fraction; // i is the count of full years before the crossing year
    }
    cumBefore = cumAfter;
  }
  return null;
}

/** Σ netCashFlow(t) / (1 + ratePct/100)^t, t = 1..n. */
function sumDiscounted(netCashFlows: number[], ratePct: number): number {
  const growth = 1 + ratePct / 100;
  let acc = 0;
  for (let i = 0; i < netCashFlows.length; i++) {
    acc += netCashFlows[i]! / growth ** (i + 1);
  }
  return acc;
}

/**
 * Recompute NPV holding everything constant except utility escalation. Mirrors
 * the main cash-flow loop so the scenarios are internally consistent with the
 * schedule's degradation, O&M, inverter, discount, and net-cost treatment.
 */
function computeScenarioNpv(inputs: SolarPaybackInputs, escalationPct: number): number {
  const {
    systemSizeKw,
    grossCost,
    totalIncentives,
    annualProductionKwh,
    utilityRatePerKwh,
    degradationPct = DEFAULT_DEGRADATION_PCT,
    discountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
    includeOM = true,
    omPerKwYear = DEFAULT_OM_PER_KW_YEAR,
    includeInverterReplacement = false,
    inverterReplacementCost = DEFAULT_INVERTER_REPLACEMENT_COST,
    inverterReplacementYear = DEFAULT_INVERTER_REPLACEMENT_YEAR,
    projectionYears = DEFAULT_PROJECTION_YEARS,
  } = inputs;

  const netCost = grossCost - totalIncentives;
  const degradationRetention = 1 - degradationPct / 100;
  const escalationGrowth = 1 + escalationPct / 100;
  const annualOm = includeOM ? omPerKwYear * systemSizeKw : 0;

  const cashFlows: number[] = [];
  for (let year = 1; year <= projectionYears; year++) {
    const productionKwh = annualProductionKwh * degradationRetention ** (year - 1);
    const utilityRate = utilityRatePerKwh * escalationGrowth ** (year - 1);
    const grossSavings = productionKwh * utilityRate;
    const inverterCost =
      includeInverterReplacement && year === inverterReplacementYear ? inverterReplacementCost : 0;
    cashFlows.push(grossSavings - annualOm - inverterCost);
  }

  return -netCost + sumDiscounted(cashFlows, discountRatePct);
}

/**
 * IRR via bisection on f(r) = −netCost + Σ netCashFlow(t)/(1+r)^t over
 * r ∈ [−0.9, 1.0]. Returns the rate (in percent) where f(r) = 0, or null if the
 * endpoints don't bracket a sign change (no real IRR in range — e.g. the project
 * never recovers its cost, or net cost is non-positive so there's no root).
 */
function computeIrr(netCashFlows: number[], netCost: number): number | null {
  const f = (r: number): number => -netCost + sumDiscounted(netCashFlows, r * 100);

  let lo = -0.9;
  let hi = 1.0;
  let fLo = f(lo);
  let fHi = f(hi);

  // No sign change across the bracket → no IRR we can isolate by bisection.
  if (fLo === 0) return lo * 100;
  if (fHi === 0) return hi * 100;
  if (fLo * fHi > 0) return null;

  // 100 iterations of bisection drives the interval well below 1e-9 in rate.
  for (let iter = 0; iter < 100; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = f(mid);
    if (fMid === 0 || (hi - lo) / 2 < 1e-9) {
      return mid * 100;
    }
    if (fLo * fMid < 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return ((lo + hi) / 2) * 100;
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Round to 4 dp — utility rates live in fractions of a cent per kWh. */
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
