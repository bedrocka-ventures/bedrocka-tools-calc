/**
 * Term life insurance coverage-need calculator.
 *
 * Computes coverage need using the three industry-standard methods side-by-side:
 *
 *   1. DIME — Debt + Income (× replacement years) + Mortgage + Education.
 *      Industry rule of thumb used widely in financial planning. We surface
 *      both the raw DIME number and DIME-net-of-existing-assets so the
 *      consumer sees both the gross obligation total and the marginal
 *      coverage gap.
 *
 *   2. Income multiplier — annualIncome × multiplier (default 10×). LIMRA
 *      industry research consistently lands on 10–12× for primary breadwinners
 *      with dependents. Useful sanity-check; weak primary methodology because
 *      it ignores debt structure and existing wealth.
 *
 *   3. Human Life Value (HLV) — present value of expected future earnings
 *      net of self-consumption, formalized by Solomon S. Huebner in
 *      "The Economics of Life Insurance" (1927). The most economically
 *      rigorous of the three; produces the highest face amounts for younger
 *      high-earners with long earnings horizons.
 *
 * Sources:
 *   - IRC §101 (death benefit tax exclusion):
 *       https://www.law.cornell.edu/uscode/text/26/101
 *   - IRC §2042 (estate tax inclusion):
 *       https://www.law.cornell.edu/uscode/text/26/2042
 *   - LIMRA / ACLI industry research on ownership and average face amounts.
 *   - Huebner, S.S., "The Economics of Life Insurance" (1927).
 *
 * The recommended-amount logic uses the higher of (DIME-net-of-assets) and
 * (HLV-net-of-assets-and-spouse-PV), with a non-negative floor. The 10×
 * income value is surfaced as a sanity check, not as the recommendation.
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized with
 * a licensed agent in the consumer's state.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface TermLifeCoverageInputs {
  /** Annual gross income of the insured. */
  annualIncome: number;
  /** Years of income replacement to fund (used by DIME). Typical default: 10. */
  replacementYears: number;
  /** Non-mortgage debt (credit cards, student loans, auto loans, personal loans). */
  debt: number;
  /** Outstanding mortgage principal (excluded from DIME's "Debt" component). */
  mortgage: number;
  /** Education funding goal per dependent child. */
  educationFundingPerChild: number;
  /** Number of dependent children to fund education for. */
  numChildren: number;
  /** Existing liquid + retirement assets; reduces marginal coverage need. */
  existingAssets: number;
  /** Surviving spouse's annual earnings capacity. Reduces HLV-based coverage need
   *  via present-value subtraction. Default 0 (single-earner households). */
  survivingSpouseAnnualIncome?: number;
  /** Real (inflation-adjusted) discount rate, percent. Default 4%. */
  realDiscountRatePct?: number;
  /** Remaining working years to insure. Default 30. */
  remainingWorkingYears?: number;
  /** Self-consumption rate, percent. The share of income the insured would have
   *  personally consumed. Default 30% (industry-standard for households with
   *  dependents). */
  selfConsumptionRatePct?: number;
  /** Income multiplier value. Default 10. */
  incomeMultiplier?: number;
}

export interface TermLifeCoverageResult {
  /** DIME total (gross — does not subtract assets). */
  dime: number;
  /** DIME minus existing assets, floored at 0. The marginal coverage gap. */
  dimeNetOfAssets: number;
  /** annualIncome × incomeMultiplier (default 10×). */
  incomeMultiplierAmount: number;
  /** Human Life Value (gross — does not subtract assets or spouse PV). */
  humanLifeValue: number;
  /** HLV minus existing assets minus spouse-earnings PV, floored at 0. */
  humanLifeValueNetOfNeed: number;
  /** Recommended coverage figure (operator-grade default — see module docs). */
  recommendedAmount: number;
  /** Plain-English explanation of why this number was recommended. */
  recommendedReasoning: string;
  /** Spread between methods: (max - min) / mean, expressed as a fraction. */
  spreadFraction: number;
  /** DIME components broken out for transparency. */
  components: {
    debt: number;
    incomeReplacement: number;
    mortgage: number;
    education: number;
  };
  /** HLV computation details for sensitivity panel + show-the-math accordion. */
  hlvDetails: {
    realDiscountRatePct: number;
    remainingWorkingYears: number;
    selfConsumptionRatePct: number;
    annualReplacementIncome: number;
    survivingSpousePresentValue: number;
  };
}

