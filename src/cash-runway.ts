/**
 * Startup cash runway calculator.
 *
 * Classification rule per Paul Graham, "Default Alive or Default Dead?" (2015):
 *   https://paulgraham.com/aord.html
 * A company is "default alive" if, at its current growth rate, revenue will
 * exceed burn before cash runs out — i.e. the company can become profitable
 * on current cash without raising more. Otherwise it is "default dead."
 *
 * We treat a runway as "ambiguous" only when no revenue signal at all is
 * provided (can't judge growth vs. burn).
 *
 * Burn multiple (Sacks, 2020): net burn / net new ARR (monthly). We compute
 * it using month-1 net-new-revenue (the initial revenue × growth rate). If
 * growth is 0 or revenue is not provided we return null.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface CashRunwayInputs {
  currentCash: number;
  monthlyBurn: number;
  monthlyRevenue?: number;
  /** Percent, e.g. 5 = 5% month-over-month. */
  monthlyRevenueGrowthPct?: number;
  plannedCapitalRaise?: number;
  /** 1-indexed month in which the raise lands. */
  plannedRaiseMonth?: number;
}

export type CashRunwayClassification = "default-alive" | "default-dead" | "ambiguous";

export interface CashRunwayMonth {
  month: number;
  cash: number;
  revenue: number;
  burn: number;
  netChange: number;
}

export interface CashRunwayResult {
  runwayMonthsFlat: number;
  runwayMonthsWithGrowth: number;
  zeroCashDateFlat: string;
  zeroCashDateProjected: string;
  classification: CashRunwayClassification;
  burnMultiple: number | null;
  monthlyProjection: CashRunwayMonth[];
}

const PROJECTION_HORIZON_MONTHS = 60;
// We'll still iterate past zero-cash up to this cap so callers can see the
// shape of the decline; beyond it we stop to keep the projection bounded.
const HARD_CAP_MONTHS = 120;

export function computeCashRunway(inputs: CashRunwayInputs): CashRunwayResult {
  const {
    currentCash,
    monthlyBurn,
    monthlyRevenue = 0,
    monthlyRevenueGrowthPct = 0,
    plannedCapitalRaise,
    plannedRaiseMonth,
  } = inputs;

  assertNonNegative(currentCash, "currentCash");
  assertNonNegative(monthlyBurn, "monthlyBurn");
  assertNonNegative(monthlyRevenue, "monthlyRevenue");
  assertFinite(monthlyRevenueGrowthPct, "monthlyRevenueGrowthPct");

  if (plannedCapitalRaise !== undefined) {
    assertNonNegative(plannedCapitalRaise, "plannedCapitalRaise");
  }
  if (plannedRaiseMonth !== undefined) {
    assertPositive(plannedRaiseMonth, "plannedRaiseMonth");
    if (!Number.isInteger(plannedRaiseMonth)) {
      throw new RangeError(`plannedRaiseMonth must be an integer; got ${plannedRaiseMonth}`);
    }
  }

  const now = new Date();
  const netBurnFlat = monthlyBurn - monthlyRevenue;

  // Flat runway: ignore growth and planned raise.
  let runwayMonthsFlat: number;
  if (netBurnFlat <= 0) {
    runwayMonthsFlat = Infinity;
  } else {
    runwayMonthsFlat = currentCash / netBurnFlat;
  }

  const growthRate = monthlyRevenueGrowthPct / 100;
  const monthlyProjection: CashRunwayMonth[] = [];

  let cash = currentCash;
  let revenue = monthlyRevenue;
  let runwayMonthsWithGrowth = Infinity;
  let zeroFound = false;
  let becameProfitable = false;

  for (let m = 1; m <= HARD_CAP_MONTHS; m++) {
    const openingCash = cash;
    const thisBurn = monthlyBurn;
    const thisRevenue = revenue;
    const raiseAdded =
      plannedCapitalRaise !== undefined &&
      plannedRaiseMonth !== undefined &&
      m === plannedRaiseMonth
        ? plannedCapitalRaise
        : 0;

    const netChange = thisRevenue - thisBurn + raiseAdded;
    cash = openingCash + netChange;

    if (thisRevenue >= monthlyBurn) {
      becameProfitable = true;
    }

    if (!zeroFound && cash <= 0) {
      // Linear interpolation within the month to get a fractional zero-point.
      const fractional = netChange === 0 ? 0 : openingCash / -netChange;
      runwayMonthsWithGrowth = m - 1 + Math.max(0, Math.min(1, fractional));
      zeroFound = true;
    }

    monthlyProjection.push({
      month: m,
      cash: round2(cash),
      revenue: round2(thisRevenue),
      burn: round2(thisBurn),
      netChange: round2(netChange),
    });

    // Advance revenue for next month by compounding growth.
    revenue = revenue * (1 + growthRate);

    // Early-exit once we've gone past the horizon AND we've resolved runway.
    if (m >= PROJECTION_HORIZON_MONTHS && (zeroFound || becameProfitable)) {
      break;
    }
  }

  if (!zeroFound) {
    runwayMonthsWithGrowth = Infinity;
  }

  // Classification per Paul Graham (2015):
  //   - "ambiguous" when we have no revenue signal at all.
  //   - "default-alive" when revenue surpasses burn before cash hits zero.
  //   - "default-dead" otherwise.
  let classification: CashRunwayClassification;
  if (monthlyRevenue === 0 && growthRate === 0) {
    classification = "ambiguous";
  } else if (becameProfitable && !zeroFound) {
    classification = "default-alive";
  } else {
    classification = "default-dead";
  }

  // Burn multiple: net burn / net new ARR (monthly).
  // Net new revenue in month 1 due to growth = monthlyRevenue * growthRate.
  let burnMultiple: number | null = null;
  if (monthlyRevenue > 0 && growthRate > 0) {
    const netNewMonthlyRevenue = monthlyRevenue * growthRate;
    const netBurn = monthlyBurn - monthlyRevenue;
    if (netNewMonthlyRevenue > 0) {
      burnMultiple = round4(netBurn / netNewMonthlyRevenue);
    }
  }

  const zeroCashDateFlat = addMonthsISO(now, runwayMonthsFlat);
  const zeroCashDateProjected = addMonthsISO(now, runwayMonthsWithGrowth);

  return {
    runwayMonthsFlat: runwayMonthsFlat === Infinity ? Infinity : round4(runwayMonthsFlat),
    runwayMonthsWithGrowth: runwayMonthsWithGrowth === Infinity ? Infinity : round4(runwayMonthsWithGrowth),
    zeroCashDateFlat,
    zeroCashDateProjected,
    classification,
    burnMultiple,
    monthlyProjection,
  };
}

function addMonthsISO(base: Date, months: number): string {
  if (!Number.isFinite(months)) return "never";
  // Add months as 30-day approximations for display purposes — exact banking
  // dates aren't relevant here and month-length drift is noted in docs.
  const ms = base.getTime() + months * 30 * 24 * 60 * 60 * 1000;
  const d = new Date(ms);
  const iso = d.toISOString();
  // YYYY-MM-DD slice.
  return iso.slice(0, 10);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
