/**
 * Marketplace health-plan cost COMPARATOR (pure arithmetic).
 *
 * ⚠️ DELIBERATE DESIGN CONSTRAINT — this calculator does NOT reproduce the
 * IRC §36B applicable-percentage table and does NOT compute the Premium Tax
 * Credit (PTC) from income / Federal Poverty Level. That table changed for
 * the 2026 plan year (the ARPA/IRA enhanced subsidies expired at the end of
 * 2025, and households above 400% FPL no longer qualify), and reproducing a
 * stale subsidy table risks YMYL misinformation.
 *
 * Instead, the user enters the NET monthly premium they already see on
 * HealthCare.gov (i.e. AFTER whatever subsidy applies to them) for two plans,
 * plus each plan's cost-sharing terms, and this module computes total annual
 * cost at three usage (annual-claims) levels. The subsidy / PTC is an
 * OPTIONAL informational input (`monthlyPTC`) used only to surface the dollar
 * value of the subsidy — it is NEVER used to compute the net premium, because
 * the premium the user enters is already net.
 *
 * The math is the ACA out-of-pocket cost stack for a single plan:
 *
 *   cost share for a claims level C, deductible D, coinsurance rate K:
 *     C ≤ D            → member pays C            (still inside the deductible)
 *     C >  D           → member pays D + K·(C − D)  (deductible, then coinsurance)
 *
 *   total OOP = min( oopMax, costShare + annualRoutineCopays )
 *     — per the ACA, in-network cost sharing (including fixed routine co-pays)
 *       counts toward the annual out-of-pocket maximum, so the member never
 *       pays more than oopMax in covered in-network cost sharing in a year.
 *
 *   total annual cost = monthlyNetPremium × 12 + total OOP
 *
 * This is a side-by-side comparison the user asked for — it states which plan
 * is cheaper at each usage level and the claims level at which the two plans
 * cross over. It makes NO carrier / plan PICK beyond that arithmetic, and it
 * explicitly defers plan SELECTION (network match, formulary, quality rating)
 * to a licensed broker.
 *
 * Sources (cost-sharing structure + OOP-max rule; NOT a subsidy table):
 *   - 45 CFR §156.130 — cost-sharing requirements / annual limitation on
 *     cost sharing (the in-network OOP maximum):
 *       https://www.law.cornell.edu/cfr/text/45/156.130
 *   - HealthCare.gov — glossary: deductible, coinsurance, copayment,
 *     out-of-pocket maximum; and the authoritative source for each user's
 *     own net premium after any Premium Tax Credit:
 *       https://www.healthcare.gov/glossary/out-of-pocket-maximum-limit/
 *   - CMS Marketplace plan resources:
 *       https://www.cms.gov/marketplace
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a licensed
 * insurance producer, broker, or agent. It produces math for a side-by-side
 * comparison; it does not recommend a plan or carrier. Plan selection — and
 * verifying your providers and prescriptions are covered — should be done with
 * a licensed health insurance broker, and your subsidy / eligibility figures
 * should be confirmed at HealthCare.gov.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface MarketplacePlanInput {
  /** Human label for the plan, e.g. "Plan A". */
  label: string;
  /**
   * Net monthly premium AFTER any subsidy, as shown to the user on
   * HealthCare.gov. We never re-derive this — it is already net.
   */
  monthlyNetPremium: number;
  /** Annual deductible ($). */
  deductible: number;
  /** Coinsurance rate (0–1): the share the member pays after the deductible. */
  coinsuranceRate: number;
  /** Annual out-of-pocket maximum ($; must be > 0). */
  oopMax: number;
  /** Fixed routine co-pays for the year ($); counts toward the OOP max. */
  annualRoutineCopays: number;
  /** Informational tag: whether the plan is HSA-eligible (IRC §223 HDHP). */
  isHSAEligible: boolean;
}

export interface MarketplaceComparatorInputs {
  planA: MarketplacePlanInput;
  planB: MarketplacePlanInput;
  /** Low annual-claims scenario ($). */
  lowAnnualClaims: number;
  /** Typical annual-claims scenario ($). */
  typicalAnnualClaims: number;
  /** High annual-claims scenario ($). */
  highAnnualClaims: number;
  /**
   * Optional monthly Premium Tax Credit ($). INFORMATIONAL ONLY — used to
   * surface the annual subsidy value. NOT used to compute net premium, since
   * the premium inputs are already net of subsidy.
   */
  monthlyPTC?: number;
}

