/**
 * IRMAA Lookback Planner — Medicare premium-surcharge tier lookup with the
 * 2-year lookback and Roth-conversion cliff analysis.
 *
 * Medicare charges higher Part B and Part D premiums to beneficiaries whose
 * income exceeds documented thresholds. The surcharge is the Income-Related
 * Monthly Adjustment Amount (IRMAA), and it is a STEP FUNCTION: crossing a tier
 * boundary by a single dollar raises the surcharge on the ENTIRE premium for
 * the full year — there is no gradual phase-in. SSA sets your tier from the
 * federal tax return filed roughly two years prior, so a Roth conversion you
 * run in year Y does not touch your year-Y premiums but fully shows up in the
 * IRMAA calculation for year Y + 2.
 *
 * This is a PURE-MATH ESTIMATOR. Given a MAGI, a filing status, and an optional
 * proposed conversion amount, it computes:
 *
 *   1. The IRMAA tier your base MAGI lands in (highest tier whose floor ≤ MAGI).
 *      Tier index 0 is the no-surcharge tier (floor 0, $0 surcharge).
 *
 *   2. The annual IRMAA surcharge at that tier, per person:
 *        annualSurcharge = (partBMonthly + partDMonthly) × 12
 *      These are the IRMAA amounts ABOVE the standard base premium, not the
 *      total premium.
 *
 *   3. The post-conversion MAGI (magi + conversionAmount), its tier, and its
 *      annual surcharge — then the increase the conversion causes:
 *        surchargeIncrease = postConversionAnnualSurcharge − baseAnnualSurcharge
 *      This is the cost of the conversion's IRMAA impact, per person, for ONE
 *      year of premiums (the year that lands two years after the conversion).
 *
 *   4. Whether the conversion crosses into a higher tier (crossesTier), and how
 *      many dollars of headroom remain before the next tier above the base tier
 *      (headroomToNextTier; 0 if the base MAGI is already in the top tier).
 *
 *   5. The affected premium year — conversionYear + 2 — i.e. the 2-year lookback.
 *
 * On the tier schedules: IRMAA_TIERS_2026_SINGLE and IRMAA_TIERS_2026_MFJ are
 * DOCUMENTED, YEAR-STAMPED representative 2026 CMS figures (5 surcharge tiers
 * above the base). Thresholds key off MAGI from two years prior. They are
 * exposed as a user-overridable `tiers` input — defaults, not asserted current
 * facts. CMS publishes the official thresholds and surcharge amounts annually
 * and adjusts them; VERIFY CURRENT-YEAR CMS FIGURES before relying on any
 * number here.
 *
 * Sources (used as dated context, not as a personal determination):
 *   - SSA / CMS IRMAA tables — 42 CFR §408.2 (the regulation behind the
 *     income-related premium adjustment):
 *       https://www.ecfr.gov/current/title-42/chapter-IV/subchapter-B/part-408/subpart-C/section-408.2
 *   - Medicare.gov — Part B costs (standard premium + IRMAA surcharge table):
 *       https://www.medicare.gov/your-medicare-costs/part-b-costs
 *   - Medicare.gov — Part D costs (Part D IRMAA surcharge by income):
 *       https://www.medicare.gov/drug-coverage-part-d/costs-for-medicare-drug-coverage
 *   - CMS — Part B premium / income-related premium documentation:
 *       https://www.cms.gov/medicare/health-drug-plans/part-b-costs
 *
 * Disclaimer: this calculator is an estimator, NOT tax or medical advice. It
 * does not produce an official SSA IRMAA determination, does not model an
 * appeal (Form SSA-44), and treats each beneficiary independently (IRMAA is
 * per-person; a married-filing-jointly household where both spouses are on
 * Medicare faces this surcharge twice). Consult a CPA or Enrolled Agent — and
 * verify current-year CMS figures — before executing any conversion.
 */

import { assertFinite, assertNonNegative } from "./types";

export type IrmaaFilingStatus = "single" | "mfj";

