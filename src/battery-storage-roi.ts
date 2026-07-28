/**
 * Battery storage ROI & break-even calculator — payback, NPV, and lifetime
 * benefit for residential battery storage over the warranty horizon.
 *
 * Models the economics of a home battery (Tesla Powerwall, Enphase IQ Battery,
 * Franklin WH, or a custom system) as the interaction of three user-supplied
 * value streams over the battery's warranty life, then reports when (if ever)
 * the system pays for itself and what it is worth in present-value terms.
 * This is a PURE-MATH estimator — it computes outcomes from the inputs the
 * user enters. It is NOT a market quote, an installer bid, or tax advice, and
 * every dollar figure and rate is a USER INPUT, not an asserted fact.
 *
 * Why every amount is a user input: battery economics are intensely local and
 * volatile. Time-of-use (TOU) arbitrage value depends on the spread between
 * peak and off-peak utility rates and on net-metering rules (e.g. California
 * NEM 3.0), both of which differ by state, utility, tariff, and year. Backup
 * power value is genuinely subjective — it is the insurance-equivalent worth
 * the household places on riding through an outage. Incentives such as the
 * California SGIP rebate are program-specific, waitlist-gated, and entered by
 * the user. Crucially, the federal residential clean-energy credit (IRC §25D),
 * which previously covered standalone battery storage of 3 kWh or greater,
 * EXPIRED on December 31, 2025 and is therefore not modeled here; any incentive
 * the user enters is whatever they have independently confirmed they qualify
 * for. We refuse to bake in any single jurisdiction's numbers.
 *
 * The math, year by year (t = 1 .. warrantyYears):
 *
 *   1. Net cost is paid up front:
 *        netCost = batteryCost − batteryIncentive
 *
 *   2. TOU arbitrage savings escalate with the utility rate spread but fade
 *      with battery capacity. Both compound off year 1, applied to the prior
 *      number of elapsed years (so year 1 = the entered year-1 figure):
 *        arbitrageSavings(t) =
 *          annualArbitrageSavings
 *            × (1 + arbitrageEscalationPct/100)^(t−1)   ← spread grows
 *            × (1 − degradationPct/100)^(t−1)           ← capacity fades
 *      The two effects partly cancel: a 2.8% rate-spread escalation against a
 *      2% capacity fade nets to roughly +0.8%/yr of slow real growth.
 *
 *   3. Backup value is held FLAT across the horizon (documented choice). It is
 *      a subjective insurance-equivalent the user estimates once; we do not
 *      presume it escalates or degrades. If a user wants it to grow, they can
 *      fold expected growth into the single figure they enter:
 *        backupValue(t) = annualBackupValue
 *
 *   4. Total and cumulative benefit:
 *        totalBenefit(t)      = arbitrageSavings(t) + backupValue(t)
 *        cumulativeBenefit(t) = Σ totalBenefit(1..t)
 *
 *   5. Discounted (present-value) benefit, discounted to today at the user's
 *      discount rate, with the first year's benefit discounted one period:
 *        discountedBenefit(t) = totalBenefit(t) / (1 + discountRatePct/100)^t
 *
 *   6. Simple payback is the (interpolated) year at which cumulative benefit
 *      first reaches netCost. If cumulative benefit never reaches netCost
 *      within the warranty horizon, payback is null and paysOffWithinWarranty
 *      is false. Interpolation within the crossing year:
 *        payback = (t−1) + (netCost − cumBefore) / totalBenefit(t)
 *
 *   7. Summary:
 *        npv                 = −netCost + Σ discountedBenefit(1..N)
 *        totalLifetimeBenefit = Σ totalBenefit(1..N)            (undiscounted)
 *        roiPct              = (totalLifetimeBenefit − netCost) / netCost × 100
 *
 * Disclaimer: this calculator is educational. Battery economics are TOU- and
 * market-dependent and change with utility tariffs and net-metering rules;
 * backup value is a subjective estimate; incentives are user-entered and the
 * federal §25D residential credit expired December 31, 2025. This is not tax
 * or financial advice. Consult a licensed professional before any battery
 * purchase decision.
 *
 * Sources (used as dated context, not as a per-installation quote):
 *   - NREL "Tracking the Sun" (Lawrence Berkeley National Laboratory) —
 *     residential storage installed-cost and degradation context:
 *       https://emp.lbl.gov/tracking-the-sun
 *   - U.S. EIA — residential electricity / TOU rate data (the spread that
 *     drives arbitrage value):
 *       https://www.eia.gov/electricity/
 *   - IRS.gov — Residential Clean Energy Credit (IRC §25D) status; §25D is not
 *     available for property placed in service after December 31, 2025:
 *       https://www.irs.gov/credits-deductions/residential-clean-energy-credit
 *   - California Public Utilities Commission — NEM 3.0 (export-rate context
 *     that shapes arbitrage value in CA):
 *       https://www.cpuc.ca.gov/nem
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface BatteryStorageInputs {
  /** Installed battery cost in dollars (hardware + labor + permits). Must be > 0. */
  batteryCost: number;
  /**
   * Up-front incentive/rebate in dollars (e.g. a California SGIP rebate).
   * User-entered — there is no built-in incentive. Optional; defaults to 0.
   * Must be >= 0. Note: the federal §25D residential credit expired Dec 31, 2025.
   */
  batteryIncentive?: number;
  /**
   * Year-1 TOU arbitrage savings in dollars: the value of charging off-peak /
   * from solar and discharging during peak hours, captured as the rate spread.
   * Must be >= 0.
   */
  annualArbitrageSavings: number;
  /**
   * User-estimated annual value of outage backup in dollars — a subjective
   * insurance-equivalent figure. Held flat across the horizon. Optional;
   * defaults to 0. Must be >= 0.
   */
  annualBackupValue?: number;
  /**
   * Annual growth of TOU arbitrage value, in percent, as utility rate spreads
   * widen. Optional; defaults to 2.8. Must be in [0, 50].
   */
  arbitrageEscalationPct?: number;
  /**
   * Annual battery capacity fade, in percent. Optional; defaults to 2.
   * Must be in [0, 5].
   */
  degradationPct?: number;
  /**
   * Battery life / projection horizon in years. Optional; defaults to 10.
   * Integer in [1, 20].
   */
  warrantyYears?: number;
  /**
   * Discount rate for the NPV present-value calculation, in percent. Optional;
   * defaults to 7. Must be in [0, 20].
   */
  discountRatePct?: number;
}

