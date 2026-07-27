/**
 * Fix-and-flip ROI calculator.
 *
 * Projects net profit and ROI on a fix-and-flip deal honestly: purchase
 * price + acquisition closing costs + rehab budget + holding costs +
 * sale-side closing costs vs the After-Repair Value (ARV).
 *
 * The math YouTube fix-and-flip channels routinely under-estimate three
 * line items, so this calculator surfaces them explicitly:
 *
 *   1. Holding costs over the ENTIRE timeline (rehab phase + listed-on-
 *      market phase + under-contract phase). Most pro-formas only model
 *      the rehab phase.
 *
 *   2. Sale-side closing costs of 7-9% of ARV (agent commissions both
 *      sides + transfer taxes + title + concessions). Many calculators
 *      use 5-6%, missing the buyer-agent commission and transfer-tax
 *      reality in most markets.
 *
 *   3. Hard-money cost structure: not just interest, but origination
 *      points (1-4% of loan, paid at closing — PERMANENT) + processing
 *      + extension fees if the timeline slips. Effective annualized cost
 *      can be 20-30% APR all-in over a 6-month deal.
 *
 * Plus: 70%-rule benchmark (MAO = ARV × 0.70 − rehab) for comparison
 * against the deal-specific underwrite, ROI on cash invested over the
 * actual hold period, and annualized ROI for cross-deal comparison.
 *
 * Sources:
 *   - Fannie Mae Selling Guide §B4-1 — appraisal requirements (the
 *     same standard most cash-buyer underwrites use):
 *       https://selling-guide.fanniemae.com/sel/b4-1
 *   - ATTOM Data Solutions — quarterly U.S. home flipping reports
 *     (secondary; market-data benchmarks).
 *   - Bureau of Labor Statistics — construction labor + materials cost
 *     indices (rehab-budget validation):
 *       https://www.bls.gov/ppi/
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed real-estate broker, agent, mortgage originator, or CPA.
 * Investment decisions should be confirmed with qualified
 * professionals.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface FixAndFlipROIInputs {
  /** Purchase price. */
  purchasePrice: number;
  /** Acquisition closing costs as a percentage of purchase (default 2.5%). */
  acquisitionClosingCostsPct?: number;
  /** GC's hard-cost rehab quote. */
  rehabBudget: number;
  /** Rehab contingency as a percentage of rehab (10% light, 15% mid, 20%+ heavy). */
  rehabContingencyPct: number;

  // Hard-money loan inputs
  /** Hard-money loan amount (0 if cash deal). */
  hardMoneyLoanAmount?: number;
  /** Hard-money interest rate (annual percent). */
  hardMoneyInterestRatePct?: number;
  /** Origination points as a percentage of loan amount. */
  hardMoneyPointsPct?: number;
  /** Other lender fees (doc prep, processing, third-party reports). */
  hardMoneyOtherFees?: number;

  // Holding-cost timeline
  /** Total expected hold timeline in months (close → sell). */
  holdMonths: number;
  /** Monthly property tax. */
  monthlyPropertyTax: number;
  /** Monthly insurance (vacant-property insurance is more expensive). */
  monthlyInsurance: number;
  /** Monthly utilities while vacant. */
  monthlyUtilities: number;
  /** Other monthly holding costs (security, dumpster fees during rehab, etc.). */
  monthlyOtherHolding?: number;

  // Sale + ARV
  /** Estimated After-Repair Value (sale price). */
  arv: number;
  /** Sale-side closing costs as a percentage of ARV (default 7%). */
  saleClosingCostsPct?: number;
  /** Concessions / repair credits given to buyer (typically 0.5-2% of price). */
  concessionsPct?: number;
}

export interface FixAndFlipROIResult {
  /** Total all-in basis = purchase + acquisition closing + rehab (with contingency) + holding costs. */
  totalAllInBasis: number;

  // Component breakdown
  components: {
    purchasePrice: number;
    acquisitionClosingCosts: number;
    rehabWithContingency: number;
    holdingCostsTotal: number;
    hardMoneyTotalCost: number;
  };

  /** Sale-side closing costs (commission + transfer + title + concessions). */
  saleSideCosts: number;
  /** Net proceeds at sale = ARV - sale-side costs - loan payoff. */
  netSaleProceeds: number;
  /** Net profit = net proceeds - cash invested. */
  netProfit: number;
  /** Cash invested = purchase + closing + rehab + holding + hard-money fees - hard-money loan amount. */
  totalCashInvested: number;
  /** ROI on cash invested over the hold period. */
  roiOnCashInvestedPct: number;
  /** Annualized ROI (for cross-deal comparison). */
  annualizedRoiPct: number;
  /** Net-profit-to-ARV ratio (operator-grade target: 12-18%). */
  netProfitToArvPct: number;

