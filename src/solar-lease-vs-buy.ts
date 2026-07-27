/**
 * Solar Lease vs. Buy ROI COMPARATOR (pure arithmetic).
 *
 * Settles the head-to-head economics of OWNING a residential solar system
 * (cash or financed — modeled here as a single upfront net cost) against a
 * third-party LEASE / PPA over the same projection horizon, on a single
 * apples-to-apples net-present-value (NPV) basis plus a buy-side breakeven
 * year. Both paths avoid the same growing utility bill; what differs is who
 * pays the upfront cost, who captures the incentives, and what the lease
 * payment does to the buyer's would-be savings.
 *
 * The math, per year t (1-based) over `projectionYears`:
 *
 *   ENERGY SAVINGS (identical generation either way — the panels produce the
 *   same electricity whether you own or lease them):
 *     savingsₜ = annualProductionKwh × (1 − degradationPct/100)^(t−1)
 *                × utilityRatePerKwh × (1 + utilityEscalationPct/100)^(t−1)
 *   Output falls a little each year (panel degradation) while the retail rate
 *   you avoid paying climbs each year (utility escalation). The product is the
 *   dollar value of the grid electricity you DIDN'T have to buy that year.
 *
 *   BUY (own the system)
 *     buyUpfront        = grossCost − totalIncentives
 *                         (the OWNER captures incentives; the §25D residential
 *                          credit expired Dec 31 2025, so any incentive here is
 *                          a user-entered state/utility/SREC amount, not the
 *                          old federal credit).
 *     buyNetCashFlowₜ   = savingsₜ  (the upfront is paid once, at year 0).
 *     buyNpv            = −buyUpfront + Σ savingsₜ / (1 + disc)^t
 *     buyCumulativeₜ    = −buyUpfront + Σ_{i≤t} savingsᵢ  (undiscounted net
 *                          position; crosses 0 at the breakeven year).
 *
 *   LEASE / PPA (third party owns the system)
 *     leasePaymentₜ     = leaseMonthlyPayment × 12
 *                         × (1 + leaseEscalationPct/100)^(t−1)
 *                         (escalator clause compounds the payment each year).
 *     leaseNetCashFlowₜ = savingsₜ − leasePaymentₜ  (no upfront, no incentives —
 *                          the lessee forfeits both the incentive capture AND
 *                          the ownership / home-value uplift the buyer keeps).
 *     leaseNpv          = Σ (savingsₜ − leasePaymentₜ) / (1 + disc)^t
 *     leaseCumulativeₜ  = Σ_{i≤t} (savingsᵢ − leasePaymentᵢ)
 *
 *   betterOption        = whichever path has the higher NPV.
 *   npvDifference       = buyNpv − leaseNpv  (positive → buying wins).
 *   buyBreakevenYear    = the (interpolated) year the buy cumulative net
 *                          position first turns positive; null if it never does
 *                          within the horizon.
 *
 * On the defaults: utilityEscalationPct = 2.8 (EIA historical residential rate
 * trend), degradationPct = 0.5 (NREL Tracking the Sun median), discountRatePct
 * = 7, leaseEscalationPct = 2.9 (a common lease/PPA escalator clause). These
 * are TYPICAL ASSUMPTIONS exposed as user-overridable inputs — defaults, not
 * asserted facts. Every dollar amount and rate is a USER INPUT.
 *
 * Sources (used as dated context, not as a quote for a specific install):
 *   - NREL PVWatts Calculator — production modeling:
 *       https://pvwatts.nrel.gov
 *   - EIA Form EIA-861 — residential electricity rate trend (≈2.8%/yr):
 *       https://www.eia.gov/electricity/data/eia861/
 *   - NREL Tracking the Sun (Lawrence Berkeley National Laboratory) —
 *     median 0.5%/yr system degradation:
 *       https://emp.lbl.gov/tracking-the-sun
 *
 * Disclaimer: this calculator is educational and produces deterministic math.
 * It does not recommend buying or leasing, a specific installer, lender, lease,
 * or PPA offer. The lessee forfeits both incentive capture and the ownership /
 * home-value uplift the buyer retains. The federal §25D residential clean-energy
 * credit expired December 31, 2025 — only a BUYER can capture user-entered state,
 * utility, or SREC incentives; a lessee captures none. Not financial advice —
 * consult a licensed financial advisor before committing to any solar path.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface SolarLeaseVsBuyInputs {
  /** Gross install cost on the BUY side, before incentives. Must be > 0. */
  grossCost: number;
  /**
   * Total incentives captured by the BUYER (state credits, SREC, utility
   * rebates, etc.). The lessee captures NONE. Must be >= 0. The expired §25D
   * federal credit is NOT included here — enter only currently-available
   * user-determined incentives.
   */
  totalIncentives: number;
  /** Estimated year-1 production in kWh. Must be > 0. */
  annualProductionKwh: number;
  /** Current retail utility rate avoided, $/kWh. Must be > 0. */
  utilityRatePerKwh: number;
  /**
   * Annual utility-rate escalation, percent. Optional; defaults to 2.8 (EIA
   * historical residential trend). User-overridable.
   */
  utilityEscalationPct?: number;
  /**
   * Annual system degradation, percent. Optional; defaults to 0.5 (NREL
   * Tracking the Sun median). User-overridable.
   */
  degradationPct?: number;
  /**
   * Discount rate for NPV, percent. Optional; defaults to 7. User-overridable.
   */
  discountRatePct?: number;
  /** Projection horizon in years. Optional; integer in [1, 40]; defaults to 25. */
  projectionYears?: number;
  /** Year-1 lease / PPA monthly payment, $. Must be >= 0. */
  leaseMonthlyPayment: number;
  /**
   * Annual lease / PPA escalator clause, percent. Optional; defaults to 2.9.
   * User-overridable.
   */
  leaseEscalationPct?: number;
}

