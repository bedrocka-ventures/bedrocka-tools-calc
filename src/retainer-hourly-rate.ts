/**
 * Retainer + Hourly Rate Pricing math: reverse-engineer the hourly rate or
 * retainer a service-business owner needs to charge to hit a target take-home,
 * accounting for taxes, vacation/sick/holiday/admin weeks, non-billable time,
 * and recurring business expenses. Two modes:
 *
 *   - "reverse": given a desired annual take-home, derive the required
 *     hourly rate.
 *   - "forward": given a proposed hourly rate, derive the projected
 *     take-home.
 *
 * Sources:
 * - U.S. Small Business Administration — Manage Your Finances:
 *   https://www.sba.gov/business-guide/manage-your-business/manage-your-finances
 *   Operator-level framing for pricing services.
 * - IRS Publication 535 — Business Expenses:
 *   https://www.irs.gov/forms-pubs/about-publication-535
 *   Definition of deductible business expense for the gross-to-net build.
 * - U.S. Bureau of Labor Statistics — Professional Services:
 *   https://www.bls.gov
 *   Background on service-sector hours, utilization, and earnings.
 *
 * Why one calculator: every freelancer / consultant / agency owner asks the
 * same question — "what rate do I need to charge to make $X take-home,
 * accounting for taxes, vacation, and non-billable time?" — and most pricing
 * advice answers a fragment of it. This calc walks the full path from
 * desired take-home → gross revenue needed → billable hours available →
 * required rate, in both directions, and surfaces the typical operator
 * mistakes (40 billable hrs/wk is fiction; 30% effective tax rate is the
 * mid-bracket average; sub-$50/hr is below the sustainability threshold for
 * U.S. service businesses in 2026).
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export type RetainerHourlyRateMode = "reverse" | "forward";

export interface RetainerHourlyRateInputs {
  /** "reverse": solve for required hourly rate from a take-home target.
   *  "forward": solve for projected take-home from a proposed rate. */
  mode: RetainerHourlyRateMode;

  /** Required when mode === "reverse". Desired post-tax, post-expense
   *  annual personal income. */
  desiredTakeHomePerYear?: number;

  /** Required when mode === "forward". Hourly rate the operator plans to
   *  charge clients. */
  proposedHourlyRate?: number;

  /** Weeks of vacation per year. Default 4. */
  vacationWeeks?: number;
  /** Weeks of sick / personal time per year. Default 1. */
  sickWeeks?: number;
  /** Weeks of holidays (federal-holiday approximation). Default 2. */
  holidayWeeks?: number;
  /** Weeks of pure-admin / business-development burst (no client work).
   *  Default 1. */
  adminWeeks?: number;

  /** Billable hours per week — hours actually invoiced to clients. Default
   *  25. 40 is fiction unless the operator is an agency-employed FTE. */
  billableHoursPerWeek?: number;

  /** Annualized recurring business expenses — software, equipment, insurance,
   *  accountant, etc. Default 0. */
  annualBusinessExpenses?: number;

  /** Combined effective tax rate as a percentage (0-100). Includes SE tax,
   *  federal income tax, state income tax. Default 30 — realistic average
   *  for the $100K-$150K bracket; CA/NY high earners closer to 40. */
  effectiveTaxRatePercent?: number;
}

export interface RetainerHourlyRateBreakdownRow {
  label: string;
  dollarAmount: number;
  percentage: number;
}

export interface RetainerHourlyRateComparisonPoint {
  hourlyRate: number;
  projectedTakeHome: number;
}

export interface RetainerHourlyRateResult {
  /** Solved hourly rate (mode === "reverse"); null in forward mode. */
  requiredHourlyRate: number | null;
  /** Solved take-home (mode === "forward"); null in reverse mode. */
  projectedTakeHome: number | null;
  /** Total billable hours available across the working year. */
  availableBillableHoursPerYear: number;
  /** Working weeks remaining after vacation/sick/holiday/admin. */
  availableWeeksWorkedPerYear: number;
  /** Total annual gross revenue at the solved/proposed rate. */
  totalAnnualGrossRevenue: number;
  /** Total annual taxes paid against gross revenue. */
  totalAnnualTaxes: number;
  /** Annual gross revenue net of business expenses, before taxes. */
  totalAfterExpenses: number;
  /** Where each gross dollar goes — drives the stacked-bar chart. */
  breakdown: RetainerHourlyRateBreakdownRow[];
  /** Sensitivity grid: projected take-home at $50, $75, $100, $125, $150,
   *  $200, $250, $300/hr — fixed across both modes. */
  comparisonRatePoints: RetainerHourlyRateComparisonPoint[];
  /** Up to 3 contextual operator-facing notes. */
  recommendations: string[];
}

const COMPARISON_RATES = [50, 75, 100, 125, 150, 200, 250, 300] as const;

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

