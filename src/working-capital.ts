/**
 * Working capital calculator.
 *
 * Three layers of analysis on a balance-sheet snapshot:
 *
 *   Layer 1 — Net Working Capital and liquidity ratios
 *     NWC            = Current Assets − Current Liabilities
 *     Current Ratio  = Current Assets ÷ Current Liabilities
 *     Quick Ratio    = (Current Assets − Inventory) ÷ Current Liabilities  (acid test)
 *     Cash Ratio     = (Cash + Marketable Securities) ÷ Current Liabilities
 *
 *   Layer 2 — Days of Working Capital
 *     Days of WC     = NWC × 365 ÷ Annual Revenue
 *
 *   Layer 3 — Cash Conversion Cycle
 *     DSO            = AR        ÷ Annual Revenue × 365
 *     DIO            = Inventory ÷ Annual COGS    × 365
 *     DPO            = AP        ÷ Annual COGS    × 365
 *     CCC            = DSO + DIO − DPO
 *
 * Negative CCC (Amazon, Costco, Apple) means the business collects from
 * customers before it has to pay suppliers — supplier credit is funding
 * operations, which is effectively free working-capital float.
 *
 * Sources:
 *   FASB Codification ASC 210 (Balance Sheet)
 *     https://asc.fasb.org/210
 *   Damodaran, NYU Stern — industry-by-industry working capital data
 *     https://pages.stern.nyu.edu/~adamodar/
 *   SBA — Manage Your Finances
 *     https://www.sba.gov/business-guide/manage-your-business/manage-your-finances
 *   Investor.gov — liquidity ratios primer
 *     https://www.investor.gov
 */

import { assertNonNegative } from "./types";

export interface WorkingCapitalInputs {
  // Layer 1 — current assets
  cash: number;
  accountsReceivable: number;
  inventory: number;
  /** Prepaid expenses, marketable securities other than cash, etc. */
  otherCurrentAssets?: number;

  // Layer 1 — current liabilities
  accountsPayable: number;
  /** Wages payable, taxes payable, deferred revenue (short-term portion), etc. */
  accruedExpenses?: number;
  /** Line of credit balance + current portion of long-term debt. */
  shortTermDebt?: number;
  otherCurrentLiabilities?: number;

  // Layer 2 + 3 — optional income-statement context
  annualRevenue?: number;
  annualCogs?: number;
}

export type WorkingCapitalTier = "healthy" | "adequate" | "thin" | "deficit";

