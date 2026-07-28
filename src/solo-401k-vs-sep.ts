/**
 * Solo 401(k) vs SEP-IRA — maximum-contribution comparator.
 *
 * For a self-employed operator with no common-law employees, this estimates the
 * MAXIMUM annual retirement contribution allowed under each of the two plans
 * that share the same net self-employment earnings, then says which plan lets
 * you put away more. This is a PURE-MATH estimator — it computes contribution
 * ceilings from the inputs plus the user-overridable, year-stamped statutory
 * limits. It is NOT tax advice, NOT a custodian quote, and NOT prescriptive.
 *
 * Why Solo 401(k) usually wins below ~$300K of net SE earnings:
 *
 *   A Solo 401(k) total is built from TWO parts that stack:
 *     1. An employee elective deferral (IRC §402(g)) — a flat dollar amount
 *        ($23,500 for 2025; +$7,500 catch-up at age 50+) that does NOT scale
 *        with income.
 *     2. An employer profit-sharing contribution — for a self-employed person,
 *        the EFFECTIVE rate is 20% of net SE earnings, not 25%. (The statute
 *        says "25% of compensation," but a sole proprietor's contribution
 *        reduces the very compensation it is figured on, so 25% / (1 + 25%) =
 *        20% of net SE earnings. See IRS Pub 560, the "Rate Worksheet for
 *        Self-Employed" / Deduction Worksheet.)
 *   The combined Solo 401(k) total is then capped at the §415(c) overall limit
 *   ($70,000 for 2025; the age-50+ catch-up rides ON TOP, so $77,500 at 50+).
 *
 *   A SEP-IRA has only the employer-side part — the SAME 20% effective rate on
 *   net SE earnings — and NO employee deferral and NO catch-up. So a SEP-IRA
 *   caps at the base §415(c) limit ($70,000 for 2025) regardless of age.
 *
 *   Below the convergence income, the Solo 401(k)'s flat employee deferral is
 *   pure additional headroom the SEP-IRA cannot match. As net SE earnings climb,
 *   the 20% employer piece grows until BOTH plans bump the §415(c) ceiling — at
 *   which point the two converge (the Solo 401(k) at $70K/$77.5K, the SEP-IRA at
 *   $70K) and the gap narrows or disappears.
 *
 * The math, per plan (defaults are the 2025 statutory figures, all overridable):
 *
 *   age50Plus            = age >= 50
 *   effectiveTotalLimit  = totalContributionLimit + (age50Plus ? catchUpLimit : 0)
 *   employeeDeferralCap  = employeeDeferralLimit + (age50Plus ? catchUpLimit : 0)
 *
 *   SOLO 401(k):
 *     employeeDeferral   = max(0, min(employeeDeferralCap − w2DeferralElsewhere,
 *                                     netSelfEmploymentEarnings))
 *     employerPortion    = min(employerRatePct% × netSelfEmploymentEarnings,
 *                              effectiveTotalLimit − employeeDeferral)
 *     solo401kTotal      = min(employeeDeferral + employerPortion, effectiveTotalLimit)
 *
 *   SEP-IRA (employer-side only, no §402(g) deferral, no §414(v) catch-up):
 *     sepIraTotal        = min(employerRatePct% × netSelfEmploymentEarnings,
 *                              totalContributionLimit)
 *
 *   difference           = solo401kTotal − sepIraTotal
 *   betterPlan           = "solo-401k" | "sep-ira" | "tie"  (by sign of difference)
 *   bothCapAtLimit       = solo401kTotal === effectiveTotalLimit
 *                          && sepIraTotal === totalContributionLimit
 *
 * On the §402(g) cross-plan deferral cap: the employee elective-deferral limit
 * is per-PERSON across ALL §401(k)/§403(b) plans in a year — not per-plan. If
 * you also defer into a W-2 employer's 401(k), those dollars (`w2DeferralElsewhere`)
 * eat into the same cap, so the Solo 401(k)'s own deferral room shrinks by that
 * amount. A SEP-IRA's employer contribution is independent of the §402(g) cap, so
 * `w2DeferralElsewhere` does NOT touch the SEP-IRA figure.
 *
 * IMPORTANT — what this does NOT do:
 *   - It does NOT reduce self-employment tax. SE tax (IRC §1401) is figured on
 *     net Schedule C income BEFORE any retirement contribution; these plans
 *     reduce income/federal taxable income, not the SE-tax base.
 *   - It does NOT compute the net-SE-earnings base for you. The input
 *     `netSelfEmploymentEarnings` is the IRS Pub 560 base = net profit MINUS
 *     one-half of self-employment tax. Bring that number; don't pass gross.
 *   - It does NOT handle Roth vs. Traditional, common-law employees (which break
 *     the "solo" assumption), state-level treatment, or backdating deadlines.
 *
 * Year stamp: the defaults are the 2025 figures (EMPLOYEE_DEFERRAL_LIMIT_2025,
 * CATCH_UP_LIMIT_2025, TOTAL_CONTRIBUTION_LIMIT_2025). Limits are indexed by the
 * IRS annually — verify the figures for YOUR contribution year and override the
 * inputs accordingly.
 *
 * Sources (used as dated context, not as a personalized determination):
 *   - IRS Publication 560 — Retirement Plans for Small Business (SEP, SIMPLE,
 *     and Qualified Plans); the Rate / Deduction Worksheet behind the 20%
 *     effective self-employed rate:
 *       https://www.irs.gov/publications/p560
 *   - IRC §401(k) — Cash or deferred arrangements:
 *       https://www.law.cornell.edu/uscode/text/26/401
 *   - IRC §402(g) — Limitation on exclusion for elective deferrals:
 *       https://www.law.cornell.edu/uscode/text/26/402
 *   - IRC §415(c) — Limitations on benefits and contributions (overall limit):
 *       https://www.law.cornell.edu/uscode/text/26/415
 *
 * Disclaimer: this calculator is educational. It produces an estimate of the
 * maximum allowed contribution under each plan — it is not tax advice and does
 * not recommend a plan. Confirm the figures and your eligibility for your tax
 * year with a licensed CPA, Enrolled Agent, or tax attorney.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface Solo401kVsSepInputs {
  /**
   * Net self-employment earnings — the IRS Pub 560 base = net profit MINUS
   * one-half of self-employment tax. Must be > 0. Do NOT pass gross revenue.
   */
  netSelfEmploymentEarnings: number;
  /** Age at year end. Integer >= 18. Drives the age-50+ catch-up. */
  age: number;
  /**
   * Employee 401(k)/403(b) elective deferrals already made (or planned) at a
   * SEPARATE employer this year. Counts against the per-person §402(g) cap, so
   * it reduces the Solo 401(k) employee-deferral room. Optional; defaults to 0.
   */
  w2DeferralElsewhere?: number;
  /**
   * Employee elective-deferral limit (§402(g)). Optional; defaults to the 2025
   * figure of $23,500. Year-stamped; user-overridable.
   */
  employeeDeferralLimit?: number;
  /**
   * Age-50+ catch-up limit (§414(v)). Optional; defaults to the 2025 figure of
   * $7,500. Year-stamped; user-overridable. Applies to the Solo 401(k) only.
   */
  catchUpLimit?: number;
  /**
   * Overall §415(c) contribution limit. Optional; defaults to the 2025 figure
   * of $70,000. Year-stamped; user-overridable.
   */
  totalContributionLimit?: number;
  /**
   * Effective employer contribution rate for a self-employed person, in percent.
   * Optional; defaults to 20 — i.e. 25% / (1 + 25%) per IRS Pub 560. Applies to
   * net SE earnings. User-overridable.
   */
  employerRatePct?: number;
}

