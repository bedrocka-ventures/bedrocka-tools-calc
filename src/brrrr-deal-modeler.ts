/**
 * BRRRR Deal Modeler — Buy, Rehab, Rent, Refinance, Repeat strategy math.
 *
 * BRRRR is the highest-leverage residential investing strategy when the
 * inputs work, and a slow grind when they don't. The YouTube version
 * pulls all your capital back out and lets you do the next deal with
 * the same money. The honest version, on real timelines with real
 * appraisal outcomes, leaves some of your capital in most deals and is
 * still defensible.
 *
 * This calculator is the working math behind the "honest numbers" angle
 * the brand-voice article at /learn/brrrr-strategy-math-with-honest-
 * numbers establishes. It surfaces three failure modes side-by-side
 * with the target case:
 *
 *   1. Target case — assumptions hit
 *   2. Rehab over (25% over budget; common)
 *   3. Appraisal light (8% under projected ARV; common)
 *   4. Refi LTV constrained (70% LTV instead of 75%; common on DSCR
 *      products in 2026 rate environment)
 *   5. Combined failure (all three together)
 *
 * The point: a deal that works in case 1 but breaks in case 5 is not a
 * BRRRR deal — it's leveraged speculation. A defensible BRRRR works in
 * all 5 cases; capital stuck in case 5 is the worst-case-acceptable
 * level of capital lock-up.
 *
 * Sources:
 *   - Fannie Mae Selling Guide §B6 — multifamily underwriting + DSCR:
 *       https://selling-guide.fanniemae.com/sel/b6
 *   - Fannie Mae Selling Guide §B4-1 — appraisal requirements:
 *       https://selling-guide.fanniemae.com/sel/b4-1
 *   - BiggerPockets BRRRR-strategy framework (named secondary).
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed real-estate broker, agent, mortgage originator, or CPA.
 * Investment decisions should be confirmed with qualified professionals.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface BRRRRDealInputs {
  // Acquisition phase
  purchasePrice: number;
  acquisitionClosingCostsPct?: number;
  rehabBudget: number;
  rehabContingencyPct: number;
  /** Hard-money loan amount during rehab phase (0 if cash deal). */
  hardMoneyLoanAmount?: number;
  hardMoneyInterestRatePct?: number;
  hardMoneyPointsPct?: number;
  hardMoneyOtherFees?: number;

  // Hold phase (rehab + seasoning timeline)
  /** Total months from close to refi (typically 6-12: 3-6 mo rehab + 6 mo
   *  seasoning required by most lenders). */
  holdMonths: number;
  monthlyPropertyTax: number;
  monthlyInsurance: number;
  monthlyUtilities: number;
  monthlyOtherHolding?: number;

  // Refinance phase
  /** Projected ARV (After-Repair Value). */
  projectedARV: number;
  /** Refi loan-to-value percentage (typical: 70-75% on conforming
   *  cash-out investment property; 70% on most DSCR products). */
  refiLTVPct: number;
  /** Refi interest rate (annual percent). */
  refiInterestRatePct: number;
  /** Refi amortization (years). */
  refiAmortizationYears: number;
  /** Refi closing costs as percentage of new loan amount. */
  refiClosingCostsPct?: number;

  // Post-refi pro-forma (the long-term hold economics)
  /** Annual gross potential rent post-rehab. */
  annualRent: number;
  /** Vacancy + credit loss percentage. */
  vacancyAndCreditLossPct: number;
  /** Annual operating expenses post-rehab (taxes + insurance + management
   *  + repairs + utilities + HOA + marketing/leasing + accounting). */
  annualOperatingExpenses: number;
  /** CapEx reserve as percentage of effective gross income. */
  capExReservePct: number;

  // Sensitivity-test parameters (used in failure-mode scenarios)
  /** Rehab overrun percentage to model (default 25%). */
  rehabOverrunPct?: number;
  /** Appraisal-light percentage to model (default 8% — appraisal comes
   *  in 8% below projected ARV). */
  appraisalLightPct?: number;
  /** Constrained refi LTV (default 70%; vs target which is the user's
   *  refiLTVPct input). */
  constrainedRefiLTVPct?: number;
}