/** A single usage scenario's per-plan cost outcome. */
export interface ScenarioCost {
  /** Member out-of-pocket for covered claims in this scenario ($). */
  oop: number;
  /** Total annual cost = annual premium + OOP ($). */
  totalAnnualCost: number;
}

export type CheaperPlan = "A" | "B" | "tie";

export interface MarketplaceComparatorResult {
  planA: {
    label: string;
    annualPremium: number;
    low: ScenarioCost;
    typical: ScenarioCost;
    high: ScenarioCost;
    isHSAEligible: boolean;
  };
  planB: {
    label: string;
    annualPremium: number;
    low: ScenarioCost;
    typical: ScenarioCost;
    high: ScenarioCost;
    isHSAEligible: boolean;
  };
  /** Which plan is cheaper on total annual cost at each usage level. */
  cheaperPlanByScenario: {
    low: CheaperPlan;
    typical: CheaperPlan;
    high: CheaperPlan;
  };
  /**
   * The annual-claims level at which the two plans' total annual cost is
   * equal, or `null` if they never cross in a sensible (>= 0) claims range or
   * the two total-cost curves are parallel. See `solveCrossover` for the
   * derivation.
   */
  crossoverClaims: number | null;
  /**
   * Plain-language summary stating which plan wins at TYPICAL usage and the
   * tradeoff. Makes NO plan/carrier PICK beyond the arithmetic comparison;
   * explicitly defers plan SELECTION to a licensed broker.
   */
  recommendation: string;
  /** Present only when `monthlyPTC` is provided: annual subsidy value note. */
  subsidyNote?: string;
}

/**
 * Member out-of-pocket for a single plan at a given annual-claims level.
 *
 *   cost share = claims ≤ deductible ? claims
 *                                    : deductible + coinsuranceRate · (claims − deductible)
 *   total OOP  = min( oopMax, cost share + annualRoutineCopays )
 *
 * (Per 45 CFR §156.130, in-network cost sharing — including the fixed routine
 *  co-pays — counts toward the annual out-of-pocket maximum.)
 */
export function computePlanOOP(plan: MarketplacePlanInput, claims: number): number {
  assertNonNegative(claims, "claims");
  const costShare =
    claims <= plan.deductible
      ? claims
      : plan.deductible + plan.coinsuranceRate * (claims - plan.deductible);
  const oop = Math.min(plan.oopMax, costShare + plan.annualRoutineCopays);
  return round2(oop);
}

/** Total annual cost for a plan = annual net premium + member OOP. */
export function computePlanTotalAnnual(plan: MarketplacePlanInput, claims: number): number {
  const annualPremium = plan.monthlyNetPremium * 12;
  return round2(annualPremium + computePlanOOP(plan, claims));
}

export function computeMarketplaceComparator(
  inputs: MarketplaceComparatorInputs,
): MarketplaceComparatorResult {
  const { planA, planB, lowAnnualClaims, typicalAnnualClaims, highAnnualClaims, monthlyPTC } =
    inputs;

  // --- Validation --------------------------------------------------------
  validatePlan(planA, "planA");
  validatePlan(planB, "planB");
  assertNonNegative(lowAnnualClaims, "lowAnnualClaims");
  assertNonNegative(typicalAnnualClaims, "typicalAnnualClaims");
  assertNonNegative(highAnnualClaims, "highAnnualClaims");
  if (monthlyPTC !== undefined) assertNonNegative(monthlyPTC, "monthlyPTC");

  const annualPremiumA = round2(planA.monthlyNetPremium * 12);
  const annualPremiumB = round2(planB.monthlyNetPremium * 12);

  const scenarioFor = (plan: MarketplacePlanInput, claims: number): ScenarioCost => ({
    oop: computePlanOOP(plan, claims),
    totalAnnualCost: computePlanTotalAnnual(plan, claims),
  });

  const a = {
    label: planA.label,
    annualPremium: annualPremiumA,
    low: scenarioFor(planA, lowAnnualClaims),
    typical: scenarioFor(planA, typicalAnnualClaims),
    high: scenarioFor(planA, highAnnualClaims),
    isHSAEligible: planA.isHSAEligible,
  };
  const b = {
    label: planB.label,
    annualPremium: annualPremiumB,
    low: scenarioFor(planB, lowAnnualClaims),
    typical: scenarioFor(planB, typicalAnnualClaims),
    high: scenarioFor(planB, highAnnualClaims),
    isHSAEligible: planB.isHSAEligible,
  };

  const cheaperPlanByScenario = {
    low: cheaper(a.low.totalAnnualCost, b.low.totalAnnualCost),
    typical: cheaper(a.typical.totalAnnualCost, b.typical.totalAnnualCost),
    high: cheaper(a.high.totalAnnualCost, b.high.totalAnnualCost),
  };

  const crossoverClaims = solveCrossover(planA, planB);

  const recommendation = buildRecommendation(a, b, cheaperPlanByScenario.typical, crossoverClaims);

  const result: MarketplaceComparatorResult = {
    planA: a,
    planB: b,
    cheaperPlanByScenario,
    crossoverClaims,
    recommendation,
  };

  if (monthlyPTC !== undefined) {
    const annualSubsidy = round2(monthlyPTC * 12);
    result.subsidyNote =
      `Informational: at ${formatUsd(monthlyPTC)}/month, your Premium Tax Credit is worth about ` +
      `${formatUsd(annualSubsidy)}/year. This is already reflected in the net premiums you entered ` +
      `(it is NOT added again). Confirm your current-year subsidy at HealthCare.gov.`;
  }

  return result;
}

