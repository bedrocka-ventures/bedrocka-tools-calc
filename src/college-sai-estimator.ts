/**
 * College Student Aid Index (SAI) estimator — SIMPLIFIED 2024-25 federal methodology.
 *
 * ⚠️ THIS IS AN ESTIMATE, NOT YOUR OFFICIAL SAI. It implements a transparent,
 * simplified model of the 2024-25 Student Aid Index (the figure formerly called
 * the "Expected Family Contribution" / EFC) using the published federal-methodology
 * MAJOR DRIVERS only. The authoritative figure comes from filing the FAFSA at
 * https://studentaid.gov — this calculator is for planning and education.
 *
 * WHAT THE SAI IS:
 *   The SAI is the number the federal need-analysis formula produces from a
 *   family's income and assets. Colleges compute financial need as
 *   need = Cost of Attendance − SAI. A lower SAI means more need-based aid.
 *   The FAFSA Simplification Act (Pub. L. 116-260, effective the 2024-25 aid
 *   year) renamed EFC to SAI, allowed the SAI to go NEGATIVE (floored at −1,500),
 *   and removed the "number in college" sibling discount.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE SIMPLIFIED MODEL (every constant below is dated 2024-25; update annually).
 * ──────────────────────────────────────────────────────────────────────────
 *
 * DEPENDENT STUDENT — parent contribution + student contribution:
 *
 *   1. Parent Adjusted Available Income (AAI):
 *        AAI = max(0,  parentAGI
 *                    + parentUntaxedIncome
 *                    − parentTaxesPaid                 (federal income tax — an allowance)
 *                    − incomeProtectionAllowance       (IPA, by family size)
 *                    − employmentExpenseAllowance)
 *
 *      employmentExpenseAllowance: the real 2024-25 rule is 35% of the LESSER
 *      earned income of a two-worker household, capped at $4,700. We do NOT
 *      collect per-earner income, so we DEFAULT THIS TO 0 and document it as an
 *      omitted refinement (see EMPLOYMENT_EXPENSE_ALLOWANCE_2024_25). Omitting it
 *      is CONSERVATIVE — it can only raise the estimate, never understate aid.
 *
 *   2. Parent income contribution = applyParentAssessmentSchedule(AAI), the
 *      published 2024-25 progressive schedule on AAI (22% / 25% / 29% / 34% /
 *      40% / 47% marginal across the documented bracket boundaries — see
 *      PARENT_AAI_SCHEDULE_2024_25).
 *
 *   3. Parent asset contribution = max(0, parentAssets) × assetAssessmentRate.
 *      Under FAFSA Simplification the parent Asset Protection Allowance (APA) is
 *      near zero, so we expose APA conceptually but DEFAULT IT TO 0 and assess
 *      the full reported asset base at the documented 12% conversion rate. (The
 *      published formula folds assets into AAI before the income schedule; we use
 *      a flat 12% contribution rate as a documented simplification so the asset
 *      and income drivers stay independently legible.)
 *
 *   4. Parent contribution = parentIncomeContribution + parentAssetContribution.
 *      NO division by "number in college" — FAFSA Simplification removed the
 *      sibling discount, so each student is assessed independently.
 *
 *   5. Student contribution:
 *        studentIncomeContribution = max(0, studentIncome − studentIPA) × studentIncomeRate
 *        studentAssetContribution  = max(0, studentAssets)              × studentAssetRate
 *      with studentIPA = $9,410 (2024-25), studentIncomeRate = 50%,
 *      studentAssetRate = 20%.
 *
 *   6. estimatedSAI = round(parentContribution + studentContribution),
 *      floored at −1,500 (FAFSA Simplification allows a negative SAI).
 *
 * INDEPENDENT STUDENT:
 *   parentContribution = 0. SAI = studentContribution computed with the SAME
 *   student income/asset rates above. (The real independent formula has its own
 *   income-protection and allowance tables; using the student rates is a
 *   DOCUMENTED SIMPLIFICATION — it captures the major drivers, not the full
 *   independent need-analysis worksheet.)
 *
 * PELL ELIGIBILITY (SIMPLIFIED):
 *   Real Pell eligibility under FAFSA Simplification depends on SAI vs. Cost of
 *   Attendance bands plus family-size-to-poverty-guideline tests. We do NOT model
 *   COA here, so we use a single documented SAI threshold
 *   (PELL_SAI_THRESHOLD = 0): estimatedSAI <= 0 ⇒ pellEligible, and a flat
 *   maxPellGrant of $7,395 (2024-25 maximum) when eligible. This UNDERSTATES the
 *   real reach of Pell (many positive-SAI students still qualify for partial
 *   Pell) and is clearly labeled a simplification.
 *
 * NOT MODELED (out of scope — all push the real SAI in a more-aid direction or
 * are school-specific): state aid, the CSS Profile, the simplified-needs test
 * and automatic-zero-SAI shortcuts, business/farm net-worth rules, the parent
 * Asset Protection Allowance by age, the per-earner employment-expense allowance,
 * and the prior-prior-year income timing (the 2024-25 FAFSA uses 2022 income).
 *
 * SOURCES (used as dated methodology context, not as an official determination):
 *   - 20 U.S.C. §1087mm — Expected Family Contribution / need-analysis formula (HEA Title IV):
 *       https://uscode.house.gov/view.xhtml?req=granuleid:USC-prelim-title20-section1087mm&num=0&edition=prelim
 *   - Federal Student Aid — "The EFC Formula / SAI Formula Guide" (FSA Handbook;
 *     the published 2024-25 allowance tables and assessment schedules):
 *       https://fsapartners.ed.gov/knowledge-center/fsa-handbook
 *   - FAFSA Simplification Act (Pub. L. 116-260) — renamed EFC→SAI, negative SAI,
 *     removed the sibling discount:
 *       https://www.congress.gov/bill/116th-congress/house-bill/133/text
 *   - Official FAFSA / Federal Student Aid Estimator (the authoritative figure):
 *       https://studentaid.gov
 *
 * Disclaimer: educational, pure-math estimate. Not financial advice and not an
 * official SAI determination. For an authoritative number, file the FAFSA.
 */