export interface BRRRRScenarioResult {
  scenarioName: string;
  /** All-in basis at end of hold period. */
  totalAllInBasis: number;
  /** Effective ARV used for refi (may be discounted in failure modes). */
  effectiveARV: number;
  /** Effective LTV used (may be constrained in failure modes). */
  effectiveLTVPct: number;
  /** New loan amount at refi. */
  refiLoanAmount: number;
  /** Refi closing costs. */
  refiClosingCosts: number;
  /** Cash recovered at refi after closing costs + hard-money payoff. */
  cashRecoveredAtRefi: number;
  /** Original cash invested (down payment + closing + holding − hard-money loan). */
  originalCashInvested: number;
  /** Capital remaining stuck in the deal. NEGATIVE means cash extracted
   *  beyond original investment. */
  capitalStuck: number;
  /** Post-refi annual debt service. */
  annualDebtService: number;
  /** Post-refi NOI (Net Operating Income). */
  annualNOI: number;
  /** Post-refi annual cash flow (NOI − debt service − CapEx reserve). */
  annualCashFlow: number;
  /** Cash-on-cash return on the capital still in the deal. */
  cashOnCashOnStuckCapitalPct: number;
  /** DSCR (Debt Service Coverage Ratio) post-refi. */
  dscr: number;
  /** Whether this scenario remains a defensible deal (cash flow > 0
   *  AND DSCR > 1.0). */
  isDefensible: boolean;
}

export interface BRRRRDealResult {
  scenarios: BRRRRScenarioResult[];
  /** Verdict on the deal across all 5 scenarios. */
  verdict: "ship" | "marginal" | "skip";
  /** Plain-English commentary tying together the 5 scenarios. */
  commentary: string;
}

const DEFAULT_ACQUISITION_CLOSING_PCT = 2.5;
const DEFAULT_REFI_CLOSING_PCT = 2;
const DEFAULT_REHAB_OVERRUN_PCT = 25;
const DEFAULT_APPRAISAL_LIGHT_PCT = 8;
const DEFAULT_CONSTRAINED_LTV_PCT = 70;

