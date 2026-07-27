/**
 * Auto coverage gap analyzer.
 *
 * Compares each Personal Auto Policy (PAP) coverage part against
 * operator-grade benchmarks aligned to the household's net-worth tier
 * and risk profile. Flags every place where the policy is materially
 * under-sized.
 *
 * The seven gap categories evaluated:
 *
 *   1. Bodily Injury (BI) per-person liability
 *   2. Bodily Injury per-accident liability
 *   3. Property Damage (PD) liability
 *   4. Uninsured / Underinsured Motorist (UM/UIM) coverage
 *   5. Comprehensive + Collision drop-decision (per vehicle)
 *   6. Umbrella underlying-limit prerequisites (carriers require
 *      typically 250/500/250 auto + $500K homeowners as a floor)
 *   7. Medical payments (Med Pay) — informational tier check
 *
 * State minimums are intentionally NOT looked up here. The tool is a
 * gap analyzer against operator-grade defaults, not a state-minimum
 * lookup. Users who want state-specific minimums can verify against
 * their state DOI directly. The brand promise is operator-grade
 * recommendations, not "what's legal" — being legal is the floor; we
 * recommend the appropriate ceiling for the household.
 *
 * Sources:
 *   - ISO Personal Auto Policy (PAP) form structure:
 *       https://www.iso.com/products/forms-rules-libraries/policy-forms.html
 *   - NAIC Auto Insurance Database Report (annual; state averages):
 *       https://content.naic.org/research_actuarial.htm
 *   - Insurance Research Council — uninsured motorist estimates:
 *       https://www.insurance-research.org/
 *   - Insurance Information Institute (III) auto research:
 *       https://www.iii.org/article/auto-insurance-basics
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized
 * with a licensed agent in the consumer's state.
 */

import { assertNonNegative, type GapStatus } from "./types";

export type AutoLiabilityTier =
  | "minimum"   // < $100K net worth — 100/300/100 floor
  | "moderate"  // $100K–$500K — 250/500/100
  | "high"      // $500K–$1M — 250/500/250 + small umbrella prep
  | "veryHigh"  // $1M–$5M — 500/500/500 + $1M-$3M umbrella underlying
  | "elite";    // $5M+ — 500/500/500 + $5M+ umbrella underlying

export interface AutoCoverageGapInputs {
  /** BI per-person liability (thousands; e.g., 100 = $100K). */
  currentBIPerPerson: number;
  /** BI per-accident liability (thousands). */
  currentBIPerAccident: number;
  /** Property damage liability (thousands). */
  currentPD: number;
  /** Uninsured + underinsured motorist coverage (thousands; combined or per-person basis varies by state). */
  currentUM: number;
  /** Medical payments per person (thousands; optional — not all states use this line). */
  currentMedPay?: number;
  /** Net worth — drives liability tier benchmark. */
  netWorth: number;
  /** Total household income (drives future-earnings exposure tier). */
  annualIncome: number;
  /** Number of vehicles in the household. */
  vehicleCount: number;
  /** Highest-risk-tier vehicle's actual cash value (for comp/collision drop math). */
  primaryVehicleACV: number;
  /** Annual collision premium for the primary vehicle (drives drop math). */
  primaryVehicleCollisionPremium: number;
  /** Has comprehensive coverage on primary vehicle. */
  hasComprehensive: boolean;
  /** Has collision coverage on primary vehicle. */
  hasCollision: boolean;
  /** Existing umbrella policy limit (thousands; 0 if none). */
  umbrellaLimit?: number;
  /** Has a teen driver (16-21) on the policy. */
  hasTeenDriver?: boolean;
  /** Long commute (50+ miles each way; drives accident frequency). */
  longCommute?: boolean;
}

export interface BIGap {
  status: GapStatus;
  current: number;
  recommended: number;
  shortfall: number;
  recommendation: string;
}

export interface UMGap {
  status: GapStatus;
  current: number;
  recommended: number;
  shortfall: number;
  recommendation: string;
}

