/**
 * QBI deduction calculator — IRC §199A 20% Qualified Business Income deduction.
 *
 * Models the §199A deduction a pass-through business owner (Schedule C sole
 * proprietor, single-member LLC, S-Corp shareholder, partnership partner) takes
 * on the personal 1040. This is a PURE-MATH ESTIMATOR — it computes a deduction
 * from the inputs plus user-overridable, year-stamped thresholds. It is NOT tax
 * advice, NOT a filing-ready figure, and NEVER prescriptive about what you
 * "should" do. It is a simplified §199A model (see Simplifications below).
 *
 * The deduction, in one line:
 *
 *   QBI deduction = 20% × min(QBI, taxable income before QBI − net capital gains)
 *                   — then capped/phased by the wage-and-property limit and,
 *                   for SSTBs, the income phase-out.
 *
 * Detail — the four regimes (2025 thresholds, year-stamped, user-overridable):
 *
 *   incomeLimitBase  = max(0, taxableIncomeBeforeQbi − netCapitalGains)
 *   tentativeDeduction = 0.20 × min(qbi, incomeLimitBase)
 *   wageAndPropertyLimit = max(0.50 × w2Wages, 0.25 × w2Wages + 0.025 × ubia)
 *   excess = taxableIncomeBeforeQbi − thresholdStart
 *
 *   1. BELOW THRESHOLD (excess <= 0) — appliedLimitation "none":
 *      No wage limit. SSTBs still qualify. The deduction is simply the
 *      tentative 20%, capped only by the overall 20%-of-taxable-income limit
 *      (which the incomeLimitBase already enforces inside `tentativeDeduction`).
 *        qbiDeduction = tentativeDeduction
 *
 *   2. FULLY ABOVE THRESHOLD + phaseOutRange (excess >= phaseOutRange):
 *      Full limitation applies.
 *        - SSTB  → deduction = 0 (the SSTB carve-out fully eliminates QBI for
 *                  a specified service trade once above the upper threshold).
 *                  appliedLimitation "sstb-phaseout-full".
 *        - non-SSTB → qbiDeduction = min(tentativeDeduction, wageAndPropertyLimit)
 *                  appliedLimitation "full-limit".
 *
 *   3. IN THE PHASE-IN RANGE (0 < excess < phaseOutRange) —
 *      appliedLimitation "phase-in":
 *        pct = excess / phaseOutRange   (0 → 1 as income rises through the band)
 *        - non-SSTB → the wage/property limitation phases IN proportionally:
 *            reduction = (tentativeDeduction − min(tentative, wageLimit)) × pct
 *            qbiDeduction = tentativeDeduction − reduction
 *          At pct = 0 the deduction is full; at pct = 1 it equals the wage limit.
 *        - SSTB → the qualifying amounts phase OUT proportionally. We apply the
 *            "applicable percentage" = 1 − pct to qbi, w2Wages, and ubia, then
 *            run the limited calculation on the reduced figures. (See the
 *            Simplification note on the SSTB phase-in below.)
 *
 * Wage-and-property limit, in detail:
 *   wageAndPropertyLimit = the GREATER of
 *     (a) 50% of W-2 wages the business paid, or
 *     (b) 25% of W-2 wages + 2.5% of the unadjusted basis immediately after
 *         acquisition (UBIA) of qualified property.
 *   For a sole proprietor with no employees and no significant assets this is
 *   typically $0 — which is exactly why a high-income service operator above
 *   the threshold with no W-2 wages can see the deduction zero out.
 *
 * effectiveQbiRatePct = qbiDeduction / qbi × 100 (0 when qbi is 0). This is the
 * deduction as a share of QBI — it tops out at 20% and falls as limits bite.
 *
 * Simplifications (this is a SIMPLIFIED §199A model — verify with a CPA/EA):
 *   - No aggregation of multiple trades or businesses (Treas. Reg. §1.199A-4).
 *   - No REIT dividends or qualified PTP income component.
 *   - No agricultural/horticultural cooperative patron reduction.
 *   - The SSTB phase-in is a documented approximation: the "reduce qbi/wages/
 *     ubia by the applicable percentage, then apply the limited calc"
 *     mechanism captures the direction and magnitude of the phase-out but is
 *     not the exact line-by-line §1.199A-1(d)(2) two-step computation.
 *   - 2025 threshold defaults: single $197,300 / MFJ $394,600, with a phase-out
 *     range of $50,000 single / $100,000 MFJ. These are year-stamped and
 *     USER-OVERRIDABLE — they change annually; verify the current-year values.
 *
 * Sources (used as dated context, not as tax advice):
 *   - IRC §199A — Qualified Business Income deduction:
 *       https://www.law.cornell.edu/uscode/text/26/199A
 *   - Treas. Reg. §1.199A-1 — operational rules:
 *       https://www.law.cornell.edu/cfr/text/26/1.199A-1
 *
 * Disclaimer: this calculator is an educational ESTIMATE — not tax advice.
 * Consult a licensed CPA, Enrolled Agent, or tax attorney before relying on any
 * figure for a filing decision. State treatment may differ from the federal
 * rule.
 */