// ---------- crossover derivation ----------------------------------------

/**
 * Solve for the annual-claims level C where the two plans' TOTAL annual cost
 * is equal: totalA(C) = totalB(C).
 *
 * Total cost for a plan is a continuous, piecewise-linear function of C:
 *
 *   total(C) = premium + copays               , for 0 ≤ C ≤ D
 *              premium + copays + K·(C − D)    , for D < C ≤ Cmax   (rising at slope K)
 *              premium + oopMax                , for C ≥ Cmax       (flat, OOP capped)
 *
 * where Cmax (the claims level at which OOP first hits oopMax) solves
 *   D + K·(Cmax − D) + copays = oopMax  →  Cmax = D + (oopMax − copays − D) / K.
 *
 * Because each total(C) is piecewise-linear with at most three pieces, the two
 * curves can only cross inside a region where BOTH are on a single linear
 * piece. We therefore collect the breakpoints (0, both deductibles, both
 * Cmax values), sort them, and on each sub-interval [lo, hi] both totals are
 * linear: total(C) = m·C + b. We solve m_A·C + b_A = m_B·C + b_B for C and
 * accept the first solution that lands inside its own sub-interval. Parallel
 * pieces (m_A == m_B) are skipped (no unique crossing on that piece). If no
 * sub-interval yields an in-range crossing, the curves never cross → null.
 *
 * This returns the SMALLEST non-negative crossover, which is the one a user
 * cares about ("below this much care, X is cheaper; above it, Y is").
 */
export function solveCrossover(
  planA: MarketplacePlanInput,
  planB: MarketplacePlanInput,
): number | null {
  const breakpoints = [0, planA.deductible, planB.deductible, capClaims(planA), capClaims(planB)]
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((x, y) => x - y);

  // De-dupe near-equal breakpoints to avoid degenerate zero-width intervals.
  const points: number[] = [];
  for (const p of breakpoints) {
    if (points.length === 0 || Math.abs(p - points[points.length - 1]!) > 1e-9) {
      points.push(p);
    }
  }

  for (let i = 0; i < points.length - 1; i++) {
    const lo = points[i]!;
    const hi = points[i + 1]!;
    // Evaluate each total's linear coefficients on this sub-interval using two
    // sample points (lo and hi); since the total is linear here, slope/intercept
    // are exact.
    const a0 = computePlanTotalAnnual(planA, lo);
    const a1 = computePlanTotalAnnual(planA, hi);
    const b0 = computePlanTotalAnnual(planB, lo);
    const b1 = computePlanTotalAnnual(planB, hi);
    const width = hi - lo;
    if (width <= 0) continue;
    const mA = (a1 - a0) / width;
    const mB = (b1 - b0) / width;
    const slopeDiff = mA - mB;
    if (Math.abs(slopeDiff) < 1e-12) continue; // parallel on this piece
    // a0 + mA·t = b0 + mB·t  →  t = (b0 − a0) / (mA − mB), where t = C − lo.
    const t = (b0 - a0) / slopeDiff;
    const c = lo + t;
    if (c >= lo - 1e-6 && c <= hi + 1e-6 && c >= 0) {
      return round2(Math.max(0, c));
    }
  }

  // Beyond the last breakpoint both curves are flat (premium + oopMax each), so
  // they are parallel and never cross unless already equal everywhere — which
  // the loop above would have caught. No in-range crossover.
  return null;
}

/**
 * Claims level at which a plan's member OOP first reaches its oopMax. Above
 * this, total cost is flat. Derived from
 *   D + K·(Cmax − D) + copays = oopMax.
 * If K is 0 (no coinsurance) OOP can only reach oopMax via copays/deductible;
 * we return +Infinity so it does not create a spurious finite breakpoint.
 */