  // 70%-rule benchmark
  /** Maximum Allowable Offer per the 70% rule = ARV × 0.70 - rehab. */
  seventyPercentRuleMAO: number;
  /** Whether the user's purchase price is below the 70%-rule MAO. */
  meets70PercentRule: boolean;

  // Hard-money breakdown (when applicable)
  hardMoneyBreakdown?: {
    points: number;
    totalInterest: number;
    otherFees: number;
    totalCost: number;
    /** Effective annualized APR over actual hold period. */
    effectiveAnnualizedAPRPct: number;
  };

  /** Plain-English commentary on the deal. */
  commentary: string;
}

const DEFAULT_ACQUISITION_CLOSING_PCT = 2.5;
const DEFAULT_SALE_CLOSING_PCT = 7;
const DEFAULT_CONCESSIONS_PCT = 1;

export function computeFixAndFlipROI(
  inputs: FixAndFlipROIInputs,
): FixAndFlipROIResult {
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
    arv,
    saleClosingCostsPct = DEFAULT_SALE_CLOSING_PCT,
    concessionsPct = DEFAULT_CONCESSIONS_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(purchasePrice, "purchasePrice");
  assertNonNegative(acquisitionClosingCostsPct, "acquisitionClosingCostsPct");
  assertNonNegative(rehabBudget, "rehabBudget");
  assertNonNegative(rehabContingencyPct, "rehabContingencyPct");
  assertNonNegative(hardMoneyLoanAmount, "hardMoneyLoanAmount");
  if (hardMoneyLoanAmount > purchasePrice + rehabBudget) {
    throw new RangeError(
      `hardMoneyLoanAmount (${hardMoneyLoanAmount}) cannot exceed purchase + rehab (${purchasePrice + rehabBudget})`,
    );
  }
  assertNonNegative(hardMoneyInterestRatePct, "hardMoneyInterestRatePct");
  assertNonNegative(hardMoneyPointsPct, "hardMoneyPointsPct");
  assertNonNegative(hardMoneyOtherFees, "hardMoneyOtherFees");
  assertPositive(holdMonths, "holdMonths");
  assertNonNegative(monthlyPropertyTax, "monthlyPropertyTax");
  assertNonNegative(monthlyInsurance, "monthlyInsurance");
  assertNonNegative(monthlyUtilities, "monthlyUtilities");
  assertNonNegative(monthlyOtherHolding, "monthlyOtherHolding");
  assertPositive(arv, "arv");
  assertNonNegative(saleClosingCostsPct, "saleClosingCostsPct");
  assertNonNegative(concessionsPct, "concessionsPct");

  // --- Component breakdown ----------------------------------------------
  const acquisitionClosingCosts =
    purchasePrice * (acquisitionClosingCostsPct / 100);
  const rehabContingencyDollars = rehabBudget * (rehabContingencyPct / 100);
  const rehabWithContingency = rehabBudget + rehabContingencyDollars;

  // Holding costs (excluding hard-money interest, which is computed
  // separately below since it scales with the loan amount, not the
  // property)
  const monthlyHoldingCarry =
    monthlyPropertyTax +
    monthlyInsurance +
    monthlyUtilities +
    monthlyOtherHolding;
  const holdingCostsTotal = monthlyHoldingCarry * holdMonths;

  // Hard-money breakdown
  const hardMoneyPoints = hardMoneyLoanAmount * (hardMoneyPointsPct / 100);
  const hardMoneyMonthlyInterest =
    hardMoneyLoanAmount * (hardMoneyInterestRatePct / 100 / 12);
  const hardMoneyTotalInterest = hardMoneyMonthlyInterest * holdMonths;
  const hardMoneyTotalCost =
    hardMoneyPoints + hardMoneyTotalInterest + hardMoneyOtherFees;

  const totalAllInBasis =
    purchasePrice +
    acquisitionClosingCosts +
    rehabWithContingency +
    holdingCostsTotal +
    hardMoneyTotalCost;

  // --- Sale side ---------------------------------------------------------
  const saleClosingCosts = arv * (saleClosingCostsPct / 100);
  const concessions = arv * (concessionsPct / 100);
  const saleSideCosts = saleClosingCosts + concessions;

  // Net sale proceeds = ARV - sale costs - hard-money loan payoff
  const netSaleProceeds = arv - saleSideCosts - hardMoneyLoanAmount;

  // --- Cash invested -----------------------------------------------------
  // Cash invested = total all-in basis - hard-money loan amount
  // (because the loan portion is paid back at sale, not from the user's pocket)
  const totalCashInvested = totalAllInBasis - hardMoneyLoanAmount;

  // --- Net profit + ROI --------------------------------------------------
  const netProfit = netSaleProceeds - totalCashInvested;

  const roiOnCashInvestedPct =
    totalCashInvested === 0 ? 0 : (netProfit / totalCashInvested) * 100;

  // Annualized ROI: (1 + roi)^(12/months) - 1
  const annualizedRoiPct =
    totalCashInvested === 0
      ? 0
      : (Math.pow(1 + netProfit / totalCashInvested, 12 / holdMonths) - 1) *
        100;

  const netProfitToArvPct = arv === 0 ? 0 : (netProfit / arv) * 100;

  // --- 70%-rule benchmark -----------------------------------------------
  const seventyPercentRuleMAO = arv * 0.70 - rehabBudget;
  const meets70PercentRule = purchasePrice <= seventyPercentRuleMAO;

  // --- Hard-money detail breakdown --------------------------------------
  let hardMoneyBreakdown: FixAndFlipROIResult["hardMoneyBreakdown"];
  if (hardMoneyLoanAmount > 0) {
    // Effective annualized APR =
    //   total cost / loan amount × (12 / months) × 100
    const effectiveAPR =
      hardMoneyLoanAmount === 0
        ? 0
        : (hardMoneyTotalCost / hardMoneyLoanAmount) * (12 / holdMonths) * 100;
    hardMoneyBreakdown = {
      points: round0(hardMoneyPoints),
      totalInterest: round0(hardMoneyTotalInterest),
      otherFees: round0(hardMoneyOtherFees),
      totalCost: round0(hardMoneyTotalCost),
      effectiveAnnualizedAPRPct: round4(effectiveAPR),
    };
  }

  // --- Commentary --------------------------------------------------------
  let commentary: string;
  if (netProfit < 0) {
    commentary = `Deal projects a NET LOSS of ${formatUsd(Math.abs(netProfit))} at these inputs. The all-in basis ${formatUsd(totalAllInBasis)} exceeds the projected net sale proceeds ${formatUsd(netSaleProceeds)}. Re-underwrite the ARV (most common error) or pull back on rehab scope.`;
  } else if (annualizedRoiPct < 20) {
    commentary = `Annualized ROI of ${annualizedRoiPct.toFixed(1)}% is below the operator-grade benchmark for fix-and-flip (25-40% target). The deal works on paper but the risk-adjusted return doesn't justify active execution vs passive rental returns. Consider whether ARV is conservative enough.`;
  } else if (annualizedRoiPct >= 50 && annualizedRoiPct < 100) {
    commentary = `Annualized ROI of ${annualizedRoiPct.toFixed(1)}% sits in the operator-grade fix-and-flip range. Net-profit-to-ARV at ${netProfitToArvPct.toFixed(1)}% (target 12-18%). Validate the ARV against an appraiser-grade comp set + stress-test rehab +20% and timeline +60 days.`;
  } else if (annualizedRoiPct >= 100) {
    commentary = `Annualized ROI of ${annualizedRoiPct.toFixed(1)}% is in the high range — verify all inputs are conservative. Most outsized-ROI deals on paper turn out to have an over-stated ARV (the most common failure mode) or under-stated rehab/holding costs. Re-validate before committing capital.`;
  } else {
    commentary = `Annualized ROI of ${annualizedRoiPct.toFixed(1)}% is reasonable but unspectacular. The 70%-rule MAO at ${formatUsd(seventyPercentRuleMAO)} ${meets70PercentRule ? "agrees" : "disagrees"} with the user's purchase price ${formatUsd(purchasePrice)}.`;
  }

  return {
    totalAllInBasis: round0(totalAllInBasis),
    components: {
      purchasePrice: round0(purchasePrice),
      acquisitionClosingCosts: round0(acquisitionClosingCosts),
      rehabWithContingency: round0(rehabWithContingency),
      holdingCostsTotal: round0(holdingCostsTotal),
      hardMoneyTotalCost: round0(hardMoneyTotalCost),
    },
    saleSideCosts: round0(saleSideCosts),
    netSaleProceeds: round0(netSaleProceeds),
    netProfit: round0(netProfit),
    totalCashInvested: round0(totalCashInvested),
    roiOnCashInvestedPct: round4(roiOnCashInvestedPct),
    annualizedRoiPct: round4(annualizedRoiPct),
    netProfitToArvPct: round4(netProfitToArvPct),
    seventyPercentRuleMAO: round0(seventyPercentRuleMAO),
    meets70PercentRule,
    hardMoneyBreakdown,
    commentary,
  };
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