export interface CompCollisionDecision {
  hasComprehensive: boolean;
  hasCollision: boolean;
  vehicleACV: number;
  annualCollisionPremium: number;
  /** Premium as a percentage of vehicle ACV. */
  premiumToACVRatio: number;
  /** Recommended action on collision coverage. */
  collisionRecommendation: "keep" | "borderline" | "drop";
  /** Comprehensive recommendation (typically keeper longer than collision). */
  comprehensiveRecommendation: "keep" | "borderline" | "drop";
  reasoning: string;
}

export interface UmbrellaPrerequisiteGap {
  /** Whether umbrella prerequisites are met. */
  status: GapStatus;
  /** What carriers typically require for $1M+ umbrella. */
  requiredAutoBI: number;
  requiredAutoPD: number;
  requiredHomeownersLiability: number;
  /** What's currently in place. */
  currentAutoBI: number;
  currentAutoPD: number;
  /** Gaps the user needs to close before being eligible for umbrella. */
  gaps: string[];
  recommendation: string;
}

export interface AutoRemediationItem {
  priority: 1 | 2 | 3;
  area: "BI" | "PD" | "UM/UIM" | "Comp/Collision" | "Umbrella prereq" | "Med Pay";
  action: string;
  /** Approximate annual premium impact (positive = additional cost). */
  estimatedAnnualImpact: number;
}

export interface AutoCoverageGapResult {
  biPerPerson: BIGap;
  biPerAccident: BIGap;
  pd: BIGap;
  um: UMGap;
  medPay: {
    status: GapStatus;
    current: number;
    recommended: number;
    note: string;
  };
  compCollision: CompCollisionDecision;
  umbrellaPrereq: UmbrellaPrerequisiteGap;
  liabilityTier: AutoLiabilityTier;
  /** Prioritized remediation list (1 = highest priority). */
  remediationPlan: AutoRemediationItem[];
  /** Total estimated annual premium impact if all remediations are taken. */
  totalEstimatedAnnualImpact: number;
  /** Overall worst-case status across all categories. */
  overallStatus: GapStatus;
}

const COLLISION_DROP_RATIO = 0.10; // ratio threshold for drop recommendation
const COLLISION_BORDERLINE_RATIO = 0.05;