function capClaims(plan: MarketplacePlanInput): number {
  const netCap = plan.oopMax - plan.annualRoutineCopays;
  if (netCap <= plan.deductible) {
    return Math.max(0, netCap);
  }
  if (plan.coinsuranceRate <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return plan.deductible + (netCap - plan.deductible) / plan.coinsuranceRate;
}

// ---------- helpers -----------------------------------------------------

function validatePlan(plan: MarketplacePlanInput, label: string): void {
  assertNonNegative(plan.monthlyNetPremium, `${label}.monthlyNetPremium`);
  assertNonNegative(plan.deductible, `${label}.deductible`);
  assertNonNegative(plan.annualRoutineCopays, `${label}.annualRoutineCopays`);
  assertPositive(plan.oopMax, `${label}.oopMax`);
  if (
    typeof plan.coinsuranceRate !== "number" ||
    Number.isNaN(plan.coinsuranceRate) ||
    !Number.isFinite(plan.coinsuranceRate)
  ) {
    throw new TypeError(
      `${label}.coinsuranceRate must be a finite number; got ${String(plan.coinsuranceRate)}`,
    );
  }
  if (plan.coinsuranceRate < 0 || plan.coinsuranceRate > 1) {
    throw new RangeError(
      `${label}.coinsuranceRate must be between 0 and 1; got ${plan.coinsuranceRate}`,
    );
  }
}

function cheaper(totalA: number, totalB: number): CheaperPlan {
  // Compare at cent precision; equal-to-the-cent is a tie.
  const a = Math.round(totalA * 100);
  const b = Math.round(totalB * 100);
  if (a < b) return "A";
  if (b < a) return "B";
  return "tie";
}

function buildRecommendation(
  a: MarketplaceComparatorResult["planA"],
  b: MarketplaceComparatorResult["planB"],
  typicalWinner: CheaperPlan,
  crossoverClaims: number | null,
): string {
  const winnerLabel = typicalWinner === "A" ? a.label : typicalWinner === "B" ? b.label : null;
  const loser = typicalWinner === "A" ? b : typicalWinner === "B" ? a : null;
  const winner = typicalWinner === "A" ? a : typicalWinner === "B" ? b : null;

  const tail =
    "This is an arithmetic comparison of total annual cost only — premium plus expected " +
    "out-of-pocket. It is NOT a recommendation of which plan to buy: network match to your " +
    "doctors, drug-formulary coverage, and plan quality ratings are not modeled here. For plan " +
    "selection, and to confirm your providers and prescriptions are covered, consult a licensed " +
    "health insurance broker; confirm your subsidy and eligibility at HealthCare.gov.";

  if (typicalWinner === "tie" || winner === null || loser === null) {
    return (
      `At your typical-usage claims level, ${a.label} and ${b.label} have essentially the same ` +
      `total annual cost. ` +
      crossoverSentence(crossoverClaims, a.label, b.label) +
      " " +
      tail
    );
  }

  const diff = round2(loser.typical.totalAnnualCost - winner.typical.totalAnnualCost);
  return (
    `At your typical-usage claims level, ${winnerLabel} costs about ${formatUsd(diff)} less per year ` +
    `(${formatUsd(winner.typical.totalAnnualCost)} vs ${formatUsd(loser.typical.totalAnnualCost)} total). ` +
    `${winnerLabel} carries ${describeTradeoff(winner, loser)}. ` +
    crossoverSentence(crossoverClaims, a.label, b.label) +
    " " +
    tail
  );
}

function describeTradeoff(
  winner: MarketplaceComparatorResult["planA"],
  loser: MarketplaceComparatorResult["planA"],
): string {
  const premiumGap = round2(winner.annualPremium - loser.annualPremium);
  if (premiumGap > 0) {
    return `a higher annual premium (${formatUsd(premiumGap)} more) offset by lower out-of-pocket at this usage level`;
  }
  if (premiumGap < 0) {
    return `a lower annual premium (${formatUsd(-premiumGap)} less) — the savings come from premium, so watch its out-of-pocket exposure if your usage runs high`;
  }
  return "the same annual premium, with the difference coming entirely from cost-sharing structure";
}

function crossoverSentence(crossoverClaims: number | null, labelA: string, labelB: string): string {
  if (crossoverClaims === null) {
    return `${labelA} stays cheaper or pricier than ${labelB} across the whole claims range you entered — the two never cross over.`;
  }
  return `The two plans break even at about ${formatUsd(crossoverClaims)} of annual claims: below that, one plan is cheaper; above it, the other is.`;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