export interface LeaseBuyYearRow {
  /** 1-based year index. */
  year: number;
  /** Energy savings this year (identical for buy and lease — same panels). */
  savings: number;
  /** Lease / PPA payment this year (0 on the buy side). */
  leasePayment: number;
  /** Buy-side net cash flow this year (= savings; upfront is paid once at year 0). */
  buyNetCashFlow: number;
  /** Lease-side net cash flow this year (savings − leasePayment). */
  leaseNetCashFlow: number;
  /** Buy cumulative undiscounted net position through this year (−buyUpfront + Σ savings). */
  buyCumulative: number;
  /** Lease cumulative undiscounted net position through this year (Σ (savings − leasePayment)). */
  leaseCumulative: number;
}

export interface SolarLeaseVsBuyResult {
  /** Net upfront cost the buyer pays at year 0 (grossCost − totalIncentives). */
  buyUpfront: number;
  /** Per-year schedule, length === resolved projectionYears. */
  schedule: LeaseBuyYearRow[];
  /** Buy-side NPV: −buyUpfront + Σ savings / (1 + disc)^t. */
  buyNpv: number;
  /** Lease-side NPV: Σ (savings − leasePayment) / (1 + disc)^t (no upfront, no incentives). */
  leaseNpv: number;
  /** buyNpv − leaseNpv (positive → buying wins). */
  npvDifference: number;
  /** Whichever path has the higher NPV. */
  betterOption: "buy" | "lease";
  /**
   * First year the buy cumulative net position turns positive, interpolated
   * within the crossing year for a fractional figure; null if it never crosses
   * within the horizon.
   */
  buyBreakevenYear: number | null;
}

/** Typical default for the annual utility-rate escalation (percent, EIA historical). */
export const DEFAULT_UTILITY_ESCALATION_PCT = 2.8;
/** Typical default for annual system degradation (percent, NREL median). */
export const DEFAULT_DEGRADATION_PCT = 0.5;
/** Default discount rate for NPV (percent). */
export const DEFAULT_DISCOUNT_RATE_PCT = 7;
/** Default projection horizon (years). */
export const DEFAULT_PROJECTION_YEARS = 25;
/** Typical default for the annual lease / PPA escalator clause (percent). */
export const DEFAULT_LEASE_ESCALATION_PCT = 2.9;

const MIN_YEARS = 1;
const MAX_YEARS = 40;