import { assertFinite, assertNonNegative } from "./types";

export type QbiFilingStatus = "single" | "mfj";

export interface QbiDeductionInputs {
  /** Qualified business income (Schedule C net / S-Corp pass-through). >= 0. */
  qbi: number;
  /**
   * Taxable income before the QBI deduction, after all other deductions
   * (e.g. the standard or itemized deduction). >= 0. Drives both the overall
   * income limit and the §199A threshold test.
   */
  taxableIncomeBeforeQbi: number;
  /**
   * Net capital gains (plus qualified dividends) excluded from the income-limit
   * base. Optional; default 0. >= 0.
   */
  netCapitalGains?: number;
  /**
   * Whether the QBI comes from a trade or business the taxpayer is ACTIVE in.
   * Gates the §199A(i) $400 minimum, which only an "applicable taxpayer" gets.
   * Defaults TRUE — this module's callers are solo operators modelling their
   * own business. Set false for purely passive QBI.
   */
  activeQbi?: boolean;
  /** Filing status — sets the default threshold and phase-out range. */
  filingStatus: QbiFilingStatus;
  /**
   * Specified Service Trade or Business flag. Optional; default false. When
   * true, the deduction phases out (and is fully eliminated above the band).
   */
  isSSTB?: boolean;
  /**
   * W-2 wages paid by the business, for the wage limitation. Optional;
   * default 0. >= 0.
   */
  w2Wages?: number;
  /**
   * Unadjusted basis immediately after acquisition (UBIA) of qualified
   * property, for the 2.5%-of-UBIA prong. Optional; default 0. >= 0.
   */
  ubia?: number;
  /**
   * Income threshold where limitations begin to phase in. Optional; defaults
   * by filingStatus (single $197,300 / MFJ $394,600 — 2025). User-overridable.
   */
  thresholdStart?: number;
  /**
   * Width of the phase-in band above the threshold. Optional; defaults by
   * filingStatus (single $50,000 / MFJ $100,000 — 2025). User-overridable.
   */
  phaseOutRange?: number;
}

/** Which §199A regime governed the final deduction. */
export type QbiAppliedLimitation =
  | "none"
  | "phase-in"
  | "full-limit"
  | "sstb-phaseout-full"
  /** §199A(i) minimum floor applied (Pub. L. 119-21 §70105(b)(1)). */
  | "section-199a-i-minimum";

export interface QbiDeductionResult {
  /** 20% × min(qbi, incomeLimitBase) — before wage/SSTB limits. */
  tentativeDeduction: number;
  /** taxableIncomeBeforeQbi − netCapitalGains (floored at 0). */
  incomeLimitBase: number;
  /** max(50% × w2Wages, 25% × w2Wages + 2.5% × ubia). */
  wageAndPropertyLimit: number;
  /** Which limitation regime applied. */
  appliedLimitation: QbiAppliedLimitation;
  /**
   * TRUE when the §199A(i) $400 minimum raised the deduction above the computed
   * amount (Pub. L. 119-21 §70105(b)(1)). Surfaced so a UI can say WHY the
   * number is $400 rather than the arithmetic the user expected.
   */
  minimumApplied: boolean;
  /** Final QBI deduction after all limits (2 dp). */
  qbiDeduction: number;
  /** qbiDeduction / qbi × 100 (0 when qbi is 0) (2 dp). */
  effectiveQbiRatePct: number;
}

/** The statutory 20% QBI rate. */
export const QBI_RATE = 0.2;

/*
 * §199A DID NOT SUNSET — corrected 2026-07-28.
 *
 * This module defaulted to 2025 figures and the site described §199A as
 * "scheduled to expire after 2025". Public Law 119-21 §70105 changed all of it,
 * effective for taxable years beginning after 2025-12-31:
 *
 *   §70105(b)(1) — REPEALED the termination. Old §199A(i) read "This section
 *                  shall not apply to taxable years beginning after December 31,
 *                  2025"; it is now a $400 MINIMUM deduction for active QBI.
 *   §70105(a)    — WIDENED the phase-in band from $50,000/$100,000 to
 *                  $75,000/$150,000.
 *
 * The band change is not cosmetic: every taxpayer inside the phase-in range got
 * a materially different deduction for 2026, and this module was still
 * computing the 2025 answer. Verified against the statute text (26 U.S.C.
 * §199A, amendment notes) and IRS Rev. Proc. 2025-32 §3.26, whose published
 * 2026 phase-in tops confirm the arithmetic exactly:
 *   MFJ    $553,500 − $403,500 = $150,000 ✓
 *   Single $276,750 − $201,750 = $75,000  ✓
 *
 * ⚠️ Note the IRS's own "Qualified business income deduction" newsroom page
 * still said "ending on or before December 31, 2025" when this was written.
 * The statute and the Rev. Proc. are the sources; a summary page is not.
 */