import { assertFinite, assertNonNegative } from "./types";

export type DependencyStatus = "dependent" | "independent";

export interface SAIInputs {
  /** "dependent" assesses parents + student; "independent" assesses the student only. */
  dependencyStatus: DependencyStatus;
  /** Parent adjusted gross income (base-year). Must be >= 0. Ignored if independent. */
  parentAGI: number;
  /** Parent untaxed income (e.g., untaxed pension, tax-exempt interest). Default 0. */
  parentUntaxedIncome?: number;
  /** Federal income tax actually PAID — an allowance subtracted from income. Default 0. */
  parentTaxesPaid?: number;
  /** Parent reportable assets (savings/investments/529; NOT retirement or primary home). >= 0. */
  parentAssets: number;
  /** Student income (base-year). Must be >= 0. */
  studentIncome: number;
  /** Student assets. Must be >= 0. */
  studentAssets: number;
  /** Household size used for the income-protection-allowance lookup. Integer 1..12. */
  familySize: number;
  /** Number of parents working (affects the employment-expense allowance). Default 2. Ignored if independent. */
  parentsInWorkforce?: 1 | 2;

  // ---- Dated 2024-25 allowance / rate inputs (defaults are the documented constants) ----
  /** Parent income-protection allowance ($). Default: IPA_2024_25 lookup by familySize. */
  incomeProtectionAllowance?: number;
  /** Parent asset conversion rate (%). Default 12 (PARENT_ASSET_ASSESSMENT_RATE_PCT). */
  assetAssessmentRatePct?: number;
  /** Student income-protection allowance ($). Default 9410 (2024-25). */
  studentIncomeProtectionAllowance?: number;
  /** Student income assessment rate (%). Default 50. */
  studentIncomeAssessmentRatePct?: number;
  /** Student asset assessment rate (%). Default 20. */
  studentAssetAssessmentRatePct?: number;
}

