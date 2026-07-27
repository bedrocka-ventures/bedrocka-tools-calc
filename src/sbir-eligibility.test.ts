import { describe, expect, it } from "vitest";

import {
  MIN_US_OWNERSHIP_PCT,
  SBIR_EMPLOYEE_LIMIT,
  STTR_MIN_RI_WORK_PCT,
  STTR_MIN_SB_WORK_PCT,
  checkSbirEligibility,
  type SbirEligibilityInputs,
} from "./sbir-eligibility";

/**
 * Baseline fully-eligible SBIR applicant. Each test overrides only the field it
 * is exercising, so the rest of the inputs stay valid and isolate the criterion
 * under test.
 */
const ELIGIBLE_SBIR: SbirEligibilityInputs = {
  program: "sbir",
  forProfitUsBusiness: true,
  employeeCountWithAffiliates: 25,
  usOwnershipPct: 100,
  piPrimarilyEmployed: true,
  researchPerformedInUs: true,
  vcOwned: false,
};

/** Baseline fully-eligible STTR applicant with a 40/30/30 work split + RI partner. */
const ELIGIBLE_STTR: SbirEligibilityInputs = {
  program: "sttr",
  forProfitUsBusiness: true,
  employeeCountWithAffiliates: 40,
  usOwnershipPct: 100,
  piPrimarilyEmployed: false, // PI sits at the research institution — fine for STTR
  researchPerformedInUs: true,
  vcOwned: false,
  hasResearchInstitutionPartner: true,
  smallBusinessWorkPct: 45,
  researchInstitutionWorkPct: 35,
};

describe("checkSbirEligibility — exported thresholds", () => {
  it("exposes the year-stamped statutory thresholds", () => {
    expect(SBIR_EMPLOYEE_LIMIT).toBe(500);
    expect(MIN_US_OWNERSHIP_PCT).toBe(51);
    expect(STTR_MIN_SB_WORK_PCT).toBe(40);
    expect(STTR_MIN_RI_WORK_PCT).toBe(30);
  });
});

describe("checkSbirEligibility — SBIR pass / fail", () => {
  it("a fully-eligible SBIR applicant passes every criterion", () => {
    const r = checkSbirEligibility(ELIGIBLE_SBIR);
    expect(r.program).toBe("sbir");
    expect(r.overallStatus).toBe("pass");
    expect(r.failCount).toBe(0);
    expect(r.conditionalCount).toBe(0);
    expect(r.criteria.every((c) => c.status === "pass")).toBe(true);
    // SBIR (no STTR criteria, no VC criterion): 5 criteria.
    expect(r.criteria).toHaveLength(5);
    expect(r.summary).toMatch(/meet all core SBIR/i);
  });

  it("500 or more employees (including affiliates) fails the size criterion", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, employeeCountWithAffiliates: 500 });
    const sizeCriterion = r.criteria.find((c) => c.label.includes("Fewer than"));
    expect(sizeCriterion?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
    expect(r.failCount).toBe(1);
  });

  it("exactly 499 employees still passes the size criterion (boundary)", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, employeeCountWithAffiliates: 499 });
    expect(r.overallStatus).toBe("pass");
  });

  it("below 51% U.S. ownership fails the ownership criterion", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, usOwnershipPct: 50 });
    const ownership = r.criteria.find((c) => c.label.includes("U.S.-owned"));
    expect(ownership?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("exactly 51% U.S. ownership passes (boundary)", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, usOwnershipPct: 51 });
    expect(r.overallStatus).toBe("pass");
  });

  it("a non-for-profit / non-U.S. business fails the first criterion", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, forProfitUsBusiness: false });
    expect(r.criteria[0]?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("research not performed in the U.S. fails", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, researchPerformedInUs: false });
    const research = r.criteria.find((c) => c.label.includes("performed primarily"));
    expect(research?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("SBIR with a PI not primarily employed by the small business fails", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, piPrimarilyEmployed: false });
    const pi = r.criteria.find((c) => c.label.includes("Principal Investigator"));
    expect(pi?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });
});

describe("checkSbirEligibility — VC-ownership conditional pathway", () => {
  it("VC-owned (otherwise eligible) yields a conditional pathway, not a fail", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_SBIR, vcOwned: true });
    const vc = r.criteria.find((c) => c.label.includes("VC"));
    expect(vc?.status).toBe("conditional");
    expect(vc?.detail).toMatch(/117-183/); // cites the 2022 Extension Act
    expect(r.overallStatus).toBe("conditional");
    expect(r.failCount).toBe(0);
    expect(r.conditionalCount).toBe(1);
    // The VC criterion is appended only when vcOwned is true.
    expect(r.criteria).toHaveLength(6);
  });

  it("a fail outranks the VC conditional in the overall status", () => {
    const r = checkSbirEligibility({
      ...ELIGIBLE_SBIR,
      vcOwned: true,
      employeeCountWithAffiliates: 600,
    });
    expect(r.failCount).toBe(1);
    expect(r.conditionalCount).toBe(1);
    expect(r.overallStatus).toBe("fail");
  });
});