export function computeBRRRRDeal(inputs: BRRRRDealInputs): BRRRRDealResult {
  const {
    rehabOverrunPct = DEFAULT_REHAB_OVERRUN_PCT,
    appraisalLightPct = DEFAULT_APPRAISAL_LIGHT_PCT,
    constrainedRefiLTVPct = DEFAULT_CONSTRAINED_LTV_PCT,
  } = inputs;

  // Validate top-level inputs
  assertPositive(inputs.purchasePrice, "purchasePrice");
  assertNonNegative(inputs.rehabBudget, "rehabBudget");
  assertNonNegative(inputs.rehabContingencyPct, "rehabContingencyPct");
  assertPositive(inputs.holdMonths, "holdMonths");
  assertPositive(inputs.projectedARV, "projectedARV");
  assertNonNegative(inputs.refiLTVPct, "refiLTVPct");
  if (inputs.refiLTVPct >= 100) {
    throw new RangeError(`refiLTVPct must be < 100; got ${inputs.refiLTVPct}`);
  }
  assertNonNegative(inputs.refiInterestRatePct, "refiInterestRatePct");
  assertPositive(inputs.refiAmortizationYears, "refiAmortizationYears");
  assertNonNegative(inputs.annualRent, "annualRent");
  assertNonNegative(
    inputs.annualOperatingExpenses,
    "annualOperatingExpenses",
  );
  assertNonNegative(inputs.capExReservePct, "capExReservePct");
  assertNonNegative(inputs.rehabOverrunPct ?? 0, "rehabOverrunPct");
  assertNonNegative(inputs.appraisalLightPct ?? 0, "appraisalLightPct");
  assertNonNegative(
    inputs.constrainedRefiLTVPct ?? 0,
    "constrainedRefiLTVPct",
  );

  // Build the 5 scenarios
  const scenarios: BRRRRScenarioResult[] = [
    computeScenario("Target", inputs, {
      rehabMultiplier: 1.0,
      arvMultiplier: 1.0,
      ltvOverridePct: inputs.refiLTVPct,
    }),
    computeScenario("Rehab over (+25%)", inputs, {
      rehabMultiplier: 1 + rehabOverrunPct / 100,
      arvMultiplier: 1.0,
      ltvOverridePct: inputs.refiLTVPct,
    }),
    computeScenario(`Appraisal light (-${appraisalLightPct}%)`, inputs, {
      rehabMultiplier: 1.0,
      arvMultiplier: 1 - appraisalLightPct / 100,
      ltvOverridePct: inputs.refiLTVPct,
    }),
    computeScenario(`Refi LTV constrained (${constrainedRefiLTVPct}%)`, inputs, {
      rehabMultiplier: 1.0,
      arvMultiplier: 1.0,
      ltvOverridePct: constrainedRefiLTVPct,
    }),
    computeScenario("Combined (all three)", inputs, {
      rehabMultiplier: 1 + rehabOverrunPct / 100,
      arvMultiplier: 1 - appraisalLightPct / 100,
      ltvOverridePct: constrainedRefiLTVPct,
    }),
  ];

  // Verdict logic
  const targetScenario = scenarios[0]!;
  const combinedScenario = scenarios[scenarios.length - 1]!;

  let verdict: BRRRRDealResult["verdict"];
  let commentary: string;

  if (combinedScenario.isDefensible && combinedScenario.capitalStuck < targetScenario.totalAllInBasis * 0.20) {
    verdict = "ship";
    commentary = `Defensible BRRRR deal. Target case recovers ${formatUsd(targetScenario.cashRecoveredAtRefi)} at refi (capital stuck: ${formatUsd(targetScenario.capitalStuck)}); even in the combined-failure case the deal still cash-flows with ${formatUsd(combinedScenario.capitalStuck)} stuck. Ship.`;
  } else if (targetScenario.isDefensible && combinedScenario.isDefensible) {
    verdict = "marginal";
    commentary = `Marginal BRRRR deal. Target case recovers ${formatUsd(targetScenario.cashRecoveredAtRefi)}; combined-failure case still cash-flows but leaves ${formatUsd(combinedScenario.capitalStuck)} stuck (${(combinedScenario.capitalStuck / targetScenario.totalAllInBasis * 100).toFixed(0)}% of all-in basis). Acceptable IF you can absorb the worst case AND have a clear plan for the stuck capital — passive return on ~5-8% cash-on-cash on the stuck portion. Walk if neither condition holds.`;
  } else if (targetScenario.isDefensible) {
    verdict = "skip";
    commentary = `Skip. Target case cash-flows but the combined-failure case ${combinedScenario.dscr < 1.0 ? "goes DSCR-negative (cash flow shortfall on debt service)" : "leaves too much capital stuck or produces sub-zero cash flow"}. A real BRRRR deal works in all 5 scenarios. This one doesn't survive the timeline + appraisal + LTV slip — and those three slip on real projects more than half the time.`;
  } else {
    verdict = "skip";
    commentary = `Skip. The target case itself doesn't cash-flow. Re-underwrite or walk away — this is not a BRRRR deal at these inputs.`;
  }

  return { scenarios, verdict, commentary };
}

interface ScenarioMutators {
  rehabMultiplier: number;
  arvMultiplier: number;
  ltvOverridePct: number;
}