export interface SAIResult {
  /** Estimated Student Aid Index, rounded, floored at −1,500. */
  estimatedSAI: number;
  /** Parent contribution (income + asset). 0 for independent students. */
  parentContribution: number;
  /** Parent income component of the parent contribution. */
  parentIncomeContribution: number;
  /** Parent asset component of the parent contribution. */
  parentAssetContribution: number;
  /** Student contribution (income + asset). */
  studentContribution: number;
  /** Student income component of the student contribution. */
  studentIncomeContribution: number;
  /** Student asset component of the student contribution. */
  studentAssetContribution: number;
  /** Whether estimatedSAI clears the (simplified) Pell threshold. */
  pellEligible: boolean;
  /** Maximum 2024-25 Pell Grant ($7,395) when pellEligible, else 0 (simplified). */
  maxPellGrant: number;
  /** Always true — a hard-coded honesty flag that this output is an ESTIMATE. */
  isEstimate: true;
}

// ──────────────────────────────────────────────────────────────────────────
// Documented 2024-25 constants (cite Federal Student Aid / HEA). Update annually.
// ──────────────────────────────────────────────────────────────────────────

/** 2024-25 maximum Pell Grant. Source: Federal Student Aid award-year announcement. */
export const PELL_MAX_2024_25 = 7395;

/** 2024-25 student income-protection allowance. Source: FSA SAI Formula Guide. */
export const STUDENT_INCOME_PROTECTION_ALLOWANCE_2024_25 = 9410;

/** Parent asset conversion rate (%). Documented simplification of the asset→AAI fold. */
export const PARENT_ASSET_ASSESSMENT_RATE_PCT = 12;

/** Student income assessment rate (%). 2024-25. */
export const STUDENT_INCOME_ASSESSMENT_RATE_PCT_2024_25 = 50;

/** Student asset assessment rate (%). 2024-25. */
export const STUDENT_ASSET_ASSESSMENT_RATE_PCT_2024_25 = 20;

/**
 * Parent Income Protection Allowance (IPA) by household size, 2024-25.
 *
 * These are the published 2024-25 IPA figures from the FSA SAI Formula Guide for
 * a dependent student's parents (the table assumes the figure already reflects a
 * "one in college" household; FAFSA Simplification removed the multi-in-college
 * adjustment). For households larger than 6, the Formula Guide adds a per-person
 * increment; we use IPA_2024_25_PER_ADDITIONAL_PERSON for sizes 7..12.
 *
 * Source: Federal Student Aid — 2024-25 SAI/EFC Formula Guide, Table A3
 *   https://fsapartners.ed.gov/knowledge-center/fsa-handbook
 */
export const IPA_2024_25_BY_FAMILY_SIZE: Readonly<Record<number, number>> = {
  1: 23410,
  2: 29170,
  3: 36050,
  4: 44530,
  5: 52540,
  6: 61460,
};

/** Per-person IPA increment for household sizes above 6 (2024-25 Formula Guide). */
export const IPA_2024_25_PER_ADDITIONAL_PERSON = 6950;

/**
 * Employment-expense allowance, 2024-25.
 *
 * The real rule: 35% of the LESSER earned income of a two-worker household,
 * capped at $4,700. We do NOT collect per-earner income, so we DEFAULT this to 0
 * (an omitted refinement). Omitting it is conservative — including it would lower
 * AAI and therefore lower the estimate. Exposed as a documented constant so the
 * omission is explicit and easy to revisit.
 */
export const EMPLOYMENT_EXPENSE_ALLOWANCE_2024_25 = 0;

/** Cap on the (currently omitted) employment-expense allowance — documented for completeness. */
export const EMPLOYMENT_EXPENSE_ALLOWANCE_CAP_2024_25 = 4700;

/**
 * Floor on the SAI. FAFSA Simplification allows a NEGATIVE SAI down to −1,500 to
 * differentiate degrees of extreme need. Source: FAFSA Simplification Act.
 */
export const SAI_FLOOR = -1500;

/**
 * Simplified Pell eligibility threshold on the SAI.
 *
 * SIMPLIFICATION: real Pell eligibility depends on SAI vs. Cost of Attendance
 * bands and family-size-to-poverty tests, which we do not model. We treat
 * estimatedSAI <= 0 as Pell-eligible. This UNDERSTATES Pell reach (many positive-
 * SAI students qualify for partial Pell) and is loudly labeled a simplification.
 */