export interface BatteryYearRow {
  /** 1-based year index. */
  year: number;
  /** TOU arbitrage savings this year (escalated and degraded off year 1). */
  arbitrageSavings: number;
  /** Backup value this year (flat). */
  backupValue: number;
  /** arbitrageSavings + backupValue for the year. */
  totalBenefit: number;
  /** Sum of totalBenefit from year 1 through this year. */
  cumulativeBenefit: number;
  /** totalBenefit discounted to present value at the discount rate. */
  discountedBenefit: number;
}

export interface BatteryStorageResult {
  /** batteryCost − batteryIncentive (the up-front net outlay). */
  netCost: number;
  /** Per-year benefit schedule, length === warrantyYears. */
  schedule: BatteryYearRow[];
  /**
   * Interpolated year at which cumulative benefit first reaches netCost, or
   * null if cumulative benefit never reaches netCost within the warranty.
   */
  simplePaybackYears: number | null;
  /** −netCost + Σ discountedBenefit (present-value net of the up-front cost). */
  npv: number;
  /** Σ totalBenefit over the horizon (undiscounted lifetime benefit). */
  totalLifetimeBenefit: number;
  /** (totalLifetimeBenefit − netCost) / netCost × 100. */
  roiPct: number;
  /** Convenience flag: simplePaybackYears !== null. */
  paysOffWithinWarranty: boolean;
}

/** Default annual battery capacity fade (percent). */
export const DEFAULT_BATTERY_DEGRADATION_PCT = 2;
/** Default battery life / projection horizon (years). */
export const DEFAULT_BATTERY_WARRANTY_YEARS = 10;
/** Default annual TOU arbitrage escalation (percent). */
export const DEFAULT_ARBITRAGE_ESCALATION_PCT = 2.8;
/** Default NPV discount rate (percent). */
export const DEFAULT_DISCOUNT_RATE_PCT = 7;

const MIN_WARRANTY_YEARS = 1;
const MAX_WARRANTY_YEARS = 20;
const MAX_ESCALATION_PCT = 50;
const MAX_DEGRADATION_PCT = 5;
const MAX_DISCOUNT_RATE_PCT = 20;

