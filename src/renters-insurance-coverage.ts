/**
 * Renters insurance coverage estimator.
 *
 * Sizes a renters policy on the standard ISO HO 00 04 policy form's four
 * core coverage parts:
 *
 *   - Coverage C — personal property (sized by inventory at replacement cost)
 *   - Coverage D — loss-of-use / Additional Living Expenses (sized by local
 *                  cost-of-living stress test, floored at 30% of Coverage C)
 *   - Coverage E — personal liability (sized by net-worth tier)
 *   - Coverage F — medical payments to others (small flat default; not
 *                  net-worth-driven)
 *
 * Plus:
 *   - Scheduled-items endorsement requirement detection (jewelry / firearms /
 *     etc. that exceed ISO HO 00 04 sub-limits)
 *   - Estimated annual premium range
 *
 * Sources:
 *   - ISO HO 00 04 — Homeowners Contents Broad Form (renters):
 *       https://www.iso.com/products/forms-rules-libraries/policy-forms.html
 *   - Insurance Information Institute — renters insurance research:
 *       https://www.iii.org/article/renters-insurance
 *   - NAIC Consumer Insurance Search — state DOI bulletins.
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized with
 * a licensed agent in the consumer's state.
 */

import { assertFinite, assertNonNegative } from "./types";

/**
 * ISO HO 00 04 Coverage C sub-limits (form-year dependent; values reflect
 * the most common contemporary form). When inventory in a category exceeds
 * the sub-limit, a scheduled-items endorsement (floater) is recommended.
 */
export const ISO_HO00_04_SUBLIMITS = {
  jewelry: 1_500,
  firearms: 2_500,
  silverware: 2_500,
  watercraft: 1_500,
  money: 200,
  securities: 1_500,
} as const;

export type ScheduledCategory = keyof typeof ISO_HO00_04_SUBLIMITS | "fineArt" | "electronics" | "musicalInstruments" | "bicycles";

/** Inventory by Coverage C category (each at replacement cost). */
export interface PersonalPropertyInventory {
  furniture?: number;
  electronics?: number;
  clothing?: number;
  kitchenware?: number;
  /** Other / catch-all. */
  other?: number;
  /** High-value categories — also feeds the scheduled-items detector. */
  jewelry?: number;
  firearms?: number;
  silverware?: number;
  fineArt?: number;
  musicalInstruments?: number;
  bicycles?: number;
}

export interface RentersCoverageInputs {
  inventory: PersonalPropertyInventory;
  /** Net worth — drives the liability tier recommendation. */
  netWorth: number;
  /** Monthly rent (drives loss-of-use stress test). */
  monthlyRent: number;
  /** Local hotel rate per night (drives loss-of-use stress test).
   *  Defaults are not provided; the consumer should pass a real number from
   *  their market. */
  localHotelRatePerNight: number;
  /** Roommate present? Affects co-tenant guidance only — does not change
   *  per-person sizing. */
  hasRoommate?: boolean;
  /** Replacement-cost endorsement chosen? Default true. ACV produces
   *  meaningfully lower payouts; we model RC throughout. */
  replacementCost?: boolean;
}

export interface ScheduledItemFlag {
  category: ScheduledCategory;
  inventoryValue: number;
  subLimit: number;
  recommendation: "schedule" | "ok";
  /** Approximate annual rider cost at 1.5% of scheduled value. */
  estimatedAnnualRiderCost: number;
}

export type LiabilityTier =
  | "minimum"   // $300K — net worth < $250K
  | "moderate"  // $500K — $250K to $1M net worth, consider umbrella
  | "high"      // $500K underlying + umbrella — $1M+ net worth
  | "veryHigh"; // $500K underlying + $5M umbrella — $5M+ net worth

export interface RentersCoverageResult {
  coverageC: number;
  coverageD: number;
  coverageE: number;
  coverageF: number;
  liabilityTier: LiabilityTier;
  liabilityRecommendation: string;
  /** Flags for inventory categories that exceed ISO sub-limits. */
  scheduledItems: ScheduledItemFlag[];
  /** Total of all required scheduled-items rider costs. */
  totalScheduledRiderCostAnnual: number;
  /** Loss-of-use stress test: 90 days of (hotel - rent) + meals/laundry buffer. */
  lossOfUseStressTest: {
    monthlyDisplacementCost: number;
    ninetyDayRequirement: number;
    coverageDPctOfC: number;
    sufficient: boolean;
  };
  /** Estimated annual premium range (low/mid/high). Approximate; varies by
   *  state, carrier, deductible, and credit-based rating factors. */
  estimatedAnnualPremium: {
    low: number;
    mid: number;
    high: number;
  };
  notes: string[];
}

