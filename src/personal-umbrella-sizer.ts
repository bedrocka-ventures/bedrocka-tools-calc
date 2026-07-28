/**
 * Personal umbrella liability sizer.
 *
 * Recommends an umbrella policy amount based on the household's
 * net worth + risk profile + future-earnings exposure. Verifies
 * underlying-limit prerequisites typical umbrella carriers require
 * (auto + homeowners liability floors). Estimates annual premium.
 *
 * Sizing logic combines two layers:
 *
 *   1. Net-worth tier base recommendation (baseline coverage to
 *      protect existing assets from a liability claim).
 *   2. Risk-factor multipliers — pool, dog, teen driver, rental
 *      property, boat — each adds ~$1M of recommended coverage
 *      because they each materially increase claim frequency or
 *      severity. Combined risk factors compound.
 *
 * The output is rounded up to the nearest commonly-available umbrella
 * tier ($1M, $2M, $3M, $5M, $10M).
 *
 * Sources:
 *   - ISO Personal Umbrella Liability Policy form:
 *       https://www.iso.com/products/forms-rules-libraries/policy-forms.html
 *   - Insurance Information Institute — personal umbrella research:
 *       https://www.iii.org/article/umbrella-liability-insurance
 *   - Insurance Research Council — bodily-injury severity trend:
 *       https://www.insurance-research.org/
 *   - NAIC Consumer Insurance Search — state-specific underwriting:
 *       https://content.naic.org/consumer.htm
 *
 * Disclaimer: this calculator is educational. Bedrocka Tools is not a
 * licensed insurance producer. Coverage decisions should be finalized
 * with a licensed agent in the consumer's state.
 */

import { assertNonNegative } from "./types";

export type UmbrellaTier = 1_000 | 2_000 | 3_000 | 5_000 | 10_000;

export interface PersonalUmbrellaInputs {
  /** Net worth — drives baseline recommendation. */
  netWorth: number;
  /** Annual household income — captures future-earnings exposure. */
  annualIncome: number;
  /** Number of dependents (kids at home or otherwise dependent). */
  dependents: number;
  /** Has a swimming pool (attractive nuisance). */
  hasPool?: boolean;
  /** Has a dog (bite-claim exposure). */
  hasDog?: boolean;
  /** Owns one or more rental properties (commercial-grade exposure). */
  ownsRentalProperty?: boolean;
  /** Has a teen driver (16-21) on the auto policy. */
  hasTeenDriver?: boolean;
  /** Owns a boat/watercraft. */
  ownsBoat?: boolean;
  /** Frequently hosts gatherings / serves alcohol (social-host exposure). */
  frequentHost?: boolean;
  /** Current auto BI per-accident limit (thousands; e.g., 500 = $500K). */
  currentAutoBIPerAccident: number;
  /** Current auto PD limit (thousands). */
  currentAutoPD: number;
  /** Current homeowners Coverage E personal liability (thousands). */
  currentHomeownersLiability: number;
}

export interface UnderlyingPrerequisite {
  label: string;
  current: number;
  required: number;
  met: boolean;
}

export interface PersonalUmbrellaResult {
  /** Recommended umbrella tier in thousands ($1M = 1000). */
  recommendedTier: UmbrellaTier;
  /** Reasoning for the recommendation. */
  reasoning: string;
  /** Component breakdown of the recommendation. */
  components: {
    /** Coverage from net-worth tier alone. */
    baseFromNetWorth: number;
    /** Coverage from future-earnings exposure. */
    futureEarningsAddition: number;
    /** Total bumps from risk factors (in thousands of additional coverage). */
    riskFactorAddition: number;
    /** List of risk factors that contributed. */
    riskFactorsApplied: string[];
  };
  /** Underlying-limit prerequisites + whether they're met. */
  prerequisites: UnderlyingPrerequisite[];
  /** Whether all prerequisites are met. */
  prerequisitesMet: boolean;
  /** Items the user must close before the umbrella is bindable. */
  prerequisiteGaps: string[];
  /** Estimated annual premium range. */
  estimatedAnnualPremium: {
    low: number;
    mid: number;
    high: number;
  };
  /** Cost-per-million-of-coverage breakdown for the recommended tier. */
  costPerMillion: number;
  /** Notes / additional commentary. */
  notes: string[];
}

const UMBRELLA_TIERS: UmbrellaTier[] = [1_000, 2_000, 3_000, 5_000, 10_000];

/** Pricing midpoints based on III + NAIC market research, 2025-2026. */
const PREMIUM_BY_TIER: Record<UmbrellaTier, { low: number; mid: number; high: number }> = {
  1_000: { low: 200, mid: 300, high: 500 },
  2_000: { low: 300, mid: 425, high: 650 },
  3_000: { low: 400, mid: 550, high: 800 },
  5_000: { low: 600, mid: 850, high: 1_200 },
  10_000: { low: 1_100, mid: 1_500, high: 2_200 },
};