describe("checkSbirEligibility — STTR", () => {
  it("a fully-eligible STTR applicant with a 45/35 split passes overall (PI is conditional)", () => {
    const r = checkSbirEligibility(ELIGIBLE_STTR);
    expect(r.program).toBe("sttr");
    // PI criterion is conditional for STTR => overall is conditional, not pass.
    expect(r.overallStatus).toBe("conditional");
    expect(r.failCount).toBe(0);
    expect(r.conditionalCount).toBe(1);
    // STTR adds RI-partner + 2 work-split criteria; PI is conditional. 8 total.
    expect(r.criteria).toHaveLength(8);
  });

  it("STTR PI criterion is conditional with N/A-style explanation regardless of the flag", () => {
    const piEmployed = checkSbirEligibility({ ...ELIGIBLE_STTR, piPrimarilyEmployed: true });
    const pi = piEmployed.criteria.find((c) => c.label.includes("Principal Investigator"));
    expect(pi?.status).toBe("conditional");
    expect(pi?.detail).toMatch(/either/i);
  });

  it("STTR without a research-institution partner fails", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_STTR, hasResearchInstitutionPartner: false });
    const partner = r.criteria.find((c) => c.label.includes("Research-institution partner"));
    expect(partner?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("STTR with the small-business work share below 40% fails", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_STTR, smallBusinessWorkPct: 35 });
    const sb = r.criteria.find((c) => c.label.includes("Small business performs"));
    expect(sb?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("STTR with the research-institution work share below 30% fails", () => {
    const r = checkSbirEligibility({ ...ELIGIBLE_STTR, researchInstitutionWorkPct: 25 });
    const ri = r.criteria.find((c) => c.label.includes("Research institution performs"));
    expect(ri?.status).toBe("fail");
    expect(r.overallStatus).toBe("fail");
  });

  it("STTR work-split boundaries (exactly 40 / 30) pass", () => {
    const r = checkSbirEligibility({
      ...ELIGIBLE_STTR,
      smallBusinessWorkPct: STTR_MIN_SB_WORK_PCT,
      researchInstitutionWorkPct: STTR_MIN_RI_WORK_PCT,
    });
    const sb = r.criteria.find((c) => c.label.includes("Small business performs"));
    const ri = r.criteria.find((c) => c.label.includes("Research institution performs"));
    expect(sb?.status).toBe("pass");
    expect(ri?.status).toBe("pass");
    // Still conditional overall because the STTR PI criterion is conditional.
    expect(r.overallStatus).toBe("conditional");
  });

  it("does NOT apply STTR work-split criteria to an SBIR check", () => {
    const r = checkSbirEligibility(ELIGIBLE_SBIR);
    expect(r.criteria.some((c) => c.label.includes("Research institution performs"))).toBe(false);
    expect(r.criteria.some((c) => c.label.includes("Small business performs"))).toBe(false);
  });
});

describe("checkSbirEligibility — overall-status precedence", () => {
  it("fail outranks conditional outranks pass", () => {
    // STTR fully passing the hard gates but PI conditional => conditional.
    const conditional = checkSbirEligibility(ELIGIBLE_STTR);
    expect(conditional.overallStatus).toBe("conditional");

    // Add a hard fail => overall flips to fail even with the conditional present.
    const failing = checkSbirEligibility({ ...ELIGIBLE_STTR, usOwnershipPct: 10 });
    expect(failing.conditionalCount).toBeGreaterThan(0);
    expect(failing.failCount).toBeGreaterThan(0);
    expect(failing.overallStatus).toBe("fail");

    // Pure SBIR, all pass, no conditionals => pass.
    const passing = checkSbirEligibility(ELIGIBLE_SBIR);
    expect(passing.overallStatus).toBe("pass");
  });
});

describe("checkSbirEligibility — validation", () => {
  it("throws RangeError on a negative employee count", () => {
    expect(() =>
      checkSbirEligibility({ ...ELIGIBLE_SBIR, employeeCountWithAffiliates: -1 }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when ownership % is outside 0–100", () => {
    expect(() => checkSbirEligibility({ ...ELIGIBLE_SBIR, usOwnershipPct: 101 })).toThrow(
      RangeError,
    );
    expect(() => checkSbirEligibility({ ...ELIGIBLE_SBIR, usOwnershipPct: -5 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError when an STTR work % is out of range", () => {
    expect(() =>
      checkSbirEligibility({ ...ELIGIBLE_STTR, smallBusinessWorkPct: 150 }),
    ).toThrow(RangeError);
    expect(() =>
      checkSbirEligibility({ ...ELIGIBLE_STTR, researchInstitutionWorkPct: -1 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite numeric input", () => {
    expect(() =>
      checkSbirEligibility({ ...ELIGIBLE_SBIR, employeeCountWithAffiliates: Number.NaN }),
    ).toThrow(TypeError);
    expect(() =>
      checkSbirEligibility({ ...ELIGIBLE_SBIR, usOwnershipPct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });

  it("throws RangeError on an unknown program value", () => {
    expect(() =>
      // @ts-expect-error — deliberately invalid program to exercise the guard
      checkSbirEligibility({ ...ELIGIBLE_SBIR, program: "phase-iii" }),
    ).toThrow(RangeError);
  });
});