export interface Solo401kVsSepResult {
  /** True when age >= 50 (eligible for the catch-up). */
  age50Plus: boolean;
  // ----- Solo 401(k) -----------------------------------------------------
  /**
   * Employee elective deferral: the §402(g) cap (+catch-up if 50+) minus any
   * deferrals made elsewhere, bounded by net SE earnings, floored at 0.
   */
  solo401kEmployeeDeferral: number;
  /**
   * Employer profit-sharing contribution: the effective rate × net SE earnings,
   * bounded so the combined total does not exceed the §415(c) limit (+catch-up).
   */
  solo401kEmployerContribution: number;
  /** Employee + employer, capped at the §415(c) limit (+catch-up if 50+). */
  solo401kTotal: number;
  // ----- SEP-IRA ---------------------------------------------------------
  /**
   * SEP-IRA total: the effective rate × net SE earnings, capped at the BASE
   * §415(c) limit. No employee deferral; no catch-up.
   */
  sepIraTotal: number;
  // ----- Comparison ------------------------------------------------------
  /** solo401kTotal − sepIraTotal (positive favors the Solo 401(k)). */
  difference: number;
  /** Which plan permits the larger contribution. "tie" when equal. */
  betterPlan: "solo-401k" | "sep-ira" | "tie";
  /**
   * True when BOTH plans bump their respective §415(c) ceilings — the
   * high-income convergence point where the choice is no longer about dollars.
   */
  bothCapAtLimit: boolean;
}

