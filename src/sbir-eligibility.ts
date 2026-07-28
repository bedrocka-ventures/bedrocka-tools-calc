/**
 * SBIR / STTR eligibility checker — deterministic, rule-based criterion evaluator.
 *
 * The SBIR (Small Business Innovation Research) and STTR (Small Business
 * Technology Transfer) programs are the federal government's largest source of
 * early-stage R&D funding for small businesses. Eligibility is governed by
 * statute and a periodically-amended SBA policy directive. This module does NOT
 * "score" or "rank" — it walks the published criteria one at a time and reports,
 * per criterion, whether the applicant PASSES, FAILS, or is CONDITIONAL (a path
 * that may still be eligible but needs case-by-case judgment / verification).
 *
 * It is a PURE-RULE evaluator: every output is a deterministic function of the
 * user-supplied inputs against year-stamped thresholds. It performs no lookup,
 * no network call, and no per-applicant legal determination.
 *
 * The criteria evaluated:
 *
 *   1. For-profit U.S. small business — FAIL if false. The program is closed to
 *      non-profits, foreign entities, and (as the prime) federal labs.
 *
 *   2. Employee count (including affiliates) < 500 — FAIL if >= 500. The size
 *      cap is 500 employees counted AFTER applying SBA affiliation rules
 *      (13 CFR Part 121). This module takes the post-affiliation headcount as a
 *      user input — it does not perform the affiliation analysis itself.
 *
 *   3. >= 51% U.S.-owned and -controlled — FAIL if < 51. The small business must
 *      be at least 51% owned and controlled by U.S. citizens or permanent
 *      resident aliens (the "individuals" pathway), with a separate pathway for
 *      multiple-owner / VC structures handled by criterion 6.
 *
 *   4. Research performed primarily in the U.S. — FAIL if false.
 *
 *   5. Principal Investigator (PI) employment:
 *        - SBIR: the PI must be primarily employed by the small business at the
 *          time of award and during the project — FAIL if false.
 *        - STTR: the PI MAY be primarily employed by the small business OR the
 *          research institution, so this criterion is CONDITIONAL (not a hard
 *          gate) for STTR regardless of the flag.
 *
 *   6. VC / institutional majority ownership — CONDITIONAL if true. Prior to
 *      2022 this commonly disqualified a firm under affiliation rules. The SBIR
 *      and STTR Extension Act of 2022 (Pub. L. 117-183) and the SBA directive
 *      provide a pathway for majority VC-, hedge-fund-, or private-equity-owned
 *      concerns to participate at certain agencies under specific conditions, so
 *      this is flagged CONDITIONAL rather than FAIL.
 *
 *   STTR-only additional criteria:
 *
 *   7. Research-institution partner present — FAIL if false. STTR requires a
 *      formal collaboration with a U.S. research institution.
 *
 *   8. Small-business work share >= 40% — FAIL if < 40.
 *   9. Research-institution work share >= 30% — FAIL if < 30. (The remaining
 *      30% may be performed by either party.)
 *
 * Overall status precedence: any FAIL => "fail"; else any CONDITIONAL =>
 * "conditional"; else "pass".
 *
 * Thresholds are documented per 15 USC 638 and the SBA SBIR/STTR Policy
 * Directive (2019, as amended 2022). Program rules change — verify the current
 * thresholds and your specific situation at SBIR.gov. This is an eligibility
 * ESTIMATE, not a legal determination; SBIR/STTR participation is
 * self-certified and that self-certification is the applicant's legal
 * responsibility. Not legal advice.
 *
 * Sources (dated context, not a per-applicant ruling):
 *   - 15 U.S.C. § 638 — Small Business Innovation Research Program:
 *       https://uscode.house.gov/view.xhtml?req=granuleid:USC-prelim-title15-section638&num=0&edition=prelim
 *   - SBA SBIR/STTR Policy Directive (2019, as amended 2022):
 *       https://www.sbir.gov/sites/default/files/SBA_SBIR_STTR_POLICY_DIRECTIVE_2019.pdf
 *   - SBIR.gov — Official Federal SBIR/STTR Portal:
 *       https://www.sbir.gov/
 *   - SBIR and STTR Extension Act of 2022, Pub. L. 117-183 (VC pathway).
 */