/** Apply defaults to make the solved-input shape concrete. */
interface ResolvedInputs {
  mode: RetainerHourlyRateMode;
  desiredTakeHomePerYear: number;
  proposedHourlyRate: number;
  vacationWeeks: number;
  sickWeeks: number;
  holidayWeeks: number;
  adminWeeks: number;
  billableHoursPerWeek: number;
  annualBusinessExpenses: number;
  effectiveTaxRate: number; // decimal (0..1)
}

function resolve(inputs: RetainerHourlyRateInputs): ResolvedInputs {
  if (inputs.mode !== "reverse" && inputs.mode !== "forward") {
    throw new RangeError(
      `mode must be "reverse" or "forward"; got ${String(inputs.mode)}`,
    );
  }

  const vacationWeeks = inputs.vacationWeeks ?? 4;
  const sickWeeks = inputs.sickWeeks ?? 1;
  const holidayWeeks = inputs.holidayWeeks ?? 2;
  const adminWeeks = inputs.adminWeeks ?? 1;
  const billableHoursPerWeek = inputs.billableHoursPerWeek ?? 25;
  const annualBusinessExpenses = inputs.annualBusinessExpenses ?? 0;
  const effectiveTaxRatePercent = inputs.effectiveTaxRatePercent ?? 30;

  assertNonNegative(vacationWeeks, "vacationWeeks");
  assertNonNegative(sickWeeks, "sickWeeks");
  assertNonNegative(holidayWeeks, "holidayWeeks");
  assertNonNegative(adminWeeks, "adminWeeks");
  assertNonNegative(billableHoursPerWeek, "billableHoursPerWeek");
  assertNonNegative(annualBusinessExpenses, "annualBusinessExpenses");
  assertFinite(effectiveTaxRatePercent, "effectiveTaxRatePercent");

  if (effectiveTaxRatePercent < 0 || effectiveTaxRatePercent >= 100) {
    throw new RangeError(
      `effectiveTaxRatePercent must be in [0, 100); got ${effectiveTaxRatePercent}`,
    );
  }

  const totalOffWeeks =
    vacationWeeks + sickWeeks + holidayWeeks + adminWeeks;
  if (totalOffWeeks > 52) {
    throw new RangeError(
      `vacation + sick + holiday + admin weeks must sum to ≤ 52; got ${totalOffWeeks}`,
    );
  }

  if (billableHoursPerWeek <= 0) {
    throw new RangeError(
      `billableHoursPerWeek must be > 0; got ${billableHoursPerWeek}`,
    );
  }

  let desiredTakeHomePerYear = 0;
  let proposedHourlyRate = 0;

  if (inputs.mode === "reverse") {
    if (inputs.desiredTakeHomePerYear === undefined) {
      throw new RangeError(
        'desiredTakeHomePerYear is required when mode === "reverse"',
      );
    }
    assertPositive(inputs.desiredTakeHomePerYear, "desiredTakeHomePerYear");
    desiredTakeHomePerYear = inputs.desiredTakeHomePerYear;
  } else {
    if (inputs.proposedHourlyRate === undefined) {
      throw new RangeError(
        'proposedHourlyRate is required when mode === "forward"',
      );
    }
    assertPositive(inputs.proposedHourlyRate, "proposedHourlyRate");
    proposedHourlyRate = inputs.proposedHourlyRate;
  }

  return {
    mode: inputs.mode,
    desiredTakeHomePerYear,
    proposedHourlyRate,
    vacationWeeks,
    sickWeeks,
    holidayWeeks,
    adminWeeks,
    billableHoursPerWeek,
    annualBusinessExpenses,
    effectiveTaxRate: effectiveTaxRatePercent / 100,
  };
}

/** Forward: gross revenue (pre-tax, pre-expense) → take-home. */
function takeHomeFromGross(
  gross: number,
  expenses: number,
  taxRate: number,
): number {
  // Convention used here: tax rate applies to net-of-expenses revenue, which
  // matches Schedule C semantics (deductible business expenses reduce the
  // taxable base).
  const afterExpenses = gross - expenses;
  const taxes = Math.max(0, afterExpenses) * taxRate;
  return afterExpenses - taxes;
}

/** Reverse: take-home → required gross. Inverse of `takeHomeFromGross`. */
function grossFromTakeHome(
  takeHome: number,
  expenses: number,
  taxRate: number,
): number {
  // takeHome = (gross − expenses) × (1 − taxRate)
  // gross    = takeHome ÷ (1 − taxRate) + expenses
  return takeHome / (1 - taxRate) + expenses;
}

