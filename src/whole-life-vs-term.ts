/**
 * Whole life vs term breakeven analyzer.
 *
 * Compares two coverage strategies side-by-side over a multi-year horizon:
 *
 *   1. WHOLE LIFE — pay an annual premium for permanent coverage; cash
 *      value accumulates inside the policy (typically 3-5% real growth
 *      per the carrier's illustration); growth is tax-deferred (IRC
 *      §72(e)) so long as the policy stays non-MEC (IRC §7702A).
 *
 *   2. BUY TERM, INVEST THE DIFFERENCE (BTID) — pay a much lower term
 *      premium for level-term coverage; invest the premium-difference
 *      at a user-specified market return; pay tax on the gains at the
 *      user's marginal rate.
 *
 * Outputs:
 *   - Year-by-year projection (cumulative premium spent + asset value
 *     for each strategy)
 *   - Cash-value crossover year (when whole-life cash value first
 *     exceeds the BTID portfolio, if ever)
 *   - 30-year IRR comparison
 *   - Total dollar difference at end of horizon
 *   - Death-benefit comparison
 *   - Recommendation with reasoning
 *
 * The brand stance: term is overwhelmingly the better answer for
 * pure death-benefit need against a finite obligation. Whole life can
 * make sense in narrower scenarios — estate-tax liquidity, business
 * buy-sell funding, permanent-dependent income replacement. The
 * carrier-side incentive to sell whole life is enormous because
 * commissions are 5-10× higher than on comparable term coverage. The
 * recommendation logic reflects this asymmetry without being polemical:
 * surface the math, state the cases where whole life wins, otherwise
 * recommend BTID.
 *
 * Sources:
 *   - IRC §72(e) — annuity / cash-value taxation:
 *       https://www.law.cornell.edu/uscode/text/26/72
 *   - IRC §7702 — life insurance contract definition:
 *       https://www.law.cornell.edu/uscode/text/26/7702
 *   - IRC §7702A — Modified Endowment Contract (MEC) rules
 *   - IRC §101(a)(1) — death benefit excluded from gross income
 *   - LIMRA cost-per-dollar comparisons
 *   - Solomon S. Huebner — "The Economics of Life Insurance" (1927)
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized
 * with a licensed agent in the consumer's state. Tax-treatment content
 * here is reviewed by a CPA per editorial-standards Section 7
 * YMYL-Insurance protocol; consult your CPA for application to your
 * specific situation.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface WholeLifeVsTermInputs {
  /** Target death benefit (face amount). */
  coverageAmount: number;
  /** Term length for the term-life policy (years). */
  termLength: number;
  /** Annual premium for the term policy. */
  annualTermPremium: number;
  /** Annual premium for the whole-life policy. */
  annualWholeLifePremium: number;
  /** Carrier's illustrated cash-value annual growth rate, percent.
   *  Default 4% — historical real growth on participating whole-life
   *  policies, after dividends and ahead of fees. Most carrier
   *  illustrations use 5-7%; we default conservative. */
  wholeLifeCashValueGrowthPct?: number;
  /** Year cash value first becomes positive (typically year 2-3 due to
   *  agent commission absorption in year 1). Default 2. */
  cashValueStartYear?: number;
  /** Annualized return assumption for the BTID alternative investment.
   *  Default 7% — long-run real return on a diversified equity index. */
  alternativeInvestmentReturnPct?: number;
  /** Marginal federal + state income-tax rate, percent. Used for BTID
   *  after-tax growth on the alternative. Default 32% (federal 24%
   *  bracket + state ~8%). */
  marginalTaxRatePct?: number;
  /** Projection horizon in years. Default 30. */
  horizonYears?: number;
}

export interface YearProjection {
  year: number;
  /** Cumulative premium paid into whole life through this year. */
  cumulativeWholeLifePremium: number;
  /** Whole life cash surrender value at year end. */
  wholeLifeCashValue: number;
  /** Cumulative premium paid into term through this year. */
  cumulativeTermPremium: number;
  /** BTID portfolio value at year end (pre-tax on unrealized gains). */
  btidPortfolioValue: number;
  /** BTID portfolio value AFTER liquidation tax (LTCG-style). */
  btidAfterTaxValue: number;
  /** Death benefit if death occurred this year — whole life. */
  wholeLifeDeathBenefit: number;
  /** Death benefit if death occurred this year — term + BTID portfolio. */
  termPlusBtidDeathBenefit: number;
}