import { assertFinite, assertNonNegative } from "./types";

export type Program = "sbir" | "sttr";
export type CriterionStatus = "pass" | "fail" | "conditional";

export interface SbirEligibilityInputs {
  /** Which program's rules to evaluate against. */
  program: Program;
  /** Is the applicant a for-profit U.S. small business? (FAIL if false.) */
  forProfitUsBusiness: boolean;
  /**
   * Total employee count INCLUDING affiliates, i.e. AFTER applying SBA
   * affiliation rules (13 CFR Part 121). Must be a finite number >= 0. FAIL if
   * >= 500. This module does not perform the affiliation analysis — it takes the
   * post-affiliation headcount as given.
   */
  employeeCountWithAffiliates: number;
  /**
   * Percent of the business owned AND controlled by U.S. citizens / permanent
   * resident aliens. Finite, 0..100. FAIL if < 51.
   */
  usOwnershipPct: number;
  /** SBIR: is the PI primarily employed by the small business? (FAIL if false for SBIR.) */
  piPrimarilyEmployed: boolean;
  /** Is the research performed primarily in the U.S.? (FAIL if false.) */
  researchPerformedInUs: boolean;
  /**
   * Is the concern majority-owned by VC / hedge-fund / private-equity
   * institutional investors? Optional; defaults to false. CONDITIONAL if true
   * (2022 Extension Act pathway).
   */
  vcOwned?: boolean;
  // --- STTR-only --------------------------------------------------------
  /** STTR: is a U.S. research-institution partner named? Optional; default false. FAIL if false for STTR. */
  hasResearchInstitutionPartner?: boolean;
  /** STTR: percent of project work performed by the small business. Finite, 0..100. Default 0. FAIL if < 40 for STTR. */
  smallBusinessWorkPct?: number;
  /** STTR: percent of project work performed by the research institution. Finite, 0..100. Default 0. FAIL if < 30 for STTR. */
  researchInstitutionWorkPct?: number;
}

export interface CriterionResult {
  /** Short label naming the criterion. */
  label: string;
  /** Evaluation outcome for this criterion. */
  status: CriterionStatus;
  /** Plain-language detail citing the rule and the applicant's value. */
  detail: string;
}

export interface SbirEligibilityResult {
  /** The program the result was evaluated against. */
  program: Program;
  /** Per-criterion results, in evaluation order. */
  criteria: CriterionResult[];
  /** "fail" if any criterion fails; else "conditional" if any conditional; else "pass". */
  overallStatus: CriterionStatus;
  /** Number of criteria that FAILED. */
  failCount: number;
  /** Number of criteria that are CONDITIONAL. */
  conditionalCount: number;
  /** Plain-language overall verdict for the applicant. */
  summary: string;
}

/** Maximum employee count (including affiliates) — must be UNDER this to qualify. */
export const SBIR_EMPLOYEE_LIMIT = 500;
/** Minimum percent of U.S. ownership-and-control required. */
export const MIN_US_OWNERSHIP_PCT = 51;
/** STTR: minimum percent of project work the small business must perform. */
export const STTR_MIN_SB_WORK_PCT = 40;
/** STTR: minimum percent of project work the research institution must perform. */
export const STTR_MIN_RI_WORK_PCT = 30;