export interface IrmaaTier {
  /** MAGI floor for this tier (inclusive). Tier 0 has floor 0. */
  floor: number;
  /** Monthly Part B IRMAA surcharge at this tier (above the standard base premium). */
  partBMonthly: number;
  /** Monthly Part D IRMAA surcharge at this tier (added to the plan's base premium). */
  partDMonthly: number;
}

export interface IrmaaLookbackInputs {
  /** Modified AGI in the lookback/conversion year, BEFORE any conversion. Must be >= 0. */
  magi: number;
  /** Filing status — IRMAA thresholds differ markedly between single and MFJ. */
  filingStatus: IrmaaFilingStatus;
  /** Proposed Roth conversion added to MAGI to test cliff-crossing. Optional; defaults to 0. */
  conversionAmount?: number;
  /** Calendar year of the conversion. Premiums affected = conversionYear + 2. Defaults to 2025. */
  conversionYear?: number;
  /**
   * Tier schedule (ascending by floor). Optional; defaults to the documented
   * year-stamped 2026 CMS schedule for the given filingStatus. User-overridable.
   */
  tiers?: IrmaaTier[];
}

export interface IrmaaResult {
  /** Premium year affected by this MAGI — conversionYear + 2 (the 2-year lookback). */
  affectedPremiumYear: number;
  /** Tier index for the base MAGI. 0 = no surcharge. */
  baseTierIndex: number;
  /** Annual IRMAA surcharge at the base tier, per person: (partB + partD monthly) × 12. */
  baseAnnualSurcharge: number;
  /** MAGI after adding the conversion (magi + conversionAmount). */
  postConversionMagi: number;
  /** Tier index for the post-conversion MAGI. */
  postConversionTierIndex: number;
  /** Annual IRMAA surcharge at the post-conversion tier, per person. */
  postConversionAnnualSurcharge: number;
  /** post − base: the conversion's IRMAA impact, per person, for one year. */
  surchargeIncrease: number;
  /** True when the conversion pushes MAGI into a higher tier than the base. */
  crossesTier: boolean;
  /** Dollars of MAGI before the next tier above the base tier (0 if at the top). */
  headroomToNextTier: number;
}

/**
 * Documented, year-stamped representative 2026 IRMAA schedule for SINGLE filers.
 * Tier 0 is the standard, no-surcharge tier (floor 0, $0). Thresholds key off
 * MAGI from two years prior. These are 2026 CMS figures — verify current-year
 * amounts; CMS adjusts annually.
 */
export const IRMAA_TIERS_2026_SINGLE: IrmaaTier[] = [
  { floor: 0, partBMonthly: 0, partDMonthly: 0 },
  { floor: 106_000, partBMonthly: 74.0, partDMonthly: 13.7 },
  { floor: 133_000, partBMonthly: 185.0, partDMonthly: 35.3 },
  { floor: 167_000, partBMonthly: 295.9, partDMonthly: 57.0 },
  { floor: 200_000, partBMonthly: 406.9, partDMonthly: 78.6 },
  { floor: 500_000, partBMonthly: 443.9, partDMonthly: 85.8 },
];

/**
 * Documented, year-stamped representative 2026 IRMAA schedule for MARRIED-
 * FILING-JOINTLY filers. Thresholds are roughly double the single thresholds
 * through the upper tiers (top tier is $750,000 for MFJ vs $500,000 single).
 * Surcharge amounts are per person — an MFJ household with both spouses on
 * Medicare faces the surcharge twice. 2026 CMS figures — verify current-year
 * amounts.
 */
export const IRMAA_TIERS_2026_MFJ: IrmaaTier[] = [
  { floor: 0, partBMonthly: 0, partDMonthly: 0 },
  { floor: 212_000, partBMonthly: 74.0, partDMonthly: 13.7 },
  { floor: 266_000, partBMonthly: 185.0, partDMonthly: 35.3 },
  { floor: 334_000, partBMonthly: 295.9, partDMonthly: 57.0 },
  { floor: 400_000, partBMonthly: 406.9, partDMonthly: 78.6 },
  { floor: 750_000, partBMonthly: 443.9, partDMonthly: 85.8 },
];