function computeScenario(
  scenarioName: string,
  inputs: BRRRRDealInputs,
  mut: ScenarioMutators,
): BRRRRScenarioResult {
  const {
    purchasePrice,
    acquisitionClosingCostsPct = DEFAULT_ACQUISITION_CLOSING_PCT,
    rehabBudget,
    rehabContingencyPct,
    hardMoneyLoanAmount = 0,
    hardMoneyInterestRatePct = 0,
    hardMoneyPointsPct = 0,
    hardMoneyOtherFees = 0,
    holdMonths,
    monthlyPropertyTax,
    monthlyInsurance,
    monthlyUtilities,
    monthlyOtherHolding = 0,
    projectedARV,
    refiInterestRatePct,
    refiAmortizationYears,
    refiClosingCostsPct = DEFAULT_REFI_CLOSING_PCT,
    annualRent,
    vacancyAndCreditLossPct,
    annualOperatingExpenses,
    capExReservePct,
  } = inputs;

  // Apply scenario mutators
  const adjustedRehab = rehabBudget * mut.rehabMultiplier;
  const effectiveARV = projectedARV * mut.arvMultiplier;
  const effectiveLTVPct = mut.ltvOverridePct;

  // Acquisition phase costs
  const acquisitionClosingCosts =
    purchasePrice * (acquisitionClosingCostsPct / 100);
  const rehabWithContingency = adjustedRehab * (1 + rehabContingencyPct / 100);

  // Hold phase costs
  const monthlyHoldingCarry =
    monthlyPropertyTax + monthlyInsurance + monthlyUtilities + monthlyOtherHolding;
  const holdingCostsTotal = monthlyHoldingCarry * holdMonths;

  // Hard-money costs (only during hold; paid off at refi)
  const hardMoneyPoints = hardMoneyLoanAmount * (hardMoneyPointsPct / 100);
  const hardMoneyInterest =
    hardMoneyLoanAmount * (hardMoneyInterestRatePct / 100 / 12) * holdMonths;
  const hardMoneyTotalCost = hardMoneyPoints + hardMoneyInterest + hardMoneyOtherFees;

  // Total all-in basis
  const totalAllInBasis =
    purchasePrice +
    acquisitionClosingCosts +
    rehabWithContingency +
    holdingCostsTotal +
    hardMoneyTotalCost;

  // Original cash invested (cash deployed during acquisition + hold)
  // = total all-in basis − hard-money loan amount (loan covered part of cost)
  const originalCashInvested = totalAllInBasis - hardMoneyLoanAmount;

  // Refi phase
  const refiLoanAmount = effectiveARV * (effectiveLTVPct / 100);
  const refiClosingCosts = refiLoanAmount * (refiClosingCostsPct / 100);
  // Net cash from refi = refi loan − refi closing − hard-money payoff
  const cashRecoveredAtRefi =
    refiLoanAmount - refiClosingCosts - hardMoneyLoanAmount;

  const capitalStuck = originalCashInvested - cashRecoveredAtRefi;

  // Post-refi pro-forma
  const annualDebtService = computeAnnualDebtService(
    refiLoanAmount,
    refiInterestRatePct,
    refiAmortizationYears,
  );

  const effectiveGrossIncome = annualRent * (1 - vacancyAndCreditLossPct / 100);
  const annualNOI = effectiveGrossIncome - annualOperatingExpenses;
  const capExReserve = effectiveGrossIncome * (capExReservePct / 100);
  const annualCashFlow = annualNOI - annualDebtService - capExReserve;

  const dscr = annualDebtService === 0 ? Infinity : annualNOI / annualDebtService;

  const cashOnCashOnStuckCapitalPct =
    capitalStuck <= 0 ? Infinity : (annualCashFlow / capitalStuck) * 100;

  const isDefensible = annualCashFlow > 0 && dscr > 1.0;

  return {
    scenarioName,
    totalAllInBasis: round0(totalAllInBasis),
    effectiveARV: round0(effectiveARV),
    effectiveLTVPct: round4(effectiveLTVPct),
    refiLoanAmount: round0(refiLoanAmount),
    refiClosingCosts: round0(refiClosingCosts),
    cashRecoveredAtRefi: round0(cashRecoveredAtRefi),
    originalCashInvested: round0(originalCashInvested),
    capitalStuck: round0(capitalStuck),
    annualDebtService: round0(annualDebtService),
    annualNOI: round0(annualNOI),
    annualCashFlow: round0(annualCashFlow),
    cashOnCashOnStuckCapitalPct:
      cashOnCashOnStuckCapitalPct === Infinity
        ? Infinity
        : round4(cashOnCashOnStuckCapitalPct),
    dscr: dscr === Infinity ? Infinity : round4(dscr),
    isDefensible,
  };
}

function computeAnnualDebtService(
  loanAmount: number,
  annualInterestRatePct: number,
  amortizationYears: number,
): number {
  if (loanAmount === 0) return 0;
  const monthlyRate = annualInterestRatePct / 100 / 12;
  const totalPayments = amortizationYears * 12;
  if (monthlyRate === 0) return loanAmount / amortizationYears;
  const monthlyPayment =
    (loanAmount * (monthlyRate * Math.pow(1 + monthlyRate, totalPayments))) /
    (Math.pow(1 + monthlyRate, totalPayments) - 1);
  return monthlyPayment * 12;
}

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function round0(n: number): number {
  return Math.round(n);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