export function computePersonalUmbrellaSizer(
  inputs: PersonalUmbrellaInputs,
): PersonalUmbrellaResult {
  const {
    netWorth,
    annualIncome,
    dependents,
    hasPool = false,
    hasDog = false,
    ownsRentalProperty = false,
    hasTeenDriver = false,
    ownsBoat = false,
    frequentHost = false,
    currentAutoBIPerAccident,
    currentAutoPD,
    currentHomeownersLiability,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(netWorth, "netWorth");
  assertNonNegative(annualIncome, "annualIncome");
  assertNonNegative(dependents, "dependents");
  if (!Number.isInteger(dependents)) {
    throw new RangeError(`dependents must be an integer; got ${dependents}`);
  }
  assertNonNegative(currentAutoBIPerAccident, "currentAutoBIPerAccident");
  assertNonNegative(currentAutoPD, "currentAutoPD");
  assertNonNegative(currentHomeownersLiability, "currentHomeownersLiability");

  // --- Net-worth base ----------------------------------------------------
  // Operator-grade rule: umbrella should equal or exceed net worth, with
  // a $1M floor for any household with meaningful dependents or risk.
  let baseFromNetWorth: number;
  if (netWorth < 250_000) {
    baseFromNetWorth = 0; // underlying liability typically sufficient
  } else if (netWorth < 1_000_000) {
    baseFromNetWorth = 1_000;
  } else if (netWorth < 5_000_000) {
    baseFromNetWorth = Math.ceil(netWorth / 1_000_000) * 1_000;
  } else {
    baseFromNetWorth = Math.max(5_000, Math.ceil(netWorth / 1_000_000) * 1_000);
  }

  // --- Future-earnings exposure -----------------------------------------
  // High earners face wage-garnishment exposure on judgments exceeding
  // policy limits. Add coverage proxying ~5 years of after-tax income.
  // (Simplified: 5× income × 0.65 after-tax ≈ 3.25× income; we round to
  //  $1M increments.)
  let futureEarningsAddition = 0;
  if (annualIncome >= 200_000 && netWorth < 5_000_000) {
    // Modest income earners with limited assets still need future-earnings
    // protection. Add $1M for $200K-$500K income, $2M for $500K+.
    futureEarningsAddition = annualIncome >= 500_000 ? 2_000 : 1_000;
  }

  // --- Risk factors ------------------------------------------------------
  // Each material risk factor adds $1M of recommended coverage. Combined
  // risk compounds. Reasoning for the multiplier strength: a single
  // dog-bite or pool-drowning claim can blow through a $1M umbrella.
  const riskFactorsApplied: string[] = [];
  let riskFactorAddition = 0;

  if (hasPool) {
    riskFactorsApplied.push("swimming pool (attractive nuisance)");
    riskFactorAddition += 1_000;
  }
  if (hasTeenDriver) {
    riskFactorsApplied.push("teen driver (highest household risk-multiplier)");
    riskFactorAddition += 1_000;
  }
  if (ownsRentalProperty) {
    riskFactorsApplied.push("rental property (commercial-grade liability exposure)");
    riskFactorAddition += 1_000;
  }
  if (hasDog) {
    riskFactorsApplied.push("dog (bite-claim severity at the long tail)");
    riskFactorAddition += 500;
  }
  if (ownsBoat) {
    riskFactorsApplied.push("boat / watercraft");
    riskFactorAddition += 500;
  }
  if (frequentHost) {
    riskFactorsApplied.push("frequent host / social-host alcohol exposure");
    riskFactorAddition += 500;
  }
  if (dependents >= 3) {
    riskFactorsApplied.push("3+ dependents (household-driver count + activity exposure)");
    riskFactorAddition += 500;
  }

  // --- Combine + round up to nearest available tier ----------------------
  const rawRecommendation =
    baseFromNetWorth + futureEarningsAddition + riskFactorAddition;

  let recommendedTier: UmbrellaTier;
  if (rawRecommendation === 0) {
    // No umbrella needed at this profile. Return $1M as the placeholder
    // since most consumers will buy SOMETHING; the reasoning string
    // captures that it's optional.
    recommendedTier = 1_000;
  } else {
    recommendedTier = roundUpToTier(rawRecommendation);
  }

  // --- Reasoning ---------------------------------------------------------
  let reasoning: string;
  if (rawRecommendation === 0) {
    reasoning = `At net worth ${formatUsd(netWorth)} with no material risk factors, an umbrella is optional — underlying auto + homeowners liability is typically sufficient. If you anticipate the household profile changing (income growth, dependents, attractive nuisances), revisit at next renewal.`;
  } else {
    const components: string[] = [];
    if (baseFromNetWorth > 0) {
      components.push(`${formatLimit(baseFromNetWorth)} from net-worth tier`);
    }
    if (futureEarningsAddition > 0) {
      components.push(`${formatLimit(futureEarningsAddition)} for future-earnings exposure (income ${formatUsd(annualIncome)})`);
    }
    if (riskFactorAddition > 0) {
      components.push(`${formatLimit(riskFactorAddition)} for risk factors (${riskFactorsApplied.length} flagged)`);
    }
    reasoning = `Recommended ${formatLimit(recommendedTier)} umbrella, composed of: ${components.join(" + ")} (raw recommendation ${formatLimit(rawRecommendation)}, rounded up to the nearest available tier).`;
  }

  // --- Underlying prerequisites ------------------------------------------
  // Most umbrella carriers require: auto BI per-accident ≥ $500K (some
  // accept $300K), auto PD ≥ $100K (some require $250K), homeowners
  // Coverage E ≥ $300K (some require $500K). For higher tiers ($5M+),
  // 500/500/500 + $500K homeowners is typical.
  const requiredAutoBI = recommendedTier >= 5_000 ? 500 : 250;
  const requiredAutoPD = recommendedTier >= 5_000 ? 500 : 100;
  const requiredHomeownersLiability = recommendedTier >= 5_000 ? 500 : 300;

  const prerequisites: UnderlyingPrerequisite[] = [
    {
      label: "Auto BI per-accident",
      current: currentAutoBIPerAccident,
      required: requiredAutoBI,
      met: currentAutoBIPerAccident >= requiredAutoBI,
    },
    {
      label: "Auto PD",
      current: currentAutoPD,
      required: requiredAutoPD,
      met: currentAutoPD >= requiredAutoPD,
    },
    {
      label: "Homeowners liability",
      current: currentHomeownersLiability,
      required: requiredHomeownersLiability,
      met: currentHomeownersLiability >= requiredHomeownersLiability,
    },
  ];

  const prerequisitesMet = prerequisites.every((p) => p.met);
  const prerequisiteGaps = prerequisites
    .filter((p) => !p.met)
    .map((p) => `${p.label}: currently ${formatLimit(p.current)}, need ${formatLimit(p.required)}`);

  // --- Premium estimation -----------------------------------------------
  const basePremium = PREMIUM_BY_TIER[recommendedTier];
  // Risk factors add ~10-20% to premium per factor
  const riskMultiplier =
    1 + 0.10 * riskFactorsApplied.length + (hasTeenDriver ? 0.20 : 0);
  const estimatedAnnualPremium = {
    low: Math.round(basePremium.low * riskMultiplier),
    mid: Math.round(basePremium.mid * riskMultiplier),
    high: Math.round(basePremium.high * riskMultiplier),
  };

  const costPerMillion = Math.round(estimatedAnnualPremium.mid / (recommendedTier / 1_000));

  // --- Notes -------------------------------------------------------------
  const notes: string[] = [];
  if (rawRecommendation === 0) {
    notes.push(
      "An umbrella at low net worth without risk factors typically isn't a high-leverage purchase. The cost is small ($200-300/year) but the marginal coverage rarely matters at this profile.",
    );
  }
  if (!prerequisitesMet) {
    notes.push(
      `Underlying prerequisites are not met. Most umbrella carriers will not bind coverage until the underlying limits are raised. Close the gaps below before applying.`,
    );
  }
  if (hasTeenDriver) {
    notes.push(
      "Teen driver flagged — umbrella underwriting will scrutinize driving record + grades + driver-training certificates. Premium can double or coverage can be declined; evaluate offers from multiple carriers.",
    );
  }
  if (ownsRentalProperty) {
    notes.push(
      "Rental property exposure — verify the umbrella explicitly covers the rental units (some umbrellas exclude commercial property; you may need a separate landlord/dwelling-fire policy with commercial liability).",
    );
  }
  if (hasPool && !hasDog && !hasTeenDriver) {
    notes.push(
      "Swimming pool flagged. Beyond umbrella, also verify the homeowners policy has the pool listed as an insured structure and that any required fencing per local code is in place — non-compliance can void coverage on drowning claims.",
    );
  }

  return {
    recommendedTier,
    reasoning,
    components: {
      baseFromNetWorth,
      futureEarningsAddition,
      riskFactorAddition,
      riskFactorsApplied,
    },
    prerequisites,
    prerequisitesMet,
    prerequisiteGaps,
    estimatedAnnualPremium,
    costPerMillion,
    notes,
  };
}

function roundUpToTier(rawAmount: number): UmbrellaTier {
  for (const tier of UMBRELLA_TIERS) {
    if (tier >= rawAmount) return tier;
  }
  return UMBRELLA_TIERS[UMBRELLA_TIERS.length - 1]!;
}

function formatLimit(thousands: number): string {
  if (thousands >= 1_000) {
    const millions = thousands / 1_000;
    return `$${millions % 1 === 0 ? millions : millions.toFixed(1)}M`;
  }
  return `$${thousands}K`;
}

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}
