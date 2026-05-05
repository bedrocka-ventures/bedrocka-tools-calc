/**
 * Break-even calculator.
 *
 * Core formula (cost-volume-profit analysis, every Managerial Accounting
 * textbook; see also SBA Office of Advocacy "Costs of Doing Business"):
 *
 *   Break-even units    = Fixed Costs / Contribution Margin per Unit
 *   Contribution Margin = Price per Unit − Variable Cost per Unit
 *   CM Ratio            = Contribution Margin / Price per Unit
 *   Break-even Revenue  = Fixed Costs / CM Ratio  (= break-even units × price)
 *
 * Once Fixed Costs are fully covered, every additional unit's contribution
 * margin becomes operating profit. Below break-even, every unit's
 * contribution margin reduces the loss but does not eliminate it.
 *
 * Margin of Safety (when expected sales > break-even):
 *
 *   Margin of Safety (units)   = Expected Sales − Break-even Sales
 *   Margin of Safety %         = (Expected − Break-even) / Expected
 *
 * Reference: Garrison, Noreen, Brewer, Managerial Accounting (17th ed.)
 *            Chapter 5, "Cost-Volume-Profit Relationships."
 *            SBA Small Business Resource Guide, "Break-even analysis"
 *            https://www.sba.gov/business-guide/manage-your-business/manage-your-finances
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface BreakEvenInputs {
  /** Total fixed costs per period (e.g. monthly or annual). Must match the unit of expectedSalesUnits if provided. */
  fixedCosts: number;
  /** Price charged per unit. */
  pricePerUnit: number;
  /** Variable cost per unit (COGS, direct labor, materials, transaction fees). */
  variableCostPerUnit: number;
  /** Optional: expected actual sales volume in units, used to compute margin of safety + projected profit. */
  expectedSalesUnits?: number;
}

export type BreakEvenClassification =
  /** Variable cost ≥ price — contribution margin is non-positive; you lose money on every unit. */
  | "unprofitable-at-any-volume"
  /** Fixed costs are 0 — every unit is pure contribution margin. Break-even at 0 units. */
  | "no-fixed-costs"
  /** Standard case — break-even units is finite and positive. */
  | "standard";

export interface BreakEvenVolumeRow {
  units: number;
  revenue: number;
  variableCosts: number;
  totalCosts: number;
  profit: number;
}

export interface BreakEvenResult {
  /** Units required to break even. Infinity if contribution margin ≤ 0. */
  breakEvenUnits: number;
  /** Revenue at the break-even point. Infinity if contribution margin ≤ 0. */
  breakEvenRevenue: number;
  /** Price − variable cost. Negative means you lose money on every unit. */
  contributionMargin: number;
  /** Contribution margin / price, expressed as a decimal (e.g. 0.6 = 60%). */
  contributionMarginRatio: number;
  classification: BreakEvenClassification;
  /** When expectedSalesUnits is provided, the gap (units) between expected and break-even. Negative means below break-even. */
  marginOfSafetyUnits: number | null;
  /** Same gap in revenue dollars. */
  marginOfSafetyRevenue: number | null;
  /** Margin of safety as a decimal of expected sales (e.g. 0.3 = 30%). null when expected sales not provided or are 0. */
  marginOfSafetyPercentage: number | null;
  /** Operating profit at expectedSalesUnits, when provided. */
  profitAtExpectedSales: number | null;
  /** A 9-row table of (units, revenue, costs, profit) at 0%, 25%, 50%, 75%, 100%, 125%, 150%, 175%, 200% of break-even — for the chart. */
  volumeProjection: BreakEvenVolumeRow[];
}

/**
 * Round to 4 decimal places. Used internally so floating-point noise doesn't
 * leak into UI display.
 */
function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