export const PELL_SAI_THRESHOLD = 0;

/**
 * Parent contribution-from-AAI assessment schedule, 2024-25.
 *
 * The published progressive schedule converts Adjusted Available Income into the
 * parents' income contribution at marginal rates of 22% / 25% / 29% / 34% / 40% /
 * 47% across the dollar bands below. The top marginal rate of 47% applies to AAI
 * above the highest boundary. Boundaries are the 2024-25 figures from the FSA
 * SAI/EFC Formula Guide (Table A5, parents of dependent students).
 *
 * Each tuple is [upperBound, marginalRatePct]; the final band uses Infinity.
 * Implemented as a standard marginal-bracket walk in applyParentAssessmentSchedule.
 *
 * Source: Federal Student Aid — 2024-25 SAI/EFC Formula Guide, Table A5
 *   https://fsapartners.ed.gov/knowledge-center/fsa-handbook
 */
export const PARENT_AAI_SCHEDULE_2024_25: ReadonlyArray<readonly [number, number]> = [
  [17000, 22],
  [21400, 25],
  [25700, 29],
  [30100, 34],
  [34400, 40],
  [Number.POSITIVE_INFINITY, 47],
];

const MIN_FAMILY_SIZE = 1;
const MAX_FAMILY_SIZE = 12;

/**
 * Resolve the parent income-protection allowance for a given household size,
 * using the documented 2024-25 table plus the per-person increment above size 6.
 */
function ipaForFamilySize(familySize: number): number {
  if (familySize <= 6) {
    // familySize is validated to be an integer in [1, 12] before this is called,
    // so the table lookup is guaranteed to hit for 1..6.
    return IPA_2024_25_BY_FAMILY_SIZE[familySize]!;
  }
  return IPA_2024_25_BY_FAMILY_SIZE[6]! + (familySize - 6) * IPA_2024_25_PER_ADDITIONAL_PERSON;
}

/**
 * Apply the 2024-25 progressive parent AAI assessment schedule (a standard
 * marginal-bracket walk). Returns the parents' income contribution from AAI.
 */
function applyParentAssessmentSchedule(aai: number): number {
  if (aai <= 0) return 0;

  let contribution = 0;
  let lowerBound = 0;
  for (const [upperBound, ratePct] of PARENT_AAI_SCHEDULE_2024_25) {
    if (aai <= lowerBound) break;
    const taxableInBand = Math.min(aai, upperBound) - lowerBound;
    contribution += taxableInBand * (ratePct / 100);
    lowerBound = upperBound;
  }
  return contribution;
}

