/**
 * Homeowners coverage gap analyzer.
 *
 * Compares each part of an ISO HO 00 03 policy against current rebuild
 * costs, current asset values, and current liability exposure — and flags
 * every place where the policy is materially under-sized.
 *
 * The five gap categories evaluated:
 *
 *   1. Coverage A vs replacement cost (the #1 gap; 80% co-insurance trigger).
 *   2. Coverage C personal property adequacy.
 *   3. Coverage E liability vs net worth (with umbrella stacking).
 *   4. Flood / earthquake exclusion exposure (separate policy required).
 *   5. Scheduled-items endorsements above ISO HO 00 03 sub-limits.
 *
 * Each gap returns a status (green / yellow / red), a numeric gap amount
 * where applicable, and a recommended remediation. The aggregate output
 * surfaces a prioritized remediation list and an estimated premium impact.
 *
 * Sources:
 *   - ISO HO 00 03 — Homeowners Special Form:
 *       https://www.iso.com/products/forms-rules-libraries/policy-forms.html
 *   - Fannie Mae Selling Guide §B7-3 — Property Insurance:
 *       https://selling-guide.fanniemae.com/sel/b7-3
 *   - FEMA National Flood Insurance Program (NFIP):
 *       https://www.floodsmart.gov/
 *   - Insurance Information Institute (III) research briefs.
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized with
 * a licensed agent in the consumer's state.
 */

import { assertNonNegative, type GapStatus } from "./types";

/**
 * ISO HO 00 03 Coverage C sub-limits (form-year dependent; values reflect
 * the most common contemporary form). Items above these sub-limits should
 * be scheduled separately for full coverage.
 */
export const ISO_HO00_03_SUBLIMITS = {
  jewelry: 1_500,
  firearms: 2_500,
  silverware: 2_500,
  watercraft: 1_500,
  money: 200,
  securities: 1_500,
} as const;

export type FloodZone = "X" | "B" | "C" | "A" | "AE" | "VE" | "unknown";
export type EarthquakeRisk = "low" | "moderate" | "high";

export interface ScheduledInventory {
  jewelry?: number;
  firearms?: number;
  silverware?: number;
  fineArt?: number;
  bicycles?: number;
  musicalInstruments?: number;
}

export interface HomeownersCoverageGapInputs {
  /** Current Coverage A dwelling limit (the policy's stated dwelling amount). */
  currentCoverageA: number;
  /** Current Coverage C personal property limit. */
  currentCoverageC: number;
  /** Current Coverage E personal liability limit. */
  currentCoverageE: number;
  /** Existing personal umbrella limit (0 if no umbrella). */
  umbrellaLimit?: number;
  /** Replacement cost — pass directly OR pass sqFt + localRebuildCostPerSqFt. */
  dwellingReplacementCost?: number;
  /** Square footage of the dwelling. Used with localRebuildCostPerSqFt to
   *  compute replacement cost when dwellingReplacementCost is not provided. */
  sqFt?: number;
  /** Local rebuild cost per square foot. Used with sqFt. */
  localRebuildCostPerSqFt?: number;
  /** Personal property estimated value at replacement cost. */
  personalPropertyValue: number;
  /** Net worth (drives liability tier check). */
  netWorth: number;
  /** FEMA flood-zone designation. "A"/"AE"/"VE" are Special Flood Hazard Areas. */
  floodZone?: FloodZone;
  /** Earthquake risk for the property's region. */
  earthquakeRisk?: EarthquakeRisk;
  /** High-value items (each at appraised value). */
  scheduledInventory?: ScheduledInventory;
  /** Year built — proxy for partial-loss vs total-loss probability shaping
   *  of co-insurance impact. Optional; informational only in this version. */
  yearBuilt?: number;
}

export interface CoverageAGap {
  status: GapStatus;
  replacementCost: number;
  currentLimit: number;
  /** % of replacement cost the current limit represents. */
  coveragePct: number;
  /** Whether co-insurance penalty applies (current limit < 80% of RC). */
  coinsurancePenaltyApplies: boolean;
  shortfall: number;
  recommendation: string;
}

export interface CoverageCGap {
  status: GapStatus;
  currentLimit: number;
  estimatedNeed: number;
  shortfall: number;
  recommendation: string;
}

export interface LiabilityGap {
  status: GapStatus;
  currentLimit: number;
  effectiveTotal: number; // currentLimit + umbrellaLimit
  netWorth: number;
  recommendedTotal: number;
  recommendedTier: "minimum" | "moderate" | "high" | "veryHigh";
  recommendation: string;
}

export interface FloodGap {
  status: GapStatus;
  zone: FloodZone;
  recommendation: string;
}