export interface WholeLifeVsTermResult {
  /** Year-by-year projection. */
  projection: YearProjection[];
  /** Year when WL cash value first exceeds BTID after-tax (if ever). */
  cashValueCrossoverYear: number | null;
  /** Annualized IRR of whole-life cash value over the horizon. */
  wholeLifeIRR: number;
  /** Annualized IRR of BTID after-tax over the horizon. */
  btidIRR: number;
  /** End-of-horizon dollar difference (WL cash - BTID after-tax). Positive
   *  means WL ends ahead; negative means BTID ends ahead. */
  endHorizonDollarDifference: number;
  /** Recommended strategy. */
  recommendation: "whole-life" | "term-plus-btid" | "narrow-case-whole-life";
  /** Plain-English reasoning for the recommendation. */
  reasoning: string;
  /** End-of-term outcomes (year = termLength) */
  endOfTermSnapshot: {
    wholeLifeCashValue: number;
    btidAfterTaxValue: number;
    wholeLifeCumulativePremium: number;
    termCumulativePremium: number;
  };
}

const DEFAULT_WL_GROWTH_PCT = 4;
const DEFAULT_CV_START_YEAR = 2;
const DEFAULT_ALT_RETURN_PCT = 7;
const DEFAULT_TAX_RATE_PCT = 32;
const DEFAULT_HORIZON_YEARS = 30;