/** 2026 §199A threshold — single / all other returns. Rev. Proc. 2025-32 §3.26. */
export const QBI_THRESHOLD_2026_SINGLE = 201_750;
/** 2026 §199A threshold — married filing jointly. Rev. Proc. 2025-32 §3.26. */
export const QBI_THRESHOLD_2026_MFJ = 403_500;
/** 2026 phase-in band width — single. Pub. L. 119-21 §70105(a). */
export const QBI_PHASEIN_2026_SINGLE = 75_000;
/** 2026 phase-in band width — MFJ. Pub. L. 119-21 §70105(a). */
export const QBI_PHASEIN_2026_MFJ = 150_000;

/**
 * §199A(i) minimum deduction for active QBI, added by Pub. L. 119-21
 * §70105(b)(1) for taxable years beginning after 2025-12-31: an "applicable
 * taxpayer" deducts the GREATER of the computed amount or $400. Both figures
 * are inflation-adjusted for taxable years beginning after 2026 (base 2025).
 */
export const QBI_MINIMUM_DEDUCTION_2026 = 400;
/** §199A(i)(2)(A): "applicable taxpayer" = aggregate ACTIVE QBI ≥ $1,000. */
export const QBI_MINIMUM_ACTIVE_QBI_FLOOR_2026 = 1_000;

/** 2025 §199A threshold — single. Historical; see the note above. */
export const QBI_THRESHOLD_2025_SINGLE = 197_300;
/** 2025 §199A threshold — married filing jointly. Historical. */
export const QBI_THRESHOLD_2025_MFJ = 394_600;
/** 2025 phase-in band width — single. Historical (widened to $75k for 2026). */
export const QBI_PHASEOUT_SINGLE = 50_000;
/** 2025 phase-in band width — MFJ. Historical (widened to $150k for 2026). */
export const QBI_PHASEOUT_MFJ = 100_000;