export function checkSbirEligibility(inputs: SbirEligibilityInputs): SbirEligibilityResult {
  const {
    program,
    forProfitUsBusiness,
    employeeCountWithAffiliates,
    usOwnershipPct,
    piPrimarilyEmployed,
    researchPerformedInUs,
    vcOwned = false,
    hasResearchInstitutionPartner = false,
    smallBusinessWorkPct = 0,
    researchInstitutionWorkPct = 0,
  } = inputs;

  // --- Validation --------------------------------------------------------
  if (program !== "sbir" && program !== "sttr") {
    throw new RangeError(`program must be "sbir" or "sttr"; got ${String(program)}`);
  }

  assertNonNegative(employeeCountWithAffiliates, "employeeCountWithAffiliates");

  assertFinite(usOwnershipPct, "usOwnershipPct");
  if (usOwnershipPct < 0 || usOwnershipPct > 100) {
    throw new RangeError(`usOwnershipPct must be between 0 and 100; got ${usOwnershipPct}`);
  }

  assertFinite(smallBusinessWorkPct, "smallBusinessWorkPct");
  if (smallBusinessWorkPct < 0 || smallBusinessWorkPct > 100) {
    throw new RangeError(`smallBusinessWorkPct must be between 0 and 100; got ${smallBusinessWorkPct}`);
  }

  assertFinite(researchInstitutionWorkPct, "researchInstitutionWorkPct");
  if (researchInstitutionWorkPct < 0 || researchInstitutionWorkPct > 100) {
    throw new RangeError(
      `researchInstitutionWorkPct must be between 0 and 100; got ${researchInstitutionWorkPct}`,
    );
  }

  // --- Criteria ----------------------------------------------------------
  const criteria: CriterionResult[] = [];

  // 1. For-profit U.S. small business.
  criteria.push({
    label: "For-profit U.S. small business",
    status: forProfitUsBusiness ? "pass" : "fail",
    detail: forProfitUsBusiness
      ? "Confirmed as a for-profit business organized in the United States. (15 USC 638; SBA Policy Directive)"
      : "SBIR/STTR is open only to for-profit U.S. small businesses. Non-profits, foreign entities, and federal labs cannot be the prime applicant. (15 USC 638)",
  });

  // 2. Employee count (incl. affiliates) under 500.
  const employeesPass = employeeCountWithAffiliates < SBIR_EMPLOYEE_LIMIT;
  criteria.push({
    label: `Fewer than ${SBIR_EMPLOYEE_LIMIT} employees (including affiliates)`,
    status: employeesPass ? "pass" : "fail",
    detail: employeesPass
      ? `${employeeCountWithAffiliates} employees (including affiliates) is under the ${SBIR_EMPLOYEE_LIMIT}-employee size cap. (SBA affiliation rules, 13 CFR Part 121)`
      : `${employeeCountWithAffiliates} employees (including affiliates) is at or above the ${SBIR_EMPLOYEE_LIMIT}-employee size cap. Affiliate headcount (e.g. commonly-controlled portfolio companies) counts toward this limit. (13 CFR Part 121)`,
  });

  // 3. >= 51% U.S.-owned and -controlled.
  const ownershipPass = usOwnershipPct >= MIN_US_OWNERSHIP_PCT;
  criteria.push({
    label: `At least ${MIN_US_OWNERSHIP_PCT}% U.S.-owned and -controlled`,
    status: ownershipPass ? "pass" : "fail",
    detail: ownershipPass
      ? `${usOwnershipPct}% owned and controlled by U.S. citizens or permanent resident aliens meets the ${MIN_US_OWNERSHIP_PCT}% threshold. (SBA Policy Directive)`
      : `${usOwnershipPct}% U.S. ownership/control is below the required ${MIN_US_OWNERSHIP_PCT}% (individuals pathway). A separate pathway exists for multiple-owner / VC-majority structures — see the VC-ownership criterion. (SBA Policy Directive)`,
  });

  // 4. Research performed primarily in the U.S.
  criteria.push({
    label: "Research performed primarily in the U.S.",
    status: researchPerformedInUs ? "pass" : "fail",
    detail: researchPerformedInUs
      ? "Project R&D is performed primarily within the United States. (SBA Policy Directive)"
      : "SBIR/STTR requires that the research be performed primarily in the U.S. Work performed primarily abroad is not eligible absent a documented waiver. (SBA Policy Directive)",
  });

  // 5. Principal Investigator employment (program-dependent).
  if (program === "sbir") {
    criteria.push({
      label: "Principal Investigator primarily employed by the small business",
      status: piPrimarilyEmployed ? "pass" : "fail",
      detail: piPrimarilyEmployed
        ? "For SBIR, the PI must be primarily employed (>50% time) by the small business at award and during the project — confirmed. (SBA Policy Directive)"
        : "For SBIR, the PI must be primarily employed by the small business at the time of award and during the project. A PI employed elsewhere (e.g. a university) disqualifies an SBIR application — consider STTR instead. (SBA Policy Directive)",
    });
  } else {
    criteria.push({
      label: "Principal Investigator employment (STTR — flexible)",
      status: "conditional",
      detail:
        "For STTR, the PI may be primarily employed by EITHER the small business or the research-institution partner — there is no single-employer requirement as in SBIR. Confirm the PI's primary employer is one of the two STTR parties. (SBA Policy Directive)",
    });
  }

  // 6. VC / institutional majority ownership pathway.
  if (vcOwned) {
    criteria.push({
      label: "VC / institutional majority ownership",
      status: "conditional",
      detail:
        "Majority ownership by VC, hedge-fund, or private-equity investors does not automatically disqualify the firm. The SBIR and STTR Extension Act of 2022 (Pub. L. 117-183) provides a participation pathway at certain agencies under specific conditions and registrations. This requires case-by-case verification — confirm eligibility at SBIR.gov. (Pub. L. 117-183; SBA Policy Directive)",
    });
  }

  // 7-9. STTR-only criteria.
  if (program === "sttr") {
    criteria.push({
      label: "Research-institution partner named",
      status: hasResearchInstitutionPartner ? "pass" : "fail",
      detail: hasResearchInstitutionPartner
        ? "A U.S. research institution (university, FFRDC, or non-profit research institution) is named as a formal collaborator, as STTR requires. (SBA Policy Directive)"
        : "STTR requires a formal collaboration with a U.S. research institution. Without a named research-institution partner the project is not STTR-eligible (it may still qualify for SBIR). (SBA Policy Directive)",
    });

    const sbWorkPass = smallBusinessWorkPct >= STTR_MIN_SB_WORK_PCT;
    criteria.push({
      label: `Small business performs at least ${STTR_MIN_SB_WORK_PCT}% of the work`,
      status: sbWorkPass ? "pass" : "fail",
      detail: sbWorkPass
        ? `The small business performs ${smallBusinessWorkPct}% of the project work, meeting the STTR ${STTR_MIN_SB_WORK_PCT}% minimum. (SBA Policy Directive)`
        : `The small business performs ${smallBusinessWorkPct}% of the project work, below the STTR ${STTR_MIN_SB_WORK_PCT}% minimum. (SBA Policy Directive)`,
    });

    const riWorkPass = researchInstitutionWorkPct >= STTR_MIN_RI_WORK_PCT;
    criteria.push({
      label: `Research institution performs at least ${STTR_MIN_RI_WORK_PCT}% of the work`,
      status: riWorkPass ? "pass" : "fail",
      detail: riWorkPass
        ? `The research institution performs ${researchInstitutionWorkPct}% of the project work, meeting the STTR ${STTR_MIN_RI_WORK_PCT}% minimum. (SBA Policy Directive)`
        : `The research institution performs ${researchInstitutionWorkPct}% of the project work, below the STTR ${STTR_MIN_RI_WORK_PCT}% minimum. (SBA Policy Directive)`,
    });
  }

  // --- Overall status (precedence: fail > conditional > pass) ------------
  const failCount = criteria.filter((c) => c.status === "fail").length;
  const conditionalCount = criteria.filter((c) => c.status === "conditional").length;

  let overallStatus: CriterionStatus;
  if (failCount > 0) {
    overallStatus = "fail";
  } else if (conditionalCount > 0) {
    overallStatus = "conditional";
  } else {
    overallStatus = "pass";
  }

  const programLabel = program === "sbir" ? "SBIR" : "STTR";
  let summary: string;
  if (overallStatus === "fail") {
    summary = `Based on your inputs, the applicant does not appear to meet ${failCount} core ${programLabel} eligibility criterion${failCount === 1 ? "" : "a"}. Address the failed item(s) before applying — this is an estimate, not a legal determination.`;
  } else if (overallStatus === "conditional") {
    summary = `Based on your inputs, the applicant appears to meet the core ${programLabel} criteria, but ${conditionalCount} item${conditionalCount === 1 ? "" : "s"} require${conditionalCount === 1 ? "s" : ""} case-by-case verification (e.g. the VC-ownership pathway or STTR PI placement). Verify the conditional item(s) at SBIR.gov.`;
  } else {
    summary = `Based on your inputs, the applicant appears to meet all core ${programLabel} eligibility criteria. This is an estimate — eligibility is self-certified and is your legal responsibility. Verify the current rules at SBIR.gov.`;
  }

  return {
    program,
    criteria,
    overallStatus,
    failCount,
    conditionalCount,
    summary,
  };
}