export function computeSolarLeaseVsBuy(
  inputs: SolarLeaseVsBuyInputs,
): SolarLeaseVsBuyResult {
  const {
    grossCost,
    totalIncentives,
    annualProductionKwh,
    utilityRatePerKwh,
    utilityEscalationPct = DEFAULT_UTILITY_ESCALATION_PCT,
    degradationPct = DEFAULT_DEGRADATION_PCT,
    discountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
    projectionYears = DEFAULT_PROJECTION_YEARS,
    leaseMonthlyPayment,
    leaseEscalationPct = DEFAULT_LEASE_ESCALATION_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(grossCost, "grossCost");
  assertNonNegative(totalIncentives, "totalIncentives");
  assertPositive(annualProductionKwh, "annualProductionKwh");
  assertPositive(utilityRatePerKwh, "utilityRatePerKwh");
  assertNonNegative(leaseMonthlyPayment, "leaseMonthlyPayment");

  assertFinite(utilityEscalationPct, "utilityEscalationPct");
  if (utilityEscalationPct < -50 || utilityEscalationPct > 100) {
    throw new RangeError(
      `utilityEscalationPct must be between -50 and 100; got ${utilityEscalationPct}`,
    );
  }

  assertFinite(degradationPct, "degradationPct");
  if (degradationPct < 0 || degradationPct > 100) {
    throw new RangeError(`degradationPct must be between 0 and 100; got ${degradationPct}`);
  }

  assertFinite(discountRatePct, "discountRatePct");
  if (discountRatePct <= -100 || discountRatePct > 100) {
    throw new RangeError(
      `discountRatePct must be greater than -100 and at most 100; got ${discountRatePct}`,
    );
  }

  assertFinite(leaseEscalationPct, "leaseEscalationPct");
  if (leaseEscalationPct < -50 || leaseEscalationPct > 100) {
    throw new RangeError(
      `leaseEscalationPct must be between -50 and 100; got ${leaseEscalationPct}`,
    );
  }

  assertFinite(projectionYears, "projectionYears");
  if (!Number.isInteger(projectionYears) || projectionYears < MIN_YEARS || projectionYears > MAX_YEARS) {
    throw new RangeError(
      `projectionYears must be an integer between ${MIN_YEARS} and ${MAX_YEARS}; got ${projectionYears}`,
    );
  }

  // --- Setup -------------------------------------------------------------
  const buyUpfront = grossCost - totalIncentives;

  const degradationRetention = 1 - degradationPct / 100;
  const escalationGrowth = 1 + utilityEscalationPct / 100;
  const leaseGrowth = 1 + leaseEscalationPct / 100;
  const discountFactor = 1 + discountRatePct / 100;

  // --- Schedule + accumulators -------------------------------------------
  const schedule: LeaseBuyYearRow[] = [];

  // NPV: buy starts at the year-0 outflow; lease has no upfront term.
  let buyNpv = -buyUpfront;
  let leaseNpv = 0;

  // Undiscounted cumulative net positions (for breakeven tracking).
  let buyCumulativeRaw = -buyUpfront;
  let leaseCumulativeRaw = 0;

  let buyBreakevenYear: number | null = buyUpfront <= 0 ? 0 : null;
  let prevBuyCumulative = buyCumulativeRaw; // year-0 net position

  for (let year = 1; year <= projectionYears; year++) {
    const exponent = year - 1;

    const savings =
      annualProductionKwh *
      Math.pow(degradationRetention, exponent) *
      utilityRatePerKwh *
      Math.pow(escalationGrowth, exponent);

    const leasePayment = leaseMonthlyPayment * 12 * Math.pow(leaseGrowth, exponent);

    const buyNetCashFlow = savings;
    const leaseNetCashFlow = savings - leasePayment;

    const discount = Math.pow(discountFactor, year);
    buyNpv += savings / discount;
    leaseNpv += leaseNetCashFlow / discount;

    buyCumulativeRaw += savings;
    leaseCumulativeRaw += leaseNetCashFlow;

    // Buy breakeven: first crossing of the undiscounted cumulative net
    // position from <= 0 to > 0, interpolated within the crossing year.
    if (buyBreakevenYear === null && prevBuyCumulative <= 0 && buyCumulativeRaw > 0) {
      const gained = buyCumulativeRaw - prevBuyCumulative; // == savings this year
      const fraction = gained > 0 ? -prevBuyCumulative / gained : 0;
      buyBreakevenYear = round2(year - 1 + fraction);
    }

    schedule.push({
      year,
      savings: round2(savings),
      leasePayment: round2(leasePayment),
      buyNetCashFlow: round2(buyNetCashFlow),
      leaseNetCashFlow: round2(leaseNetCashFlow),
      buyCumulative: round2(buyCumulativeRaw),
      leaseCumulative: round2(leaseCumulativeRaw),
    });

    prevBuyCumulative = buyCumulativeRaw;
  }

  const npvDifference = buyNpv - leaseNpv;
  const betterOption: "buy" | "lease" = npvDifference >= 0 ? "buy" : "lease";

  return {
    buyUpfront: round2(buyUpfront),
    schedule,
    buyNpv: round2(buyNpv),
    leaseNpv: round2(leaseNpv),
    npvDifference: round2(npvDifference),
    betterOption,
    buyBreakevenYear,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