const DEFAULT_CONVERSION_YEAR = 2025;
const LOOKBACK_YEARS = 2;

/** Default tier schedule for a filing status (documented 2026 CMS figures). */
function defaultTiersFor(filingStatus: IrmaaFilingStatus): IrmaaTier[] {
  return filingStatus === "mfj" ? IRMAA_TIERS_2026_MFJ : IRMAA_TIERS_2026_SINGLE;
}

/** Index of the highest tier whose floor ≤ magi (linear scan; schedule is short and ascending). */
function tierIndexForMagi(magi: number, tiers: IrmaaTier[]): number {
  let idx = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (magi >= tiers[i]!.floor) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

/** Annual IRMAA surcharge at a tier, per person: (Part B + Part D monthly) × 12. */
function annualSurchargeAt(tier: IrmaaTier): number {
  return (tier.partBMonthly + tier.partDMonthly) * 12;
}

export function computeIrmaaLookback(inputs: IrmaaLookbackInputs): IrmaaResult {
  const {
    magi,
    filingStatus,
    conversionAmount = 0,
    conversionYear = DEFAULT_CONVERSION_YEAR,
    tiers = defaultTiersFor(filingStatus),
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(magi, "magi");
  assertNonNegative(conversionAmount, "conversionAmount");

  if (filingStatus !== "single" && filingStatus !== "mfj") {
    throw new RangeError(`filingStatus must be "single" or "mfj"; got ${String(filingStatus)}`);
  }

  assertFinite(conversionYear, "conversionYear");
  if (!Number.isInteger(conversionYear) || conversionYear < 1900 || conversionYear > 2200) {
    throw new RangeError(
      `conversionYear must be an integer between 1900 and 2200; got ${conversionYear}`,
    );
  }

  if (!Array.isArray(tiers) || tiers.length === 0) {
    throw new RangeError("tiers must be a non-empty array of IrmaaTier objects");
  }
  tiers.forEach((tier, i) => {
    assertNonNegative(tier.floor, `tiers[${i}].floor`);
    assertNonNegative(tier.partBMonthly, `tiers[${i}].partBMonthly`);
    assertNonNegative(tier.partDMonthly, `tiers[${i}].partDMonthly`);
    if (i > 0 && tier.floor <= tiers[i - 1]!.floor) {
      throw new RangeError(
        `tiers must be sorted by ascending floor; tiers[${i}].floor (${tier.floor}) is not above tiers[${i - 1}].floor (${tiers[i - 1]!.floor})`,
      );
    }
  });

  // --- Lookups -----------------------------------------------------------
  const affectedPremiumYear = conversionYear + LOOKBACK_YEARS;

  const baseTierIndex = tierIndexForMagi(magi, tiers);
  const baseAnnualSurcharge = annualSurchargeAt(tiers[baseTierIndex]!);

  const postConversionMagi = magi + conversionAmount;
  const postConversionTierIndex = tierIndexForMagi(postConversionMagi, tiers);
  const postConversionAnnualSurcharge = annualSurchargeAt(tiers[postConversionTierIndex]!);

  const surchargeIncrease = postConversionAnnualSurcharge - baseAnnualSurcharge;
  const crossesTier = postConversionTierIndex > baseTierIndex;

  // Headroom: dollars of MAGI before the next tier ABOVE the base tier.
  // 0 if the base MAGI is already in the top tier.
  const nextTier = tiers[baseTierIndex + 1];
  const headroomToNextTier = nextTier ? Math.max(0, nextTier.floor - magi) : 0;

  return {
    affectedPremiumYear,
    baseTierIndex,
    baseAnnualSurcharge: round2(baseAnnualSurcharge),
    postConversionMagi: round2(postConversionMagi),
    postConversionTierIndex,
    postConversionAnnualSurcharge: round2(postConversionAnnualSurcharge),
    surchargeIncrease: round2(surchargeIncrease),
    crossesTier,
    headroomToNextTier: round2(headroomToNextTier),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