export interface EarthquakeGap {
  status: GapStatus;
  risk: EarthquakeRisk;
  recommendation: string;
}

export interface ScheduledItemsGap {
  category: keyof ScheduledInventory;
  inventoryValue: number;
  subLimit: number;
  status: GapStatus;
  estimatedAnnualRiderCost: number;
}

export interface RemediationItem {
  priority: 1 | 2 | 3;
  area: "Coverage A" | "Coverage C" | "Liability" | "Flood" | "Earthquake" | "Scheduled items";
  action: string;
  /** Approximate annual premium impact (positive = additional cost). */
  estimatedAnnualImpact: number;
}

export interface HomeownersCoverageGapResult {
  coverageA: CoverageAGap;
  coverageC: CoverageCGap;
  liability: LiabilityGap;
  flood: FloodGap;
  earthquake: EarthquakeGap;
  scheduledItems: ScheduledItemsGap[];
  /** Prioritized remediation list (1 = highest priority). */
  remediationPlan: RemediationItem[];
  /** Total estimated annual premium impact if all remediations are taken. */
  totalEstimatedAnnualImpact: number;
  /** Highest-severity status across all categories. */
  overallStatus: GapStatus;
}

const COINSURANCE_THRESHOLD = 0.80;
const RC_GREEN_FLOOR = 1.00; // currentA >= 100% RC
const RC_YELLOW_FLOOR = COINSURANCE_THRESHOLD; // 80–100%
// Below 80% = red (co-insurance penalty applies)

const COVERAGE_C_TYPICAL_PCT_OF_A = 0.50; // ISO default Coverage C ≈ 50% of Coverage A

const SCHEDULED_RIDER_RATE = 0.015; // 1.5% of scheduled value