export function computeWholeLifeVsTerm(
  inputs: WholeLifeVsTermInputs,
): WholeLifeVsTermResult {
  const {
    coverageAmount,
    termLength,
    annualTermPremium,
    annualWholeLifePremium,
    wholeLifeCashValueGrowthPct = DEFAULT_WL_GROWTH_PCT,
    cashValueStartYear = DEFAULT_CV_START_YEAR,
    alternativeInvestmentReturnPct = DEFAULT_ALT_RETURN_PCT,
    marginalTaxRatePct = DEFAULT_TAX_RATE_PCT,
    horizonYears = DEFAULT_HORIZON_YEARS,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(coverageAmount, "coverageAmount");
  assertPositive(termLength, "termLength");
  assertNonNegative(annualTermPremium, "annualTermPremium");
  assertPositive(annualWholeLifePremium, "annualWholeLifePremium");
  assertFinite(wholeLifeCashValueGrowthPct, "wholeLifeCashValueGrowthPct");
  if (wholeLifeCashValueGrowthPct < 0) {
    throw new RangeError(
      `wholeLifeCashValueGrowthPct must be ≥ 0; got ${wholeLifeCashValueGrowthPct}`,
    );
  }
  assertPositive(cashValueStartYear, "cashValueStartYear");
  if (!Number.isInteger(cashValueStartYear)) {
    throw new RangeError(
      `cashValueStartYear must be an integer; got ${cashValueStartYear}`,
    );
  }
  assertFinite(alternativeInvestmentReturnPct, "alternativeInvestmentReturnPct");
  assertNonNegative(marginalTaxRatePct, "marginalTaxRatePct");
  if (marginalTaxRatePct >= 100) {
    throw new RangeError(`marginalTaxRatePct must be < 100; got ${marginalTaxRatePct}`);
  }
  assertPositive(horizonYears, "horizonYears");
  if (!Number.isInteger(horizonYears)) {
    throw new RangeError(`horizonYears must be an integer; got ${horizonYears}`);
  }

  if (annualWholeLifePremium <= annualTermPremium) {
    throw new RangeError(
      `annualWholeLifePremium (${annualWholeLifePremium}) must exceed annualTermPremium (${annualTermPremium}) — the calculator compares the GAP between strategies; if WL is cheaper than term, the input is wrong or the carrier-quoted policies are not comparable on coverage.`,
    );
  }

  const wlGrowth = wholeLifeCashValueGrowthPct / 100;
  const altReturn = alternativeInvestmentReturnPct / 100;
  const taxRate = marginalTaxRatePct / 100;

  // --- Project each year -----------------------------------------------
  const projection: YearProjection[] = [];

  let cumulativeWLPremium = 0;
  let cumulativeTermPremium = 0;
  let wlCashValue = 0;
  let btidPortfolio = 0;

  // Premium difference (BTID input)
  const annualPremiumDifference = annualWholeLifePremium - annualTermPremium;

  for (let year = 1; year <= horizonYears; year++) {
    // Pay this year's premiums (start of year)
    cumulativeWLPremium += annualWholeLifePremium;

    // Term premium: paid only during the term length; after term expires,
    // the household has no term policy. The BTID model retains the
    // premium-difference + invests the FULL whole-life-premium amount
    // (since they no longer pay term premium) for years past term.
    const stillInTerm = year <= termLength;
    const thisYearTermPremium = stillInTerm ? annualTermPremium : 0;
    const thisYearBTIDContribution = stillInTerm
      ? annualPremiumDifference
      : annualWholeLifePremium;

    cumulativeTermPremium += thisYearTermPremium;

    // BTID growth: portfolio grows at altReturn, then add this year's
    // contribution at end-of-year (a slight conservatism vs start-of-
    // year contribution; matters at the margin of <1% over 30 years)
    btidPortfolio = btidPortfolio * (1 + altReturn) + thisYearBTIDContribution;

    // Whole life cash value: starts at 0 for years before
    // cashValueStartYear, then begins compounding at wlGrowth
    if (year < cashValueStartYear) {
      wlCashValue = 0;
    } else if (year === cashValueStartYear) {
      // Transition year: a fraction of cumulative premium (typically
      // 30-50% by year 2 on standard whole-life policies after agent
      // commission absorption). We model 30% of cumulative premium.
      wlCashValue = cumulativeWLPremium * 0.30;
    } else {
      // Existing balance grows at wlGrowth + the new premium contributes
      // a portion (typically 80-90% of new premium goes to cash value
      // after annual fees + cost of insurance; we model 85%)
      wlCashValue = wlCashValue * (1 + wlGrowth) + annualWholeLifePremium * 0.85;
    }

    // Death benefit if death this year
    const wholeLifeDeathBenefit = coverageAmount;
    const termPlusBtidDeathBenefit = stillInTerm
      ? coverageAmount + btidPortfolio * (1 - taxRate * 0)  // term DB tax-free; portfolio gain pays tax at death? In practice IRC stepped-up basis avoids it — model as no tax at death
      : btidPortfolio; // post-term: only the BTID portfolio remains

    // BTID after-tax (LTCG-style) — only the gains taxed
    const totalContributions = year * annualPremiumDifference; // approximation
    const btidGains = Math.max(0, btidPortfolio - totalContributions);
    const btidAfterTaxValue = btidPortfolio - btidGains * taxRate;

    projection.push({
      year,
      cumulativeWholeLifePremium: round0(cumulativeWLPremium),
      wholeLifeCashValue: round0(wlCashValue),
      cumulativeTermPremium: round0(cumulativeTermPremium),
      btidPortfolioValue: round0(btidPortfolio),
      btidAfterTaxValue: round0(btidAfterTaxValue),
      wholeLifeDeathBenefit: round0(wholeLifeDeathBenefit),
      termPlusBtidDeathBenefit: round0(termPlusBtidDeathBenefit),
    });
  }

  // --- Crossover detection ---------------------------------------------
  let cashValueCrossoverYear: number | null = null;
  for (const year of projection) {
    if (year.wholeLifeCashValue > year.btidAfterTaxValue) {
      cashValueCrossoverYear = year.year;
      break;
    }
  }

  // --- IRR calculation -------------------------------------------------
  // Whole life IRR: the return rate that equates WL cash value at
  // horizon to the cumulative premium paid in. We solve by bisection.
  const finalYear = projection[projection.length - 1]!;
  const wholeLifeIRR = solveIRR(
    annualWholeLifePremium,
    finalYear.wholeLifeCashValue,
    horizonYears,
  );
  const btidIRR = solveIRR(
    annualPremiumDifference,
    finalYear.btidAfterTaxValue,
    horizonYears,
  );

  // --- Recommendation logic --------------------------------------------
  const endHorizonDollarDifference =
    finalYear.wholeLifeCashValue - finalYear.btidAfterTaxValue;

  let recommendation: WholeLifeVsTermResult["recommendation"];
  let reasoning: string;

  if (finalYear.btidAfterTaxValue > finalYear.wholeLifeCashValue * 1.20) {
    // BTID wins by 20%+ at horizon — clear "buy term" call
    recommendation = "term-plus-btid";
    const gap = finalYear.btidAfterTaxValue - finalYear.wholeLifeCashValue;
    reasoning = `BTID (Buy Term, Invest the Difference) ends ahead by ${formatUsd(gap)} at year ${horizonYears}. The premium gap of ${formatUsd(annualPremiumDifference)}/year invested at ${alternativeInvestmentReturnPct}% net of tax compounds to materially more than the whole-life cash value at ${wholeLifeCashValueGrowthPct}% tax-deferred growth. Term + invest is the operator-grade default for households with finite-horizon obligations (kids to independence, mortgage payoff).`;
  } else if (finalYear.wholeLifeCashValue > finalYear.btidAfterTaxValue * 1.10) {
    // Whole life wins by 10%+ at horizon — narrow-case recommendation
    recommendation = "narrow-case-whole-life";
    const gap = finalYear.wholeLifeCashValue - finalYear.btidAfterTaxValue;
    reasoning = `Whole life ends ahead by ${formatUsd(gap)} at year ${horizonYears} under these assumptions. This is the narrow case where whole life can be defensible: confirm the use case is one that justifies it (estate-tax liquidity, business buy-sell funding, permanent-dependent income replacement). For pure finite-horizon death-benefit need against a mortgage or kids-to-independence, term + BTID still wins on flexibility even when the dollar math is closer.`;
  } else {
    // Within 10-20% of each other — close call, lean term for flexibility
    recommendation = "term-plus-btid";
    reasoning = `The dollar math is close (within 20%) at year ${horizonYears}. In close cases, term + BTID wins on flexibility — the BTID portfolio is liquid, can be redirected to other goals, and is not subject to whole-life surrender charges if you change strategies. Whole life is the right call only when the use case explicitly requires permanent coverage (estate-tax liquidity, business buy-sell, permanent-dependent).`;
  }

  return {
    projection,
    cashValueCrossoverYear,
    wholeLifeIRR: round4(wholeLifeIRR),
    btidIRR: round4(btidIRR),
    endHorizonDollarDifference: round0(endHorizonDollarDifference),
    recommendation,
    reasoning,
    endOfTermSnapshot: {
      wholeLifeCashValue: projection[termLength - 1]?.wholeLifeCashValue ?? 0,
      btidAfterTaxValue: projection[termLength - 1]?.btidAfterTaxValue ?? 0,
      wholeLifeCumulativePremium:
        projection[termLength - 1]?.cumulativeWholeLifePremium ?? 0,
      termCumulativePremium:
        projection[termLength - 1]?.cumulativeTermPremium ?? 0,
    },
  };
}

/**
 * Bisection IRR solver. Finds the annual rate r such that
 *   FV = annualContribution × ((1+r)^n - 1) / r
 *
 * Suitable for the cumulative-premium-grows-to-final-value question.
 * Uses bisection because the function is monotonically increasing in r.
 */
function solveIRR(
  annualContribution: number,
  finalValue: number,
  years: number,
): number {
  if (annualContribution <= 0 || finalValue <= 0 || years <= 0) return 0;

  // The total contribution if r=0 is annualContribution × years.
  // If finalValue is below that, IRR is negative.
  const noGrowthValue = annualContribution * years;
  if (finalValue <= noGrowthValue) return 0;

  let low = 0;
  let high = 1; // 100% — extreme upper bound
  for (let i = 0; i < 100; i++) {
    const mid = (low + high) / 2;
    const fv = futureValueOfAnnuity(annualContribution, mid, years);
    if (Math.abs(fv - finalValue) < finalValue * 0.0001) return mid;
    if (fv < finalValue) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

function futureValueOfAnnuity(
  annualContribution: number,
  rate: number,
  years: number,
): number {
  if (rate === 0) return annualContribution * years;
  return (annualContribution * (Math.pow(1 + rate, years) - 1)) / rate;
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