export interface WorkingCapitalResult {
  /** Sum of cash + AR + inventory + other current assets. */
  currentAssets: number;
  /** Sum of AP + accrued + STD + other current liabilities. */
  currentLiabilities: number;
  /** Current Assets − Current Liabilities. */
  netWorkingCapital: number;
  /** CA ÷ CL. Infinity when CL = 0. 0 when CA = 0. */
  currentRatio: number;
  /** (CA − Inventory) ÷ CL. */
  quickRatio: number;
  /** Cash ÷ CL. */
  cashRatio: number;
  /** NWC × 365 ÷ Annual Revenue. null when annualRevenue not provided or 0. */
  daysOfWorkingCapital: number | null;
  /** AR ÷ Annual Revenue × 365. null when annualRevenue not provided or 0. */
  dso: number | null;
  /** Inventory ÷ Annual COGS × 365. null when annualCogs not provided or 0. */
  dio: number | null;
  /** AP ÷ Annual COGS × 365. null when annualCogs not provided or 0. */
  dpo: number | null;
  /** DSO + DIO − DPO. null when revenue OR COGS missing (need both for full cycle). */
  cashConversionCycle: number | null;
  tier: WorkingCapitalTier;
  /** 1-3 plain-English suggestions tailored to which numbers are out of range. */
  recommendations: string[];
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

export function computeWorkingCapital(
  inputs: WorkingCapitalInputs,
): WorkingCapitalResult {
  const {
    cash,
    accountsReceivable,
    inventory,
    otherCurrentAssets = 0,
    accountsPayable,
    accruedExpenses = 0,
    shortTermDebt = 0,
    otherCurrentLiabilities = 0,
    annualRevenue,
    annualCogs,
  } = inputs;

  // --- validation --------------------------------------------------------
  assertNonNegative(cash, "cash");
  assertNonNegative(accountsReceivable, "accountsReceivable");
  assertNonNegative(inventory, "inventory");
  assertNonNegative(otherCurrentAssets, "otherCurrentAssets");
  assertNonNegative(accountsPayable, "accountsPayable");
  assertNonNegative(accruedExpenses, "accruedExpenses");
  assertNonNegative(shortTermDebt, "shortTermDebt");
  assertNonNegative(otherCurrentLiabilities, "otherCurrentLiabilities");
  if (annualRevenue !== undefined) {
    assertNonNegative(annualRevenue, "annualRevenue");
  }
  if (annualCogs !== undefined) {
    assertNonNegative(annualCogs, "annualCogs");
  }

  // --- Layer 1: NWC + ratios --------------------------------------------
  const currentAssets =
    cash + accountsReceivable + inventory + otherCurrentAssets;
  const currentLiabilities =
    accountsPayable +
    accruedExpenses +
    shortTermDebt +
    otherCurrentLiabilities;
  const netWorkingCapital = currentAssets - currentLiabilities;

  let currentRatio: number;
  let quickRatio: number;
  let cashRatio: number;

  if (currentLiabilities === 0) {
    // No short-term obligations to compare against — ratios are undefined in
    // the limit. We surface Infinity (the technical limit) when there are
    // any current assets, and 0 when there are none. Tier logic treats the
    // "no liabilities, has assets" case as healthy.
    currentRatio = currentAssets > 0 ? Infinity : 0;
    quickRatio =
      currentAssets - inventory > 0
        ? Infinity
        : currentAssets - inventory < 0
          ? -Infinity
          : 0;
    cashRatio = cash > 0 ? Infinity : 0;
  } else {
    currentRatio = currentAssets / currentLiabilities;
    quickRatio = (currentAssets - inventory) / currentLiabilities;
    cashRatio = cash / currentLiabilities;
  }

  // --- Layer 2: days of working capital ---------------------------------
  let daysOfWorkingCapital: number | null = null;
  if (annualRevenue !== undefined && annualRevenue > 0) {
    daysOfWorkingCapital = (netWorkingCapital * 365) / annualRevenue;
  }

  // --- Layer 3: CCC components ------------------------------------------
  let dso: number | null = null;
  let dio: number | null = null;
  let dpo: number | null = null;
  let cashConversionCycle: number | null = null;

  if (annualRevenue !== undefined && annualRevenue > 0) {
    dso = (accountsReceivable / annualRevenue) * 365;
  }
  if (annualCogs !== undefined && annualCogs > 0) {
    dio = (inventory / annualCogs) * 365;
    dpo = (accountsPayable / annualCogs) * 365;
  }
  if (dso !== null && dio !== null && dpo !== null) {
    cashConversionCycle = dso + dio - dpo;
  }

  // --- tier classification ----------------------------------------------
  // Rule (per spec):
  //   healthy  — current ratio ≥ 1.5 AND quick ratio ≥ 1.0
  //   adequate — current ratio 1.2-1.5 OR quick ratio 0.8-1.0
  //   thin     — current ratio 1.0-1.2
  //   deficit  — current ratio < 1.0
  // The CL=0 case: if there are any current assets, current ratio is +Infinity
  // and the company comfortably covers its (zero) short-term obligations →
  // "healthy". If there are no current assets either, current ratio is 0 →
  // "deficit" (nothing to operate with).
  let tier: WorkingCapitalTier;
  if (currentRatio < 1.0) {
    tier = "deficit";
  } else if (currentRatio < 1.2) {
    tier = "thin";
  } else if (currentRatio >= 1.5 && quickRatio >= 1.0) {
    tier = "healthy";
  } else {
    // current ratio in [1.2, 1.5) or quick ratio < 1.0 in [1.2, ∞):
    // adequate covers the band where one signal is good and the other is
    // not, OR both are mid-tier.
    tier = "adequate";
  }

  // --- recommendations --------------------------------------------------
  const recommendations: string[] = [];

  if (tier === "deficit") {
    recommendations.push(
      "Current ratio below 1.0 means short-term assets do not cover short-term liabilities — you are technically illiquid. Prioritize collecting AR, drawing on a credit line, or restructuring payables before this hits payroll or rent.",
    );
  } else if (tier === "thin") {
    recommendations.push(
      "Current ratio between 1.0 and 1.2 leaves no buffer for a bad month. Build NWC before taking on new fixed costs — collect AR faster, defer non-essential purchases, or extend a line of credit while the business is still healthy on paper.",
    );
  }

  if (dso !== null && dso > 60) {
    recommendations.push(
      `DSO of ${Math.round(dso)} days is high for most B2B businesses — investigate AR aging, tighten payment terms, and consider a 1-2% early-payment discount to compress the receivables cycle.`,
    );
  }

  if (dio !== null && dio > 90) {
    recommendations.push(
      `DIO of ${Math.round(dio)} days suggests slow inventory turnover — measure DIO by SKU, kill the long tail, and negotiate consignment or extended supplier terms before reordering.`,
    );
  }

  if (cashConversionCycle !== null && cashConversionCycle < 0) {
    recommendations.push(
      "Negative CCC is the Amazon / Costco model — you collect from customers before paying suppliers, which means the business is partially supplier-financed. Preserve this advantage: do not accelerate payables or extend customer terms unless the trade is clearly worth it.",
    );
  }

  if (
    quickRatio !== Infinity &&
    quickRatio < 0.8 &&
    tier !== "deficit" &&
    tier !== "thin"
  ) {
    recommendations.push(
      "Quick ratio under 0.8 means inventory is doing most of the work in your liquidity profile — if inventory takes more than 30 days to sell, you may struggle to cover a payable spike. Watch this number against your industry's inventory turn benchmark.",
    );
  }

  if (
    tier === "healthy" &&
    recommendations.length === 0 &&
    currentRatio !== Infinity &&
    currentRatio > 3.0
  ) {
    recommendations.push(
      "Current ratio above 3.0 may indicate working capital is sitting idle — consider whether excess cash should fund growth, debt paydown, or a return of capital, rather than parking on the balance sheet.",
    );
  }

  // Cap to the 3 most important recommendations.
  const top = recommendations.slice(0, 3);

  return {
    currentAssets: round2(currentAssets),
    currentLiabilities: round2(currentLiabilities),
    netWorkingCapital: round2(netWorkingCapital),
    currentRatio: Number.isFinite(currentRatio) ? round4(currentRatio) : currentRatio,
    quickRatio: Number.isFinite(quickRatio) ? round4(quickRatio) : quickRatio,
    cashRatio: Number.isFinite(cashRatio) ? round4(cashRatio) : cashRatio,
    daysOfWorkingCapital:
      daysOfWorkingCapital === null ? null : round2(daysOfWorkingCapital),
    dso: dso === null ? null : round2(dso),
    dio: dio === null ? null : round2(dio),
    dpo: dpo === null ? null : round2(dpo),
    cashConversionCycle:
      cashConversionCycle === null ? null : round2(cashConversionCycle),
    tier,
    recommendations: top,
  };
}