export function computeAutoCoverageGap(
  inputs: AutoCoverageGapInputs,
): AutoCoverageGapResult {
  const {
    currentBIPerPerson,
    currentBIPerAccident,
    currentPD,
    currentUM,
    currentMedPay = 0,
    netWorth,
    annualIncome,
    vehicleCount,
    primaryVehicleACV,
    primaryVehicleCollisionPremium,
    hasComprehensive,
    hasCollision,
    umbrellaLimit = 0,
    hasTeenDriver = false,
    longCommute = false,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(currentBIPerPerson, "currentBIPerPerson");
  assertNonNegative(currentBIPerAccident, "currentBIPerAccident");
  assertNonNegative(currentPD, "currentPD");
  assertNonNegative(currentUM, "currentUM");
  assertNonNegative(currentMedPay, "currentMedPay");
  assertNonNegative(netWorth, "netWorth");
  assertNonNegative(annualIncome, "annualIncome");
  assertNonNegative(vehicleCount, "vehicleCount");
  assertNonNegative(primaryVehicleACV, "primaryVehicleACV");
  assertNonNegative(primaryVehicleCollisionPremium, "primaryVehicleCollisionPremium");
  assertNonNegative(umbrellaLimit, "umbrellaLimit");

  // --- Liability tier ----------------------------------------------------
  const tier = liabilityTierForNetWorth(netWorth, hasTeenDriver, longCommute);
  const recommended = recommendedLimitsForTier(tier);

  // --- BI per-person -----------------------------------------------------
  const biPerPerson = analyzeLiabilityLine(
    currentBIPerPerson,
    recommended.biPerPerson,
    "Bodily Injury per-person",
  );

  // --- BI per-accident ---------------------------------------------------
  const biPerAccident = analyzeLiabilityLine(
    currentBIPerAccident,
    recommended.biPerAccident,
    "Bodily Injury per-accident",
  );

  // --- PD ----------------------------------------------------------------
  const pd = analyzeLiabilityLine(
    currentPD,
    recommended.pd,
    "Property Damage liability",
  );

  // --- UM/UIM ------------------------------------------------------------
  // UM should match underlying BI per-accident in most cases — that's the
  // industry convention. Recommend at least matching limits.
  const um: UMGap = {
    status: gapStatusFromCoverage(currentUM, recommended.um),
    current: currentUM,
    recommended: recommended.um,
    shortfall: Math.max(0, recommended.um - currentUM),
    recommendation:
      currentUM >= recommended.um
        ? `UM/UIM matches the recommended ${formatLimit(recommended.um)} for this tier. Approximately 1 in 8 drivers nationally is uninsured (Insurance Research Council); UM/UIM is what protects YOUR claim when they hit you.`
        : `UM/UIM (${formatLimit(currentUM)}) is below the recommended ${formatLimit(recommended.um)}. Match underlying BI per-accident as the operator-grade default. Cost delta is typically $50–$120/year.`,
  };

  // --- Med Pay -----------------------------------------------------------
  const recommendedMedPay = 5; // $5K is the operator-grade default
  const medPay = {
    status:
      currentMedPay >= recommendedMedPay
        ? ("green" as const)
        : currentMedPay >= 1
          ? ("yellow" as const)
          : ("yellow" as const),
    current: currentMedPay,
    recommended: recommendedMedPay,
    note:
      currentMedPay >= recommendedMedPay
        ? `Med Pay at ${formatLimit(currentMedPay)} is operator-grade.`
        : "Med Pay covers small medical claims for you and passengers regardless of fault. $5K is a low-cost line ($30–$60/year). Some states use Personal Injury Protection (PIP) instead.",
  };

  // --- Comp / Collision drop-decision ------------------------------------
  const compCollision = analyzeCompCollision(
    hasComprehensive,
    hasCollision,
    primaryVehicleACV,
    primaryVehicleCollisionPremium,
  );

  // --- Umbrella prerequisites --------------------------------------------
  const umbrellaPrereq = analyzeUmbrellaPrerequisites(
    currentBIPerAccident,
    currentPD,
    tier,
    umbrellaLimit,
  );

  // --- Remediation plan --------------------------------------------------
  const remediationPlan: AutoRemediationItem[] = [];

  if (biPerPerson.status === "red") {
    remediationPlan.push({
      priority: 1,
      area: "BI",
      action: `Raise BI per-person from ${formatLimit(currentBIPerPerson)} to ${formatLimit(recommended.biPerPerson)}. Defense costs alone on a serious bodily-injury claim can exceed $100K before damages.`,
      estimatedAnnualImpact: estimateBIImpact(recommended.biPerPerson - currentBIPerPerson),
    });
  } else if (biPerPerson.status === "yellow") {
    remediationPlan.push({
      priority: 2,
      area: "BI",
      action: `Raise BI per-person from ${formatLimit(currentBIPerPerson)} to ${formatLimit(recommended.biPerPerson)} to match the operator-grade benchmark for this tier.`,
      estimatedAnnualImpact: estimateBIImpact(recommended.biPerPerson - currentBIPerPerson),
    });
  }

  if (biPerAccident.status === "red") {
    remediationPlan.push({
      priority: 1,
      area: "BI",
      action: `Raise BI per-accident from ${formatLimit(currentBIPerAccident)} to ${formatLimit(recommended.biPerAccident)}.`,
      estimatedAnnualImpact: estimateBIImpact(recommended.biPerAccident - currentBIPerAccident),
    });
  } else if (biPerAccident.status === "yellow") {
    remediationPlan.push({
      priority: 2,
      area: "BI",
      action: `Raise BI per-accident from ${formatLimit(currentBIPerAccident)} to ${formatLimit(recommended.biPerAccident)}.`,
      estimatedAnnualImpact: estimateBIImpact(recommended.biPerAccident - currentBIPerAccident),
    });
  }

  if (pd.status === "red" || pd.status === "yellow") {
    remediationPlan.push({
      priority: pd.status === "red" ? 1 : 2,
      area: "PD",
      action: `Raise PD from ${formatLimit(currentPD)} to ${formatLimit(recommended.pd)}. Modern vehicle replacement-value mix means a single multi-vehicle accident can exceed $50K in property damage.`,
      estimatedAnnualImpact: estimatePDImpact(recommended.pd - currentPD),
    });
  }

  if (um.status === "red" || um.status === "yellow") {
    remediationPlan.push({
      priority: um.status === "red" ? 1 : 2,
      area: "UM/UIM",
      action: um.recommendation,
      estimatedAnnualImpact: estimateUMImpact(recommended.um - currentUM),
    });
  }

  if (compCollision.collisionRecommendation === "drop") {
    remediationPlan.push({
      priority: 3,
      area: "Comp/Collision",
      action: `Drop collision on the primary vehicle. Annual premium ${formatUsd(primaryVehicleCollisionPremium)} is ${formatPct(compCollision.premiumToACVRatio * 100)} of vehicle ACV ${formatUsd(primaryVehicleACV)}. Self-insure the depreciated value of the vehicle.`,
      estimatedAnnualImpact: -primaryVehicleCollisionPremium, // negative = savings
    });
  }

  if (umbrellaPrereq.status === "red" || umbrellaPrereq.status === "yellow") {
    remediationPlan.push({
      priority: tier === "high" || tier === "veryHigh" || tier === "elite" ? 1 : 2,
      area: "Umbrella prereq",
      action: umbrellaPrereq.recommendation,
      estimatedAnnualImpact: 0, // cost captured separately as umbrella cost
    });
  }

  if (medPay.status === "yellow" && currentMedPay < recommendedMedPay) {
    remediationPlan.push({
      priority: 3,
      area: "Med Pay",
      action: `Add or raise Med Pay to ${formatLimit(recommendedMedPay)}. Covers small no-fault medical claims for you and passengers; ~$30–$60/year.`,
      estimatedAnnualImpact: 50,
    });
  }

  remediationPlan.sort((a, b) => a.priority - b.priority);

  const totalEstimatedAnnualImpact = remediationPlan.reduce(
    (sum, r) => sum + r.estimatedAnnualImpact,
    0,
  );

  const overallStatus = pickWorstStatus([
    biPerPerson.status,
    biPerAccident.status,
    pd.status,
    um.status,
    umbrellaPrereq.status,
  ]);

  // Mark vehicleCount + annualIncome as referenced (they enter the future
  // expansion via teen-driver multipliers + multi-vehicle volume discount
  // logic; today they're informational and used in the recommendation copy).
  void vehicleCount;
  void annualIncome;

  return {
    biPerPerson,
    biPerAccident,
    pd,
    um,
    medPay,
    compCollision,
    umbrellaPrereq,
    liabilityTier: tier,
    remediationPlan,
    totalEstimatedAnnualImpact,
    overallStatus,
  };
}

// ---------- helpers -----------------------------------------------------

function liabilityTierForNetWorth(
  netWorth: number,
  hasTeenDriver: boolean,
  longCommute: boolean,
): AutoLiabilityTier {
  // Risk factors push the tier up by one. Combined risk pushes by two.
  let baseTier: AutoLiabilityTier;
  if (netWorth < 100_000) baseTier = "minimum";
  else if (netWorth < 500_000) baseTier = "moderate";
  else if (netWorth < 1_000_000) baseTier = "high";
  else if (netWorth < 5_000_000) baseTier = "veryHigh";
  else baseTier = "elite";

  let bumps = 0;
  if (hasTeenDriver) bumps++;
  if (longCommute) bumps++;

  return bumpTier(baseTier, bumps);
}

function bumpTier(tier: AutoLiabilityTier, bumps: number): AutoLiabilityTier {
  const order: AutoLiabilityTier[] = [
    "minimum",
    "moderate",
    "high",
    "veryHigh",
    "elite",
  ];
  const idx = order.indexOf(tier);
  const newIdx = Math.min(order.length - 1, idx + bumps);
  return order[newIdx]!;
}

interface RecommendedLimits {
  biPerPerson: number; // thousands
  biPerAccident: number;
  pd: number;
  um: number;
}

function recommendedLimitsForTier(tier: AutoLiabilityTier): RecommendedLimits {
  switch (tier) {
    case "minimum":
      return { biPerPerson: 100, biPerAccident: 300, pd: 100, um: 100 };
    case "moderate":
      return { biPerPerson: 250, biPerAccident: 500, pd: 100, um: 250 };
    case "high":
      return { biPerPerson: 250, biPerAccident: 500, pd: 250, um: 250 };
    case "veryHigh":
      return { biPerPerson: 500, biPerAccident: 500, pd: 500, um: 500 };
    case "elite":
      return { biPerPerson: 500, biPerAccident: 500, pd: 500, um: 500 };
  }
}

function analyzeLiabilityLine(
  current: number,
  recommended: number,
  label: string,
): BIGap {
  const status = gapStatusFromCoverage(current, recommended);
  const shortfall = Math.max(0, recommended - current);
  let recommendation: string;
  if (status === "green") {
    recommendation = `${label} at ${formatLimit(current)} meets the ${formatLimit(recommended)} operator-grade benchmark.`;
  } else if (status === "yellow") {
    recommendation = `${label} (${formatLimit(current)}) is within 30% of the ${formatLimit(recommended)} benchmark. Consider raising.`;
  } else {
    recommendation = `${label} (${formatLimit(current)}) is significantly below the ${formatLimit(recommended)} benchmark. Defense costs alone can exceed underlying limits on a serious claim.`;
  }
  return { status, current, recommended, shortfall, recommendation };
}

function gapStatusFromCoverage(current: number, recommended: number): GapStatus {
  if (current >= recommended) return "green";
  if (current >= recommended * 0.70) return "yellow";
  return "red";
}

function analyzeCompCollision(
  hasComprehensive: boolean,
  hasCollision: boolean,
  vehicleACV: number,
  collisionPremium: number,
): CompCollisionDecision {
  const ratio = vehicleACV === 0 ? Infinity : collisionPremium / vehicleACV;

  let collisionRecommendation: "keep" | "borderline" | "drop";
  let reasoning: string;

  if (!hasCollision) {
    collisionRecommendation = "drop";
    reasoning = `Collision is currently not carried. With ACV ${formatUsd(vehicleACV)}, this is fine if the household can self-insure that loss; otherwise consider adding collision back.`;
  } else if (ratio >= COLLISION_DROP_RATIO) {
    collisionRecommendation = "drop";
    reasoning = `Annual collision premium ${formatUsd(collisionPremium)} is ${formatPct(ratio * 100)} of vehicle ACV ${formatUsd(vehicleACV)}. Above the 10% threshold — collision is no longer cost-effective; self-insure.`;
  } else if (ratio >= COLLISION_BORDERLINE_RATIO) {
    collisionRecommendation = "borderline";
    reasoning = `Annual collision premium ${formatUsd(collisionPremium)} is ${formatPct(ratio * 100)} of ACV — between 5–10% threshold. Cost-effective only if you'd struggle to absorb the vehicle's full ACV in a total loss.`;
  } else {
    collisionRecommendation = "keep";
    reasoning = `Annual collision premium is ${formatPct(ratio * 100)} of ACV. Below the 5% threshold — keep collision.`;
  }

  // Comprehensive (theft, weather, glass) is typically cheaper than
  // collision and worth keeping longer. A practical cutoff: ACV < ~$1.5K
  // and the comp deductible alone would exceed claim payout.
  const comprehensiveRecommendation: "keep" | "borderline" | "drop" =
    !hasComprehensive
      ? "drop"
      : vehicleACV < 1_500
        ? "borderline"
        : "keep";

  return {
    hasComprehensive,
    hasCollision,
    vehicleACV,
    annualCollisionPremium: collisionPremium,
    premiumToACVRatio: round4(ratio === Infinity ? 0 : ratio),
    collisionRecommendation,
    comprehensiveRecommendation,
    reasoning,
  };
}

function analyzeUmbrellaPrerequisites(
  currentBIPerAccident: number,
  currentPD: number,
  tier: AutoLiabilityTier,
  umbrellaLimit: number,
): UmbrellaPrerequisiteGap {
  // Most umbrella carriers require 250/500/250 auto + $500K homeowners
  // as a floor. Some require 500/500/500 for higher-tier umbrellas.
  const requiredAutoBI = 500;
  const requiredAutoPD = 250;
  const requiredHomeownersLiability = 500;

  const gaps: string[] = [];
  if (currentBIPerAccident < requiredAutoBI) {
    gaps.push(
      `Auto BI per-accident (${formatLimit(currentBIPerAccident)}) is below umbrella prerequisite (${formatLimit(requiredAutoBI)})`,
    );
  }
  if (currentPD < requiredAutoPD) {
    gaps.push(
      `Auto PD (${formatLimit(currentPD)}) is below umbrella prerequisite (${formatLimit(requiredAutoPD)})`,
    );
  }
  // Homeowners check is informational only; this calc is auto-only

  let status: GapStatus;
  let recommendation: string;
  if (umbrellaLimit > 0 && gaps.length === 0) {
    status = "green";
    recommendation =
      "Underlying auto liability limits meet typical umbrella carrier prerequisites. Verify homeowners liability is at least $500K separately.";
  } else if ((tier === "high" || tier === "veryHigh" || tier === "elite") && umbrellaLimit === 0) {
    status = gaps.length > 0 ? "red" : "yellow";
    recommendation = `At net-worth tier ${tier}, an umbrella policy is recommended (${formatLimit(1_000)}–${formatLimit(5_000)} typical, $200–$500/year). ${gaps.length > 0 ? "Close the prerequisite gaps below first: " + gaps.join("; ") : "Underlying limits are sufficient to qualify."}`;
  } else if (umbrellaLimit > 0 && gaps.length > 0) {
    status = "red";
    recommendation = `Umbrella policy in place but underlying limits are below carrier prerequisites — at next renewal the umbrella may be non-renewed or excess-of-underlying gaps may apply on claim. Close: ${gaps.join("; ")}`;
  } else {
    status = "green";
    recommendation =
      "No umbrella prerequisite issues at this tier. If net worth grows past $500K, revisit umbrella adoption.";
  }

  return {
    status,
    requiredAutoBI,
    requiredAutoPD,
    requiredHomeownersLiability,
    currentAutoBI: currentBIPerAccident,
    currentAutoPD: currentPD,
    gaps,
    recommendation,
  };
}

function pickWorstStatus(statuses: GapStatus[]): GapStatus {
  if (statuses.includes("red")) return "red";
  if (statuses.includes("yellow")) return "yellow";
  return "green";
}

// Premium-impact heuristics. These are rough — actual premium impact
// varies by carrier, state, driving history. We use modest defaults
// that a Vermont-to-Texas average operator would find plausible.
function estimateBIImpact(deltaThousands: number): number {
  if (deltaThousands <= 0) return 0;
  // ~$25 per $100K of additional BI
  return Math.round((deltaThousands / 100) * 25);
}

function estimatePDImpact(deltaThousands: number): number {
  if (deltaThousands <= 0) return 0;
  // ~$15 per $100K of additional PD
  return Math.round((deltaThousands / 100) * 15);
}

function estimateUMImpact(deltaThousands: number): number {
  if (deltaThousands <= 0) return 0;
  // ~$20 per $100K of additional UM
  return Math.round((deltaThousands / 100) * 20);
}

function formatLimit(thousands: number): string {
  if (thousands >= 1_000) {
    return `$${(thousands / 1_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  return `$${thousands}K`;
}

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

function formatPct(n: number): string {
  return `${(Math.round(n * 10) / 10).toFixed(1)}%`;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