export function computeBreakEven(inputs: BreakEvenInputs): BreakEvenResult {
  const { fixedCosts, pricePerUnit, variableCostPerUnit, expectedSalesUnits } = inputs;

  assertNonNegative(fixedCosts, "fixedCosts");
  assertPositive(pricePerUnit, "pricePerUnit");
  assertNonNegative(variableCostPerUnit, "variableCostPerUnit");
  if (expectedSalesUnits !== undefined) {
    assertNonNegative(expectedSalesUnits, "expectedSalesUnits");
    assertFinite(expectedSalesUnits, "expectedSalesUnits");
  }

  const contributionMargin = pricePerUnit - variableCostPerUnit;
  const contributionMarginRatio = contributionMargin / pricePerUnit;

  let classification: BreakEvenClassification;
  let breakEvenUnits: number;
  let breakEvenRevenue: number;

  if (contributionMargin <= 0) {
    classification = "unprofitable-at-any-volume";
    breakEvenUnits = Infinity;
    breakEvenRevenue = Infinity;
  } else if (fixedCosts === 0) {
    classification = "no-fixed-costs";
    breakEvenUnits = 0;
    breakEvenRevenue = 0;
  } else {
    classification = "standard";
    breakEvenUnits = fixedCosts / contributionMargin;
    breakEvenRevenue = breakEvenUnits * pricePerUnit;
  }

  // Margin of safety + profit at expected sales.
  let marginOfSafetyUnits: number | null = null;
  let marginOfSafetyRevenue: number | null = null;
  let marginOfSafetyPercentage: number | null = null;
  let profitAtExpectedSales: number | null = null;

  if (expectedSalesUnits !== undefined) {
    const expectedRevenue = expectedSalesUnits * pricePerUnit;

    profitAtExpectedSales = round2(
      expectedSalesUnits * contributionMargin - fixedCosts,
    );

    if (Number.isFinite(breakEvenUnits)) {
      marginOfSafetyUnits = round2(expectedSalesUnits - breakEvenUnits);
      marginOfSafetyRevenue = round2(expectedRevenue - breakEvenRevenue);
      if (expectedSalesUnits > 0) {
        marginOfSafetyPercentage = round4(
          (expectedSalesUnits - breakEvenUnits) / expectedSalesUnits,
        );
      }
    } else {
      // Unprofitable at any volume — margin of safety is undefined / negative-infinite.
      marginOfSafetyUnits = -Infinity;
      marginOfSafetyRevenue = -Infinity;
      marginOfSafetyPercentage = -Infinity;
    }
  }

  // Volume projection: 9 rows at 0% / 25% / ... / 200% of break-even, capped at
  // a sensible volume when break-even is 0 or Infinity.
  const projectionAnchor = Number.isFinite(breakEvenUnits) && breakEvenUnits > 0
    ? breakEvenUnits
    : (expectedSalesUnits !== undefined && expectedSalesUnits > 0
        ? expectedSalesUnits
        : 100);

  const percentages = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
  const volumeProjection: BreakEvenVolumeRow[] = percentages.map((pct) => {
    const units = projectionAnchor * pct;
    const revenue = units * pricePerUnit;
    const variableCosts = units * variableCostPerUnit;
    const totalCosts = fixedCosts + variableCosts;
    const profit = revenue - totalCosts;
    return {
      units: round2(units),
      revenue: round2(revenue),
      variableCosts: round2(variableCosts),
      totalCosts: round2(totalCosts),
      profit: round2(profit),
    };
  });

  // Headline numbers keep 4 decimals of precision so UI can decide its own
  // display rounding. Volume-projection rows are pre-rounded to 2 decimals
  // because they're displayed directly.
  return {
    breakEvenUnits: Number.isFinite(breakEvenUnits) ? round4(breakEvenUnits) : breakEvenUnits,
    breakEvenRevenue: Number.isFinite(breakEvenRevenue) ? round4(breakEvenRevenue) : breakEvenRevenue,
    contributionMargin: round2(contributionMargin),
    contributionMarginRatio: round4(contributionMarginRatio),
    classification,
    marginOfSafetyUnits,
    marginOfSafetyRevenue,
    marginOfSafetyPercentage,
    profitAtExpectedSales,
    volumeProjection,
  };
}