const DEFAULT_DISCOUNT_RATE_PCT = 4;
const DEFAULT_REMAINING_WORKING_YEARS = 30;
const DEFAULT_SELF_CONSUMPTION_PCT = 30;
const DEFAULT_INCOME_MULTIPLIER = 10;

export function computeTermLifeCoverageNeed(
  inputs: TermLifeCoverageInputs,
): TermLifeCoverageResult {
  const {
    annualIncome,
    replacementYears,
    debt,
    mortgage,
    educationFundingPerChild,
    numChildren,
    existingAssets,
    survivingSpouseAnnualIncome = 0,
    realDiscountRatePct = DEFAULT_DISCOUNT_RATE_PCT,
    remainingWorkingYears = DEFAULT_REMAINING_WORKING_YEARS,
    selfConsumptionRatePct = DEFAULT_SELF_CONSUMPTION_PCT,
    incomeMultiplier = DEFAULT_INCOME_MULTIPLIER,
  } = inputs;

  assertNonNegative(annualIncome, "annualIncome");
  assertPositive(replacementYears, "replacementYears");
  assertNonNegative(debt, "debt");
  assertNonNegative(mortgage, "mortgage");
  assertNonNegative(educationFundingPerChild, "educationFundingPerChild");
  assertNonNegative(numChildren, "numChildren");
  if (!Number.isInteger(numChildren)) {
    throw new RangeError(`numChildren must be an integer; got ${numChildren}`);
  }
  assertNonNegative(existingAssets, "existingAssets");
  assertNonNegative(survivingSpouseAnnualIncome, "survivingSpouseAnnualIncome");
  assertFinite(realDiscountRatePct, "realDiscountRatePct");
  if (realDiscountRatePct <= -100) {
    throw new RangeError(
      `realDiscountRatePct must be > -100; got ${realDiscountRatePct}`,
    );
  }
  assertPositive(remainingWorkingYears, "remainingWorkingYears");
  assertNonNegative(selfConsumptionRatePct, "selfConsumptionRatePct");
  if (selfConsumptionRatePct >= 100) {
    throw new RangeError(
      `selfConsumptionRatePct must be < 100; got ${selfConsumptionRatePct}`,
    );
  }
  assertPositive(incomeMultiplier, "incomeMultiplier");

  // --- DIME ---------------------------------------------------------------
  const incomeReplacement = annualIncome * replacementYears;
  const education = educationFundingPerChild * numChildren;
  const dime = debt + incomeReplacement + mortgage + education;
  const dimeNetOfAssets = Math.max(0, dime - existingAssets);

  // --- Income multiplier --------------------------------------------------
  const incomeMultiplierAmount = annualIncome * incomeMultiplier;

  // --- Human Life Value ---------------------------------------------------
  // PV of an annuity-immediate with constant cash flow C:
  //   PV = C × (1 − (1 + r)^−n) / r
  //
  // For r = 0 this reduces to PV = C × n (no discounting).
  // We compute the insured's HLV (income net of self-consumption) and
  // separately compute the surviving spouse's earnings PV (which reduces
  // the marginal need). Both are over the same horizon — `remainingWorkingYears`.
  const r = realDiscountRatePct / 100;
  const selfConsumption = selfConsumptionRatePct / 100;
  const annualReplacementIncome = annualIncome * (1 - selfConsumption);
  const humanLifeValue = presentValueOfAnnuity(
    annualReplacementIncome,
    r,
    remainingWorkingYears,
  );
  const survivingSpousePresentValue = presentValueOfAnnuity(
    survivingSpouseAnnualIncome,
    r,
    remainingWorkingYears,
  );
  const humanLifeValueNetOfNeed = Math.max(
    0,
    humanLifeValue - existingAssets - survivingSpousePresentValue,
  );

  // --- Recommendation logic ----------------------------------------------
  // Operator-grade default: the higher of (DIME-net) and (HLV-net), with a
  // non-negative floor. This matches the "use the figure your survivors can
  // actually use" framing on the explainer page.
  let recommendedAmount: number;
  let recommendedReasoning: string;
  if (dimeNetOfAssets === 0 && humanLifeValueNetOfNeed === 0) {
    recommendedAmount = 0;
    recommendedReasoning =
      "Existing assets cover both the DIME marginal gap and the HLV-based earnings need. Many households still purchase a small term policy to cover the surviving spouse's transitional period (12–24 months of expense flexibility); review with a licensed agent.";
  } else if (humanLifeValueNetOfNeed >= dimeNetOfAssets) {
    recommendedAmount = humanLifeValueNetOfNeed;
    recommendedReasoning = `HLV-based recommendation: present value of ${formatPct(annualReplacementIncome / annualIncome * 100)} of income over ${remainingWorkingYears} years at a ${realDiscountRatePct}% real discount rate, net of existing assets and surviving-spouse earnings PV. HLV exceeds DIME-net here because the insured's earnings horizon is long relative to the explicit DIME obligations.`;
  } else {
    recommendedAmount = dimeNetOfAssets;
    recommendedReasoning = `DIME-net recommendation: explicit obligations (debt + ${replacementYears} years of income replacement + mortgage + education funding) net of existing assets exceed the HLV figure. This typically happens when the insured is closer to the end of working years or carries unusually large debt or mortgage relative to income.`;
  }

  // --- Spread (sanity check) ---------------------------------------------
  // Spread across the three methods: (max - min) / mean. A wide spread is a
  // signal to the consumer to dig into why methods disagree.
  const trio = [dimeNetOfAssets, incomeMultiplierAmount, humanLifeValueNetOfNeed];
  const max = Math.max(...trio);
  const min = Math.min(...trio);
  const mean = (trio[0]! + trio[1]! + trio[2]!) / 3;
  const spreadFraction = mean === 0 ? 0 : (max - min) / mean;

  return {
    dime: round0(dime),
    dimeNetOfAssets: round0(dimeNetOfAssets),
    incomeMultiplierAmount: round0(incomeMultiplierAmount),
    humanLifeValue: round0(humanLifeValue),
    humanLifeValueNetOfNeed: round0(humanLifeValueNetOfNeed),
    recommendedAmount: round0(recommendedAmount),
    recommendedReasoning,
    spreadFraction: round4(spreadFraction),
    components: {
      debt: round0(debt),
      incomeReplacement: round0(incomeReplacement),
      mortgage: round0(mortgage),
      education: round0(education),
    },
    hlvDetails: {
      realDiscountRatePct,
      remainingWorkingYears,
      selfConsumptionRatePct,
      annualReplacementIncome: round0(annualReplacementIncome),
      survivingSpousePresentValue: round0(survivingSpousePresentValue),
    },
  };
}

/**
 * Present value of an ordinary annuity (annuity-immediate) with constant
 * cash flow `cashflow` per period for `periods` periods, discounted at
 * periodic rate `rate`.
 *
 *   PV = C × (1 − (1 + r)^−n) / r       for r ≠ 0
 *   PV = C × n                          for r = 0
 *
 * Exported for the show-the-math accordion + Vitest.
 */
export function presentValueOfAnnuity(
  cashflow: number,
  rate: number,
  periods: number,
): number {
  if (cashflow === 0) return 0;
  if (periods <= 0) return 0;
  if (rate === 0) return cashflow * periods;
  return cashflow * (1 - Math.pow(1 + rate, -periods)) / rate;
}

function formatPct(n: number): string {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

function round0(n: number): number {
  return Math.round(n);
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