const COVERAGE_F_DEFAULT = 5_000;
const ALE_PERCENTAGE = 0.30; // 30% of Coverage C — operator-grade default
const SCHEDULED_RIDER_RATE = 0.015; // 1.5% of scheduled value annually

export function computeRentersInsuranceCoverage(
  inputs: RentersCoverageInputs,
): RentersCoverageResult {
  const {
    inventory,
    netWorth,
    monthlyRent,
    localHotelRatePerNight,
    hasRoommate = false,
    replacementCost = true,
  } = inputs;

  // Validate inventory values
  for (const [k, v] of Object.entries(inventory)) {
    if (v !== undefined) assertNonNegative(v, `inventory.${k}`);
  }
  assertNonNegative(netWorth, "netWorth");
  assertNonNegative(monthlyRent, "monthlyRent");
  assertNonNegative(localHotelRatePerNight, "localHotelRatePerNight");

  // --- Coverage C — sum of inventory ---------------------------------------
  const inventoryTotal =
    (inventory.furniture ?? 0) +
    (inventory.electronics ?? 0) +
    (inventory.clothing ?? 0) +
    (inventory.kitchenware ?? 0) +
    (inventory.other ?? 0) +
    (inventory.jewelry ?? 0) +
    (inventory.firearms ?? 0) +
    (inventory.silverware ?? 0) +
    (inventory.fineArt ?? 0) +
    (inventory.musicalInstruments ?? 0) +
    (inventory.bicycles ?? 0);

  // Operator-grade rounding to the nearest $5K up — most carriers price at
  // $5K increments, and rounding up gives the consumer a small buffer.
  const coverageC = Math.max(15_000, ceilToNearest(inventoryTotal, 5_000));

  // --- Coverage E — liability tier by net worth ----------------------------
  const { coverageE, tier, recommendation: liabilityRecommendation } = sizeLiability(netWorth);

  // --- Coverage D — loss-of-use stress test --------------------------------
  // Monthly displacement cost = (hotel × 30) − rent + meals/laundry buffer
  // Buffer = 25% on top of (hotel − rent) for incidentals
  const monthlyHotel = localHotelRatePerNight * 30;
  const incrementalHousing = Math.max(0, monthlyHotel - monthlyRent);
  const monthlyDisplacementCost = Math.round(incrementalHousing * 1.25);
  const ninetyDayRequirement = Math.round(monthlyDisplacementCost * 3);

  // Coverage D is the higher of: 30% of C, or the 90-day requirement.
  const aleFromC = Math.round(coverageC * ALE_PERCENTAGE);
  const coverageD = Math.max(aleFromC, ninetyDayRequirement);
  const coverageDPctOfC = coverageC === 0 ? 0 : coverageD / coverageC;
  // The 30%-of-C floor was insufficient when the 90-day stress test exceeded it.
  // We bumped Coverage D above the floor to compensate.
  const stressTestBumpedFloor = ninetyDayRequirement > aleFromC;
  // After the bump, Coverage D meets the stress test by construction.
  const sufficient = coverageD >= ninetyDayRequirement;

  // --- Coverage F — medpay (flat default) ----------------------------------
  const coverageF = COVERAGE_F_DEFAULT;

  // --- Scheduled-items detector -------------------------------------------
  const scheduledItems: ScheduledItemFlag[] = [];

  function detect(category: ScheduledCategory, inventoryValue: number, subLimit: number) {
    const recommendation: "schedule" | "ok" =
      inventoryValue > subLimit ? "schedule" : "ok";
    const estimatedAnnualRiderCost =
      recommendation === "schedule"
        ? Math.round(inventoryValue * SCHEDULED_RIDER_RATE)
        : 0;
    scheduledItems.push({
      category,
      inventoryValue,
      subLimit,
      recommendation,
      estimatedAnnualRiderCost,
    });
  }

  detect("jewelry", inventory.jewelry ?? 0, ISO_HO00_04_SUBLIMITS.jewelry);
  detect("firearms", inventory.firearms ?? 0, ISO_HO00_04_SUBLIMITS.firearms);
  detect("silverware", inventory.silverware ?? 0, ISO_HO00_04_SUBLIMITS.silverware);
  // Fine arts, musical instruments, and bicycles aren't in the canonical sub-limit
  // table — but they often hit a $1,500 catch-all theft sub-limit when combined
  // with other items, and most operators want them scheduled above $1,500 anyway.
  detect("fineArt", inventory.fineArt ?? 0, 1_500);
  detect("musicalInstruments", inventory.musicalInstruments ?? 0, 1_500);
  detect("bicycles", inventory.bicycles ?? 0, 1_500);

  const totalScheduledRiderCostAnnual = scheduledItems.reduce(
    (sum, s) => sum + s.estimatedAnnualRiderCost,
    0,
  );

  // --- Estimated premium range --------------------------------------------
  // Rough heuristic: $0.40-$0.60-$0.80 per $1,000 of Coverage C plus a flat
  // liability load that scales with tier. Add scheduled rider costs to all
  // bands since those are deterministic.
  const baseRatePerThousandLow = 0.40;
  const baseRatePerThousandMid = 0.55;
  const baseRatePerThousandHigh = 0.80;
  const liabilityFlatLoad = sizeLiabilityLoad(tier);
  const lossOfUseLoad = Math.round((coverageD / 1_000) * 0.10);

  const premLow =
    Math.round((coverageC / 1_000) * baseRatePerThousandLow * 12) +
    liabilityFlatLoad +
    lossOfUseLoad +
    totalScheduledRiderCostAnnual;
  const premMid =
    Math.round((coverageC / 1_000) * baseRatePerThousandMid * 12) +
    liabilityFlatLoad +
    lossOfUseLoad +
    totalScheduledRiderCostAnnual;
  const premHigh =
    Math.round((coverageC / 1_000) * baseRatePerThousandHigh * 12) +
    liabilityFlatLoad +
    lossOfUseLoad +
    totalScheduledRiderCostAnnual;

  // --- Notes --------------------------------------------------------------
  const notes: string[] = [];
  if (!replacementCost) {
    notes.push(
      "ACV (Actual Cash Value) selected — payouts will be reduced by depreciation. The RC endorsement typically costs $30–60/year and is the highest-leverage upgrade available on a renters policy.",
    );
  }
  if (hasRoommate) {
    notes.push(
      "Roommate present — ISO HO 00 04 covers the named insured + resident relatives only. Each unrelated roommate should carry their own policy. The cleanest setup is each roommate at $300K liability minimum.",
    );
  }
  if (stressTestBumpedFloor) {
    notes.push(
      "Coverage D (loss-of-use) was raised above the standard 30%-of-C floor because the 90-day local cost-of-living stress test exceeded it. Verify against your specific lease and local rates.",
    );
  }
  const willScheduleAny = scheduledItems.some((s) => s.recommendation === "schedule");
  if (willScheduleAny) {
    notes.push(
      "One or more high-value categories exceeds an ISO sub-limit. We recommend scheduled-items endorsements (floaters) at appraised value. Scheduled coverage is broader (covers mysterious disappearance + full RC) and runs ~1.5% of scheduled value annually.",
    );
  }

  return {
    coverageC,
    coverageD,
    coverageE,
    coverageF,
    liabilityTier: tier,
    liabilityRecommendation,
    scheduledItems,
    totalScheduledRiderCostAnnual,
    lossOfUseStressTest: {
      monthlyDisplacementCost,
      ninetyDayRequirement,
      coverageDPctOfC: round4(coverageDPctOfC),
      sufficient,
    },
    estimatedAnnualPremium: {
      low: premLow,
      mid: premMid,
      high: premHigh,
    },
    notes,
  };
}