export function computeQbiDeduction(inputs: QbiDeductionInputs): QbiDeductionResult {
  const {
    qbi,
    taxableIncomeBeforeQbi,
    netCapitalGains = 0,
    filingStatus,
    isSSTB = false,
    w2Wages = 0,
    ubia = 0,
    thresholdStart = filingStatus === "mfj" ? QBI_THRESHOLD_2026_MFJ : QBI_THRESHOLD_2026_SINGLE,
    phaseOutRange = filingStatus === "mfj" ? QBI_PHASEIN_2026_MFJ : QBI_PHASEIN_2026_SINGLE,
    activeQbi = true,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(qbi, "qbi");
  assertNonNegative(taxableIncomeBeforeQbi, "taxableIncomeBeforeQbi");
  assertNonNegative(netCapitalGains, "netCapitalGains");
  assertNonNegative(w2Wages, "w2Wages");
  assertNonNegative(ubia, "ubia");

  assertFinite(thresholdStart, "thresholdStart");
  if (thresholdStart < 0) {
    throw new RangeError(`thresholdStart must be >= 0; got ${thresholdStart}`);
  }
  assertFinite(phaseOutRange, "phaseOutRange");
  if (phaseOutRange <= 0) {
    throw new RangeError(`phaseOutRange must be > 0; got ${phaseOutRange}`);
  }

  if (filingStatus !== "single" && filingStatus !== "mfj") {
    throw new RangeError(`filingStatus must be "single" or "mfj"; got ${String(filingStatus)}`);
  }

  // --- Common figures ----------------------------------------------------
  // The overall income limit: the deduction can never exceed 20% of taxable
  // income reduced by net capital gains.
  const incomeLimitBase = Math.max(0, taxableIncomeBeforeQbi - netCapitalGains);
  const tentativeDeduction = QBI_RATE * Math.min(qbi, incomeLimitBase);

  // Wage-and-property limit: greater of the 50%-W-2 prong or the
  // 25%-W-2 + 2.5%-UBIA prong.
  const wageAndPropertyLimit = Math.max(0.5 * w2Wages, 0.25 * w2Wages + 0.025 * ubia);

  const excess = taxableIncomeBeforeQbi - thresholdStart;

  let qbiDeduction: number;
  let appliedLimitation: QbiAppliedLimitation;
  /*
   * QBI that counts toward the §199A(i)(2)(A) "$1,000 of active QUALIFIED
   * business income" test — which is not the same as the `qbi` input.
   *
   * Under §199A(d)(3), an SSTB stops being a qualified trade or business as
   * taxable income rises: partially through the phase-in band, entirely above
   * it. Income from a business that is not qualified is not QBI, so a taxpayer
   * whose only business is a fully-phased-out SSTB has $0 of qualified QBI and
   * is NOT an applicable taxpayer — no $400 floor. Testing the raw input here
   * would hand $400 to exactly the taxpayer Congress excluded.
   * (Caught by CodeRabbit on bedrocka-tools-calc#4.)
   */
  let qualifiedQbiForMinimum = qbi;

  if (excess <= 0) {
    // --- Regime 1: below the threshold -----------------------------------
    // No wage limit; SSTBs still qualify. Just the tentative 20% (already
    // capped by the income-limit base inside `tentativeDeduction`).
    qbiDeduction = tentativeDeduction;
    appliedLimitation = "none";
  } else if (excess >= phaseOutRange) {
    // --- Regime 2: fully above the threshold + range ---------------------
    if (isSSTB) {
      // SSTB carve-out fully eliminates the deduction above the band — and with
      // it the qualified status of the income, so none of it counts toward the
      // §199A(i) applicable-taxpayer test.
      qbiDeduction = 0;
      appliedLimitation = "sstb-phaseout-full";
      qualifiedQbiForMinimum = 0;
    } else {
      // Non-SSTB: capped at the wage-and-property limit.
      qbiDeduction = Math.min(tentativeDeduction, wageAndPropertyLimit);
      appliedLimitation = "full-limit";
    }
  } else {
    // --- Regime 3: inside the phase-in band ------------------------------
    const pct = excess / phaseOutRange; // 0 (bottom) → 1 (top)
    appliedLimitation = "phase-in";

    if (!isSSTB) {
      // The wage/property limitation phases IN proportionally. At pct = 0 the
      // full tentative deduction stands; at pct = 1 it equals the wage limit.
      const fullyLimited = Math.min(tentativeDeduction, wageAndPropertyLimit);
      const reduction = (tentativeDeduction - fullyLimited) * pct;
      qbiDeduction = tentativeDeduction - reduction;
    } else {
      // SSTB: the qualifying amounts phase OUT proportionally. Apply the
      // applicable percentage (1 − pct) to qbi, wages, and UBIA, then run the
      // limited calc on the reduced figures. (Documented simplification of the
      // exact §1.199A-1(d)(2) two-step computation — captures direction and
      // magnitude of the SSTB phase-in.)
      const applicablePct = 1 - pct;
      const reducedQbi = qbi * applicablePct;
      // Only the applicable percentage remains QUALIFIED inside the band.
      qualifiedQbiForMinimum = reducedQbi;
      const reducedW2 = w2Wages * applicablePct;
      const reducedUbia = ubia * applicablePct;

      const reducedTentative = QBI_RATE * Math.min(reducedQbi, incomeLimitBase);
      const reducedWageLimit = Math.max(0.5 * reducedW2, 0.25 * reducedW2 + 0.025 * reducedUbia);
      qbiDeduction = Math.min(reducedTentative, reducedWageLimit);
    }
  }

  /*
   * §199A(i) minimum, added by Pub. L. 119-21 §70105(b)(1). An applicable
   * taxpayer — aggregate ACTIVE QBI of at least $1,000 — deducts the greater of
   * the computed amount or $400.
   *
   * `activeQbi` defaults TRUE because this module's callers are solo operators
   * modelling their own trade or business. A taxpayer whose QBI is purely
   * passive is not an "applicable taxpayer"; pass `activeQbi: false` so the
   * floor does not apply, rather than getting a $400 deduction they cannot take.
   */
  const minimumApplied =
    activeQbi &&
    qualifiedQbiForMinimum >= QBI_MINIMUM_ACTIVE_QBI_FLOOR_2026 &&
    qbiDeduction < QBI_MINIMUM_DEDUCTION_2026;
  if (minimumApplied) {
    qbiDeduction = QBI_MINIMUM_DEDUCTION_2026;
    appliedLimitation = "section-199a-i-minimum";
  }

  const effectiveQbiRatePct = qbi > 0 ? (qbiDeduction / qbi) * 100 : 0;

  return {
    minimumApplied,
    tentativeDeduction: round2(tentativeDeduction),
    incomeLimitBase: round2(incomeLimitBase),
    wageAndPropertyLimit: round2(wageAndPropertyLimit),
    appliedLimitation,
    qbiDeduction: round2(qbiDeduction),
    effectiveQbiRatePct: round2(effectiveQbiRatePct),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