export function computeRetainerHourlyRate(
  inputs: RetainerHourlyRateInputs,
): RetainerHourlyRateResult {
  const r = resolve(inputs);

  const availableWeeksWorkedPerYear =
    52 - r.vacationWeeks - r.sickWeeks - r.holidayWeeks - r.adminWeeks;
  const availableBillableHoursPerYear =
    availableWeeksWorkedPerYear * r.billableHoursPerWeek;

  if (availableBillableHoursPerYear <= 0) {
    throw new RangeError(
      `availableBillableHoursPerYear must be > 0; got ${availableBillableHoursPerYear}. Reduce off-weeks or raise billableHoursPerWeek.`,
    );
  }

  let requiredHourlyRate: number | null = null;
  let projectedTakeHome: number | null = null;
  let totalAnnualGrossRevenue: number;

  if (r.mode === "reverse") {
    const requiredGross = grossFromTakeHome(
      r.desiredTakeHomePerYear,
      r.annualBusinessExpenses,
      r.effectiveTaxRate,
    );
    if (!Number.isFinite(requiredGross) || requiredGross <= 0) {
      throw new RangeError(
        `Required gross revenue is not a positive finite number — check inputs.`,
      );
    }
    totalAnnualGrossRevenue = requiredGross;
    requiredHourlyRate = requiredGross / availableBillableHoursPerYear;
  } else {
    totalAnnualGrossRevenue =
      r.proposedHourlyRate * availableBillableHoursPerYear;
    projectedTakeHome = takeHomeFromGross(
      totalAnnualGrossRevenue,
      r.annualBusinessExpenses,
      r.effectiveTaxRate,
    );
  }

  const totalAfterExpenses =
    totalAnnualGrossRevenue - r.annualBusinessExpenses;
  const totalAnnualTaxes =
    Math.max(0, totalAfterExpenses) * r.effectiveTaxRate;
  const takeHomeFinal =
    r.mode === "reverse"
      ? r.desiredTakeHomePerYear
      : (projectedTakeHome as number);

  // --- Sanity guard: take-home cannot exceed gross --------------------------
  if (takeHomeFinal > totalAnnualGrossRevenue) {
    throw new RangeError(
      "Take-home exceeds gross revenue — inputs are inconsistent.",
    );
  }

  // --- Breakdown rows -------------------------------------------------------
  const breakdown: RetainerHourlyRateBreakdownRow[] = [
    {
      label: "Take-home",
      dollarAmount: round2(takeHomeFinal),
      percentage: round2((takeHomeFinal / totalAnnualGrossRevenue) * 100),
    },
    {
      label: "Taxes",
      dollarAmount: round2(totalAnnualTaxes),
      percentage: round2(
        (totalAnnualTaxes / totalAnnualGrossRevenue) * 100,
      ),
    },
    {
      label: "Business expenses",
      dollarAmount: round2(r.annualBusinessExpenses),
      percentage: round2(
        (r.annualBusinessExpenses / totalAnnualGrossRevenue) * 100,
      ),
    },
  ];

  // --- Comparison sensitivity grid -----------------------------------------
  const comparisonRatePoints: RetainerHourlyRateComparisonPoint[] =
    COMPARISON_RATES.map((rate) => {
      const gross = rate * availableBillableHoursPerYear;
      const takeHome = takeHomeFromGross(
        gross,
        r.annualBusinessExpenses,
        r.effectiveTaxRate,
      );
      return {
        hourlyRate: rate,
        projectedTakeHome: round2(takeHome),
      };
    });

  // --- Recommendations -----------------------------------------------------
  const recommendations: string[] = [];

  // Universal reminder — billable utilization is the operator blind spot.
  recommendations.push(
    "Most freelancers underestimate non-billable time. 60% billable utilization is realistic; 70%+ requires deliberate process or sales support.",
  );

  if (r.billableHoursPerWeek > 40) {
    recommendations.push(
      "> 40 billable hours/week is unrealistic for sustained service work — burnout risk. The 25-hr/wk default exists because it's the maintainable median; agencies hit higher numbers only with FTE staffing structures.",
    );
  }

  if (
    r.vacationWeeks === 0 &&
    r.sickWeeks === 0 &&
    r.holidayWeeks === 0
  ) {
    recommendations.push(
      "0 vacation / sick / holiday weeks per year is not a sustainable plan — burn-out and forced unpaid time off both cost more than budgeted rest.",
    );
  }

  if (r.effectiveTaxRate > 0.5) {
    recommendations.push(
      "Effective tax rate above 50% is unusual — verify against your state and bracket. Few self-employed pay >50% effective; the figure usually reflects gross-vs-effective confusion.",
    );
  }

  const solvedRate =
    r.mode === "reverse"
      ? (requiredHourlyRate as number)
      : r.proposedHourlyRate;
  if (solvedRate < 50) {
    recommendations.push(
      "An hourly rate under $50 in 2026 is below the threshold for most U.S. service-business sustainability. Consider raising rates or shifting to product/retainer pricing.",
    );
  }

  return {
    requiredHourlyRate:
      requiredHourlyRate === null ? null : round2(requiredHourlyRate),
    projectedTakeHome:
      projectedTakeHome === null ? null : round2(projectedTakeHome),
    availableBillableHoursPerYear: round2(availableBillableHoursPerYear),
    availableWeeksWorkedPerYear: round2(availableWeeksWorkedPerYear),
    totalAnnualGrossRevenue: round2(totalAnnualGrossRevenue),
    totalAnnualTaxes: round2(totalAnnualTaxes),
    totalAfterExpenses: round2(totalAfterExpenses),
    breakdown,
    comparisonRatePoints,
    recommendations: recommendations.slice(0, 3),
  };
}