function sizeLiability(netWorth: number): {
  coverageE: number;
  tier: LiabilityTier;
  recommendation: string;
} {
  assertFinite(netWorth, "netWorth");
  if (netWorth < 250_000) {
    return {
      coverageE: 300_000,
      tier: "minimum",
      recommendation:
        "$300K liability — operator-grade floor. Even at modest net worth, defense costs alone on a serious bodily-injury claim can exceed $100K.",
    };
  }
  if (netWorth < 1_000_000) {
    return {
      coverageE: 500_000,
      tier: "moderate",
      recommendation:
        "$500K liability — moderate net-worth tier. Consider a personal umbrella policy ($1M for $200–$500/year) for additional protection above this underlying.",
    };
  }
  if (netWorth < 5_000_000) {
    return {
      coverageE: 500_000,
      tier: "high",
      recommendation:
        "$500K underlying + $1M–$3M personal umbrella. Most umbrella carriers require either 250/500/250 auto + 500K homeowners/renters underlying. The umbrella stacks above this rentersliability + auto liability.",
    };
  }
  return {
    coverageE: 500_000,
    tier: "veryHigh",
    recommendation:
      "$500K underlying + $5M+ umbrella. At this net-worth tier, also evaluate excess umbrella and asset-protection structures (irrevocable trusts, LLC ownership of high-attractive-nuisance assets) with a qualified attorney.",
  };
}

function sizeLiabilityLoad(tier: LiabilityTier): number {
  switch (tier) {
    case "minimum":
      return 30;
    case "moderate":
      return 45;
    case "high":
      return 60;
    case "veryHigh":
      return 80;
  }
}

function ceilToNearest(n: number, step: number): number {
  if (step <= 0) return n;
  return Math.ceil(n / step) * step;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}