export function computeHomeownersCoverageGap(
  inputs: HomeownersCoverageGapInputs,
): HomeownersCoverageGapResult {
  const {
    currentCoverageA,
    currentCoverageC,
    currentCoverageE,
    umbrellaLimit = 0,
    dwellingReplacementCost,
    sqFt,
    localRebuildCostPerSqFt,
    personalPropertyValue,
    netWorth,
    floodZone = "unknown",
    earthquakeRisk = "low",
    scheduledInventory = {},
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(currentCoverageA, "currentCoverageA");
  assertNonNegative(currentCoverageC, "currentCoverageC");
  assertNonNegative(currentCoverageE, "currentCoverageE");
  assertNonNegative(umbrellaLimit, "umbrellaLimit");
  assertNonNegative(personalPropertyValue, "personalPropertyValue");
  assertNonNegative(netWorth, "netWorth");

  // Replacement cost: either passed directly or computed from sqFt × $/sqFt.
  let replacementCost: number;
  if (dwellingReplacementCost !== undefined) {
    assertNonNegative(dwellingReplacementCost, "dwellingReplacementCost");
    replacementCost = dwellingReplacementCost;
  } else if (sqFt !== undefined && localRebuildCostPerSqFt !== undefined) {
    assertNonNegative(sqFt, "sqFt");
    assertNonNegative(localRebuildCostPerSqFt, "localRebuildCostPerSqFt");
    replacementCost = sqFt * localRebuildCostPerSqFt;
  } else {
    throw new RangeError(
      "Must provide either dwellingReplacementCost OR (sqFt + localRebuildCostPerSqFt) to compute the dwelling rebuild benchmark.",
    );
  }

  // Validate scheduled inventory values
  for (const [k, v] of Object.entries(scheduledInventory)) {
    if (v !== undefined) assertNonNegative(v, `scheduledInventory.${k}`);
  }

  // --- Coverage A gap ----------------------------------------------------
  const coverageA = analyzeCoverageA(currentCoverageA, replacementCost);

  // --- Coverage C gap ----------------------------------------------------
  const coverageC = analyzeCoverageC(
    currentCoverageC,
    personalPropertyValue,
    currentCoverageA,
  );

  // --- Liability gap -----------------------------------------------------
  const liability = analyzeLiability(currentCoverageE, umbrellaLimit, netWorth);

  // --- Flood -------------------------------------------------------------
  const flood = analyzeFlood(floodZone);

  // --- Earthquake --------------------------------------------------------
  const earthquake = analyzeEarthquake(earthquakeRisk);

  // --- Scheduled items ---------------------------------------------------
  const scheduledItems: ScheduledItemsGap[] = [];
  for (const [k, subLimit] of Object.entries(ISO_HO00_03_SUBLIMITS)) {
    const inv = (scheduledInventory as Record<string, number | undefined>)[k] ?? 0;
    if (inv === 0) continue;
    const status: GapStatus = inv > subLimit ? "yellow" : "green";
    const estimatedAnnualRiderCost =
      status === "yellow" ? Math.round(inv * SCHEDULED_RIDER_RATE) : 0;
    scheduledItems.push({
      category: k as keyof ScheduledInventory,
      inventoryValue: inv,
      subLimit,
      status,
      estimatedAnnualRiderCost,
    });
  }
  // Catch-all categories not in the canonical sub-limit table — flagged at $1,500
  for (const k of ["fineArt", "bicycles", "musicalInstruments"] as const) {
    const inv = scheduledInventory[k] ?? 0;
    if (inv === 0) continue;
    const subLimit = 1_500;
    const status: GapStatus = inv > subLimit ? "yellow" : "green";
    const estimatedAnnualRiderCost =
      status === "yellow" ? Math.round(inv * SCHEDULED_RIDER_RATE) : 0;
    scheduledItems.push({
      category: k,
      inventoryValue: inv,
      subLimit,
      status,
      estimatedAnnualRiderCost,
    });
  }

  // --- Remediation plan --------------------------------------------------
  const remediationPlan: RemediationItem[] = [];

  if (coverageA.status === "red") {
    remediationPlan.push({
      priority: 1,
      area: "Coverage A",
      action: `Raise Coverage A from ${formatUsd(currentCoverageA)} to at least ${formatUsd(replacementCost)} (current rebuild cost). Add a guaranteed-replacement-cost or extended-replacement-cost endorsement and adopt annual re-valuation. Co-insurance penalty currently applies on partial-loss claims.`,
      estimatedAnnualImpact: estimateCoverageAImpact(replacementCost - currentCoverageA),
    });
  } else if (coverageA.status === "yellow") {
    remediationPlan.push({
      priority: 2,
      area: "Coverage A",
      action: `Coverage A is between 80–100% of replacement cost. Raise to 100% RC and add an extended-replacement-cost endorsement to absorb construction-cost surprises in a partial loss.`,
      estimatedAnnualImpact: estimateCoverageAImpact(replacementCost - currentCoverageA),
    });
  }

  if (coverageC.status === "red" || coverageC.status === "yellow") {
    remediationPlan.push({
      priority: coverageC.status === "red" ? 2 : 3,
      area: "Coverage C",
      action: `Raise Coverage C from ${formatUsd(currentCoverageC)} to ${formatUsd(coverageC.estimatedNeed)}. Verify the policy is on the RC (replacement-cost) endorsement, not ACV.`,
      estimatedAnnualImpact: Math.max(20, Math.round((coverageC.estimatedNeed - currentCoverageC) / 1_000 * 0.40)),
    });
  }

  if (liability.status === "red") {
    remediationPlan.push({
      priority: 1,
      area: "Liability",
      action: liability.recommendation,
      estimatedAnnualImpact: estimateLiabilityImpact(liability),
    });
  } else if (liability.status === "yellow") {
    remediationPlan.push({
      priority: 2,
      area: "Liability",
      action: liability.recommendation,
      estimatedAnnualImpact: estimateLiabilityImpact(liability),
    });
  }

  if (flood.status === "red") {
    remediationPlan.push({
      priority: 1,
      area: "Flood",
      action: flood.recommendation,
      estimatedAnnualImpact: 700, // typical NFIP residential premium midpoint
    });
  } else if (flood.status === "yellow") {
    remediationPlan.push({
      priority: 3,
      area: "Flood",
      action: flood.recommendation,
      estimatedAnnualImpact: 400,
    });
  }

  if (earthquake.status === "red") {
    remediationPlan.push({
      priority: 2,
      area: "Earthquake",
      action: earthquake.recommendation,
      estimatedAnnualImpact: 800,
    });
  } else if (earthquake.status === "yellow") {
    remediationPlan.push({
      priority: 3,
      area: "Earthquake",
      action: earthquake.recommendation,
      estimatedAnnualImpact: 400,
    });
  }

  for (const item of scheduledItems) {
    if (item.status === "yellow") {
      remediationPlan.push({
        priority: 3,
        area: "Scheduled items",
        action: `Schedule ${humanizeCategory(item.category)} at appraised value (current inventory ${formatUsd(item.inventoryValue)}; ISO sub-limit ${formatUsd(item.subLimit)}). Scheduled coverage is broader (covers mysterious disappearance + full RC) and runs ~1.5% annually.`,
        estimatedAnnualImpact: item.estimatedAnnualRiderCost,
      });
    }
  }

  remediationPlan.sort((a, b) => a.priority - b.priority);

  const totalEstimatedAnnualImpact = remediationPlan.reduce(
    (sum, r) => sum + r.estimatedAnnualImpact,
    0,
  );

  const overallStatus: GapStatus = pickWorstStatus([
    coverageA.status,
    coverageC.status,
    liability.status,
    flood.status,
    earthquake.status,
    ...scheduledItems.map((s) => s.status),
  ]);

  return {
    coverageA,
    coverageC,
    liability,
    flood,
    earthquake,
    scheduledItems,
    remediationPlan,
    totalEstimatedAnnualImpact,
    overallStatus,
  };
}

// ---------- helpers ------------------------------------------------------

function analyzeCoverageA(
  currentCoverageA: number,
  replacementCost: number,
): CoverageAGap {
  if (replacementCost === 0) {
    return {
      status: "green",
      replacementCost,
      currentLimit: currentCoverageA,
      coveragePct: 1,
      coinsurancePenaltyApplies: false,
      shortfall: 0,
      recommendation: "No dwelling rebuild benchmark provided; cannot evaluate Coverage A gap.",
    };
  }
  const coveragePct = currentCoverageA / replacementCost;
  const shortfall = Math.max(0, replacementCost - currentCoverageA);
  let status: GapStatus;
  let recommendation: string;
  let coinsurancePenaltyApplies = false;
  if (coveragePct >= RC_GREEN_FLOOR) {
    status = "green";
    recommendation =
      "Coverage A meets or exceeds current replacement cost. Maintain annual re-valuation discipline; construction-cost inflation can erode this in 12–24 months.";
  } else if (coveragePct >= RC_YELLOW_FLOOR) {
    status = "yellow";
    recommendation =
      "Coverage A is between 80–100% of replacement cost. Co-insurance penalty doesn't apply but a total loss would create a gap. Raise Coverage A to 100% RC.";
  } else {
    status = "red";
    coinsurancePenaltyApplies = true;
    recommendation =
      "Coverage A is below 80% of replacement cost. ISO HO 00 03 80% co-insurance penalty applies on partial-loss claims (payout reduced proportionally). Raise immediately.";
  }
  return {
    status,
    replacementCost: round0(replacementCost),
    currentLimit: round0(currentCoverageA),
    coveragePct: round4(coveragePct),
    coinsurancePenaltyApplies,
    shortfall: round0(shortfall),
    recommendation,
  };
}

function analyzeCoverageC(
  currentCoverageC: number,
  personalPropertyValue: number,
  currentCoverageA: number,
): CoverageCGap {
  // Estimated Coverage C need is the larger of: stated personal property
  // value, or ISO's typical 50% of Coverage A default, or $25K floor.
  const isoDefault = currentCoverageA * COVERAGE_C_TYPICAL_PCT_OF_A;
  const estimatedNeed = Math.max(personalPropertyValue, isoDefault, 25_000);
  const shortfall = Math.max(0, estimatedNeed - currentCoverageC);
  let status: GapStatus;
  let recommendation: string;
  if (currentCoverageC >= estimatedNeed) {
    status = "green";
    recommendation =
      "Coverage C meets or exceeds the personal-property estimate. Verify the policy is on the RC endorsement, not ACV.";
  } else if (currentCoverageC >= estimatedNeed * 0.80) {
    status = "yellow";
    recommendation = `Coverage C is within 20% of estimated need (${formatUsd(estimatedNeed)}). Consider raising to match.`;
  } else {
    status = "red";
    recommendation = `Coverage C significantly below estimated need (${formatUsd(estimatedNeed)}). Inventory at replacement cost and raise to match.`;
  }
  return {
    status,
    currentLimit: round0(currentCoverageC),
    estimatedNeed: round0(estimatedNeed),
    shortfall: round0(shortfall),
    recommendation,
  };
}

function analyzeLiability(
  currentCoverageE: number,
  umbrellaLimit: number,
  netWorth: number,
): LiabilityGap {
  const effectiveTotal = currentCoverageE + umbrellaLimit;
  let recommendedTotal: number;
  let recommendedTier: "minimum" | "moderate" | "high" | "veryHigh";
  if (netWorth < 250_000) {
    recommendedTotal = 300_000;
    recommendedTier = "minimum";
  } else if (netWorth < 1_000_000) {
    recommendedTotal = 1_000_000; // 500K underlying + 500K umbrella, or 500K underlying alone
    recommendedTier = "moderate";
  } else if (netWorth < 5_000_000) {
    recommendedTotal = Math.max(2_000_000, netWorth);
    recommendedTier = "high";
  } else {
    recommendedTotal = Math.max(5_000_000, netWorth);
    recommendedTier = "veryHigh";
  }

  let status: GapStatus;
  let recommendation: string;
  if (effectiveTotal >= recommendedTotal) {
    status = "green";
    recommendation =
      "Liability coverage (homeowners + umbrella) meets the net-worth-tier benchmark. Re-evaluate at every major net-worth inflection.";
  } else if (effectiveTotal >= recommendedTotal * 0.5) {
    status = "yellow";
    recommendation = `Liability coverage (${formatUsd(effectiveTotal)}) is below the recommended ${formatUsd(recommendedTotal)} for this net-worth tier. Consider adding or raising the umbrella policy. $1M umbrella runs $200–$500/year.`;
  } else {
    status = "red";
    recommendation = `Liability coverage (${formatUsd(effectiveTotal)}) is significantly below the ${formatUsd(recommendedTotal)} benchmark for net worth ${formatUsd(netWorth)}. Add umbrella coverage now — defense costs alone on a serious bodily-injury claim can exceed the underlying limit.`;
  }

  return {
    status,
    currentLimit: round0(currentCoverageE),
    effectiveTotal: round0(effectiveTotal),
    netWorth: round0(netWorth),
    recommendedTotal: round0(recommendedTotal),
    recommendedTier,
    recommendation,
  };
}

function analyzeFlood(zone: FloodZone): FloodGap {
  if (zone === "VE" || zone === "AE" || zone === "A") {
    return {
      status: "red",
      zone,
      recommendation: `Property is in a FEMA Special Flood Hazard Area (zone ${zone}). Standard ISO HO 00 03 explicitly excludes flood. Federal NFIP coverage is required for federally-backed mortgages and strongly recommended regardless. Residential building max under NFIP is $250K; consider a private-market excess flood policy for high-value homes.`,
    };
  }
  if (zone === "B" || zone === "C") {
    return {
      status: "yellow",
      zone,
      recommendation: `Moderate-to-low flood risk (zone ${zone}). NFIP flood coverage is optional but worth pricing — Preferred Risk Policies in B/C/X zones are typically $400–$700/year and protect against the gap.`,
    };
  }
  if (zone === "X") {
    return {
      status: "green",
      zone,
      recommendation:
        "Low-risk flood zone X. Coverage is optional but never carried by default in the ISO form — note this is a deliberate exclusion, not an inclusion.",
    };
  }
  return {
    status: "yellow",
    zone,
    recommendation:
      "Flood zone unknown. Look up the property at floodsmart.gov or msc.fema.gov before deciding whether to carry NFIP or private-market flood coverage.",
  };
}

function analyzeEarthquake(risk: EarthquakeRisk): EarthquakeGap {
  switch (risk) {
    case "high":
      return {
        status: "red",
        risk,
        recommendation:
          "High-seismic region. Standard ISO HO 00 03 excludes earthquake. Add an earthquake endorsement (deductibles typically 10–25% of Coverage A — not flat dollar) or a separate earthquake policy. Run the actuarial cost-benefit before committing.",
      };
    case "moderate":
      return {
        status: "yellow",
        risk,
        recommendation:
          "Moderate seismic risk. Earthquake endorsement is worth pricing; the cost-benefit math depends on local frequency and Coverage A.",
      };
    case "low":
    default:
      return {
        status: "green",
        risk,
        recommendation:
          "Low seismic risk. Earthquake coverage typically actuarially uneconomic in low-risk markets.",
      };
  }
}

function pickWorstStatus(statuses: GapStatus[]): GapStatus {
  if (statuses.includes("red")) return "red";
  if (statuses.includes("yellow")) return "yellow";
  return "green";
}

function estimateCoverageAImpact(coverageDelta: number): number {
  // Rough heuristic: $0.30–$0.50 per $1,000 of additional Coverage A.
  // We use the midpoint $0.40.
  const positiveDelta = Math.max(0, coverageDelta);
  return Math.round((positiveDelta / 1_000) * 0.40);
}

function estimateLiabilityImpact(gap: LiabilityGap): number {
  if (gap.status === "green") return 0;
  // Adding $1M umbrella ≈ $250/year midpoint; +$1M increments ≈ +$100 each.
  const shortfall = gap.recommendedTotal - gap.effectiveTotal;
  if (shortfall <= 0) return 0;
  const millionsShort = Math.ceil(shortfall / 1_000_000);
  return 250 + Math.max(0, millionsShort - 1) * 100;
}

function humanizeCategory(category: keyof ScheduledInventory | string): string {
  switch (category) {
    case "fineArt":
      return "fine art";
    case "musicalInstruments":
      return "musical instruments";
    default:
      return String(category);
  }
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