export function computeSAI(inputs: SAIInputs): SAIResult {
  const {
    dependencyStatus,
    parentAGI,
    parentUntaxedIncome = 0,
    parentTaxesPaid = 0,
    parentAssets,
    studentIncome,
    studentAssets,
    familySize,
    parentsInWorkforce = 2,
    assetAssessmentRatePct = PARENT_ASSET_ASSESSMENT_RATE_PCT,
    studentIncomeProtectionAllowance = STUDENT_INCOME_PROTECTION_ALLOWANCE_2024_25,
    studentIncomeAssessmentRatePct = STUDENT_INCOME_ASSESSMENT_RATE_PCT_2024_25,
    studentAssetAssessmentRatePct = STUDENT_ASSET_ASSESSMENT_RATE_PCT_2024_25,
  } = inputs;

  // --- Validation --------------------------------------------------------
  if (dependencyStatus !== "dependent" && dependencyStatus !== "independent") {
    throw new RangeError(
      `dependencyStatus must be "dependent" or "independent"; got ${String(dependencyStatus)}`,
    );
  }

  assertFinite(familySize, "familySize");
  if (!Number.isInteger(familySize) || familySize < MIN_FAMILY_SIZE || familySize > MAX_FAMILY_SIZE) {
    throw new RangeError(
      `familySize must be an integer between ${MIN_FAMILY_SIZE} and ${MAX_FAMILY_SIZE}; got ${familySize}`,
    );
  }

  assertNonNegative(parentAGI, "parentAGI");
  assertNonNegative(parentUntaxedIncome, "parentUntaxedIncome");
  assertNonNegative(parentTaxesPaid, "parentTaxesPaid");
  assertNonNegative(parentAssets, "parentAssets");
  assertNonNegative(studentIncome, "studentIncome");
  assertNonNegative(studentAssets, "studentAssets");
  assertNonNegative(studentIncomeProtectionAllowance, "studentIncomeProtectionAllowance");

  assertFinite(assetAssessmentRatePct, "assetAssessmentRatePct");
  if (assetAssessmentRatePct < 0 || assetAssessmentRatePct > 100) {
    throw new RangeError(`assetAssessmentRatePct must be between 0 and 100; got ${assetAssessmentRatePct}`);
  }
  assertFinite(studentIncomeAssessmentRatePct, "studentIncomeAssessmentRatePct");
  if (studentIncomeAssessmentRatePct < 0 || studentIncomeAssessmentRatePct > 100) {
    throw new RangeError(
      `studentIncomeAssessmentRatePct must be between 0 and 100; got ${studentIncomeAssessmentRatePct}`,
    );
  }
  assertFinite(studentAssetAssessmentRatePct, "studentAssetAssessmentRatePct");
  if (studentAssetAssessmentRatePct < 0 || studentAssetAssessmentRatePct > 100) {
    throw new RangeError(
      `studentAssetAssessmentRatePct must be between 0 and 100; got ${studentAssetAssessmentRatePct}`,
    );
  }

  if (parentsInWorkforce !== 1 && parentsInWorkforce !== 2) {
    throw new RangeError(`parentsInWorkforce must be 1 or 2; got ${String(parentsInWorkforce)}`);
  }

  // incomeProtectionAllowance: default to the dated table for this family size.
  const incomeProtectionAllowance =
    inputs.incomeProtectionAllowance ?? ipaForFamilySize(familySize);
  assertNonNegative(incomeProtectionAllowance, "incomeProtectionAllowance");

  // --- Student contribution (same in both dependency paths) --------------
  const studentIncomeContribution =
    Math.max(0, studentIncome - studentIncomeProtectionAllowance) *
    (studentIncomeAssessmentRatePct / 100);
  const studentAssetContribution =
    Math.max(0, studentAssets) * (studentAssetAssessmentRatePct / 100);
  const studentContribution = studentIncomeContribution + studentAssetContribution;

  // --- Parent contribution (dependent only) ------------------------------
  let parentIncomeContribution = 0;
  let parentAssetContribution = 0;

  if (dependencyStatus === "dependent") {
    // Employment-expense allowance: omitted by default (documented simplification).
    // parentsInWorkforce gates whether the (currently 0) allowance would apply.
    const employmentExpenseAllowance =
      parentsInWorkforce === 2 ? EMPLOYMENT_EXPENSE_ALLOWANCE_2024_25 : 0;

    const aai = Math.max(
      0,
      parentAGI +
        parentUntaxedIncome -
        parentTaxesPaid -
        incomeProtectionAllowance -
        employmentExpenseAllowance,
    );

    parentIncomeContribution = applyParentAssessmentSchedule(aai);
    parentAssetContribution = Math.max(0, parentAssets) * (assetAssessmentRatePct / 100);
  }

  const parentContribution = parentIncomeContribution + parentAssetContribution;

  // --- SAI ---------------------------------------------------------------
  const rawSAI = parentContribution + studentContribution;
  const estimatedSAI = Math.max(SAI_FLOOR, Math.round(rawSAI));

  // --- Pell (simplified) -------------------------------------------------
  const pellEligible = estimatedSAI <= PELL_SAI_THRESHOLD;
  const maxPellGrant = pellEligible ? PELL_MAX_2024_25 : 0;

  return {
    estimatedSAI,
    parentContribution: round2(parentContribution),
    parentIncomeContribution: round2(parentIncomeContribution),
    parentAssetContribution: round2(parentAssetContribution),
    studentContribution: round2(studentContribution),
    studentIncomeContribution: round2(studentIncomeContribution),
    studentAssetContribution: round2(studentAssetContribution),
    pellEligible,
    maxPellGrant,
    isEstimate: true,
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