export function computeBatteryStorageROI(inputs: BatteryStorageInputs): BatteryStorageResult {
  const {
    batteryCost,
    batteryIncentive = 0,
    annualArbitrageSavings,
    annualBackupValue = 0,
    arbitrageEscalationPct = DEFAULT_ARBITRAGE_ESCALATION_PCT,
    degradationPct = DEFAULT_BATTERY_DEGRADATION_PCT,
    warrantyYears = DEFAULT_BATTERY_WARRANTY_YEARS,
    discountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(batteryCost, "batteryCost");
  assertNonNegative(batteryIncentive, "batteryIncentive");
  assertNonNegative(annualArbitrageSavings, "annualArbitrageSavings");
  assertNonNegative(annualBackupValue, "annualBackupValue");

  assertFinite(arbitrageEscalationPct, "arbitrageEscalationPct");
  if (arbitrageEscalationPct < 0 || arbitrageEscalationPct > MAX_ESCALATION_PCT) {
    throw new RangeError(
      `arbitrageEscalationPct must be between 0 and ${MAX_ESCALATION_PCT}; got ${arbitrageEscalationPct}`,
    );
  }

  assertFinite(degradationPct, "degradationPct");
  if (degradationPct < 0 || degradationPct > MAX_DEGRADATION_PCT) {
    throw new RangeError(
      `degradationPct must be between 0 and ${MAX_DEGRADATION_PCT}; got ${degradationPct}`,
    );
  }

  assertFinite(warrantyYears, "warrantyYears");
  if (
    !Number.isInteger(warrantyYears) ||
    warrantyYears < MIN_WARRANTY_YEARS ||
    warrantyYears > MAX_WARRANTY_YEARS
  ) {
    throw new RangeError(
      `warrantyYears must be an integer between ${MIN_WARRANTY_YEARS} and ${MAX_WARRANTY_YEARS}; got ${warrantyYears}`,
    );
  }

  assertFinite(discountRatePct, "discountRatePct");
  if (discountRatePct < 0 || discountRatePct > MAX_DISCOUNT_RATE_PCT) {
    throw new RangeError(
      `discountRatePct must be between 0 and ${MAX_DISCOUNT_RATE_PCT}; got ${discountRatePct}`,
    );
  }

  // --- Net up-front cost -------------------------------------------------
  const netCost = batteryCost - batteryIncentive;

  // --- Year-by-year schedule ---------------------------------------------
  const escalation = 1 + arbitrageEscalationPct / 100;
  const retention = 1 - degradationPct / 100;
  const discount = 1 + discountRatePct / 100;

  const schedule: BatteryYearRow[] = [];
  let cumulative = 0;
  let discountedTotal = 0;
  let lifetimeTotal = 0;

  // Payback tracking — first year cumulative crosses netCost (interpolated).
  let simplePaybackYears: number | null = null;

  for (let year = 1; year <= warrantyYears; year++) {
    // Escalating spread × fading capacity, both compounding off year 1.
    const arbitrageSavings = annualArbitrageSavings * escalation ** (year - 1) * retention ** (year - 1);
    // Backup value held flat (documented; see file header).
    const backupValue = annualBackupValue;
    const totalBenefit = arbitrageSavings + backupValue;

    const cumulativeBefore = cumulative;
    cumulative += totalBenefit;

    const discountedBenefit = totalBenefit / discount ** year;
    discountedTotal += discountedBenefit;
    lifetimeTotal += totalBenefit;

    // First crossing of netCost — interpolate within this year.
    if (simplePaybackYears === null && cumulative >= netCost && totalBenefit > 0) {
      const remaining = netCost - cumulativeBefore;
      simplePaybackYears = year - 1 + remaining / totalBenefit;
    }

    schedule.push({
      year,
      arbitrageSavings: round2(arbitrageSavings),
      backupValue: round2(backupValue),
      totalBenefit: round2(totalBenefit),
      cumulativeBenefit: round2(cumulative),
      discountedBenefit: round2(discountedBenefit),
    });
  }

  // Edge case: a zero netCost (incentive == cost) pays off instantly at year 0.
  if (simplePaybackYears === null && netCost <= 0) {
    simplePaybackYears = 0;
  }

  // --- Summary -----------------------------------------------------------
  const npv = -netCost + discountedTotal;
  const totalLifetimeBenefit = lifetimeTotal;
  const roiPct = ((totalLifetimeBenefit - netCost) / netCost) * 100;

  return {
    netCost: round2(netCost),
    schedule,
    simplePaybackYears: simplePaybackYears === null ? null : round2(simplePaybackYears),
    npv: round2(npv),
    totalLifetimeBenefit: round2(totalLifetimeBenefit),
    roiPct: round2(roiPct),
    paysOffWithinWarranty: simplePaybackYears !== null,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents / two decimal places. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