/** 2025 employee elective-deferral limit (§402(g)). Year-stamped. */
export const EMPLOYEE_DEFERRAL_LIMIT_2025 = 23_500;
/** 2025 age-50+ catch-up limit (§414(v)). Year-stamped. */
export const CATCH_UP_LIMIT_2025 = 7_500;
/** 2025 overall §415(c) contribution limit. Year-stamped. */
export const TOTAL_CONTRIBUTION_LIMIT_2025 = 70_000;
/**
 * Effective employer contribution rate for a self-employed person, in percent:
 * 25% / (1 + 25%) = 20% of net SE earnings, per IRS Pub 560.
 */
export const SELF_EMPLOYED_EMPLOYER_RATE_PCT = 20;

const MIN_AGE = 18;

export function computeSolo401kVsSep(inputs: Solo401kVsSepInputs): Solo401kVsSepResult {
  const {
    netSelfEmploymentEarnings,
    age,
    w2DeferralElsewhere = 0,
    employeeDeferralLimit = EMPLOYEE_DEFERRAL_LIMIT_2025,
    catchUpLimit = CATCH_UP_LIMIT_2025,
    totalContributionLimit = TOTAL_CONTRIBUTION_LIMIT_2025,
    employerRatePct = SELF_EMPLOYED_EMPLOYER_RATE_PCT,
  } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(netSelfEmploymentEarnings, "netSelfEmploymentEarnings");

  assertFinite(age, "age");
  if (!Number.isInteger(age) || age < MIN_AGE) {
    throw new RangeError(`age must be an integer >= ${MIN_AGE}; got ${age}`);
  }

  assertNonNegative(w2DeferralElsewhere, "w2DeferralElsewhere");
  assertNonNegative(employeeDeferralLimit, "employeeDeferralLimit");
  assertNonNegative(catchUpLimit, "catchUpLimit");
  assertPositive(totalContributionLimit, "totalContributionLimit");

  assertFinite(employerRatePct, "employerRatePct");
  if (employerRatePct < 0 || employerRatePct > 100) {
    throw new RangeError(`employerRatePct must be between 0 and 100; got ${employerRatePct}`);
  }

  // --- Shared figures ----------------------------------------------------
  const age50Plus = age >= 50;
  const catchUp = age50Plus ? catchUpLimit : 0;
  const effectiveTotalLimit = totalContributionLimit + catchUp;
  const employeeDeferralCap = employeeDeferralLimit + catchUp;
  const employerRate = employerRatePct / 100;
  const uncappedEmployer = employerRate * netSelfEmploymentEarnings;

  // --- Solo 401(k) -------------------------------------------------------
  // Employee elective deferral: cap (+catch-up) minus deferrals elsewhere,
  // bounded by net SE earnings, never below 0.
  const solo401kEmployeeDeferral = Math.max(
    0,
    Math.min(employeeDeferralCap - w2DeferralElsewhere, netSelfEmploymentEarnings),
  );
  // Employer profit-sharing: effective rate × net SE earnings, but the combined
  // total may not exceed the §415(c) limit (+catch-up).
  const solo401kEmployerContribution = Math.max(
    0,
    Math.min(uncappedEmployer, effectiveTotalLimit - solo401kEmployeeDeferral),
  );
  const solo401kTotal = Math.min(
    solo401kEmployeeDeferral + solo401kEmployerContribution,
    effectiveTotalLimit,
  );

  // --- SEP-IRA -----------------------------------------------------------
  // Employer-side only; no employee deferral, no catch-up — cap at the BASE limit.
  const sepIraTotal = Math.min(uncappedEmployer, totalContributionLimit);

  // --- Comparison --------------------------------------------------------
  const solo401kTotalR = round2(solo401kTotal);
  const sepIraTotalR = round2(sepIraTotal);
  const difference = round2(solo401kTotalR - sepIraTotalR);

  let betterPlan: Solo401kVsSepResult["betterPlan"];
  if (difference > 0) {
    betterPlan = "solo-401k";
  } else if (difference < 0) {
    betterPlan = "sep-ira";
  } else {
    betterPlan = "tie";
  }

  // bothCapAtLimit compares against the (rounded) statutory ceilings so it stays
  // true even after rounding the totals to cents.
  const bothCapAtLimit =
    solo401kTotalR === round2(effectiveTotalLimit) && sepIraTotalR === round2(totalContributionLimit);

  return {
    age50Plus,
    solo401kEmployeeDeferral: round2(solo401kEmployeeDeferral),
    solo401kEmployerContribution: round2(solo401kEmployerContribution),
    solo401kTotal: solo401kTotalR,
    sepIraTotal: sepIraTotalR,
    difference,
    betterPlan,
    bothCapAtLimit,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
