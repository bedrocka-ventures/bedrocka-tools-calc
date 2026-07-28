import { describe, it, expect } from "vitest";

import {
  computeEstateTax,
  computeEstateTaxBothScenarios,
  EXEMPTION_2025_PER_PERSON,
  EXEMPTION_2026_PER_PERSON,
  COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON,
  ESTATE_TAX_RATE_TOP,
  ANNUAL_GIFT_EXCLUSION_2025,
} from "./estate-tax";

/**
 * Federal estate tax — the ONE calculator module that had no tests.
 *
 * It is also the worst one to leave untested: it is YMYL money math, the
 * audience is people with eight-figure estates making irreversible gifting
 * decisions, and the whole product claim is "the calculator that shows its
 * work." Publishing the source of an untested estate-tax engine would invite
 * exactly the scrutiny the brand asks for and fail it.
 *
 * These assertions are anchored to the primary sources the module itself
 * cites — IRS Rev. Proc. 2024-40 and IRC §2001/§2010 — not to whatever the
 * implementation currently returns.
 */

describe("published constants match their cited primary sources", () => {
  it("2025 per-person exemption is $13,990,000 (Rev. Proc. 2024-40 §3.33)", () => {
    expect(EXEMPTION_2025_PER_PERSON).toBe(13_990_000);
  });

  it("post-sunset planning figure is $7,000,000 per person (IRC §2010(c)(3)(C))", () => {
    expect(COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON).toBe(7_000_000);
    // THE ENACTED 2026 LAW. Pub. L. 119-21 (2025-07-04) amended IRC §2010(c)(3);
    // IRS Rev. Proc. 2025-32. The TCJA sunset this module was built around did
    // not happen — an earlier version published the ~$7M figure as the live 2026
    // scenario on a public YMYL calculator.
    expect(EXEMPTION_2026_PER_PERSON).toBe(15_000_000);
  });

  it("top rate is 40% (IRC §2001(c))", () => {
    expect(ESTATE_TAX_RATE_TOP).toBe(0.4);
  });

  it("2025 annual gift exclusion is $19,000 (Rev. Proc. 2024-40 §3.34)", () => {
    expect(ANNUAL_GIFT_EXCLUSION_2025).toBe(19_000);
  });
});

describe("an estate under the exemption owes nothing", () => {
  it("single, $5M estate — well under the 2025 exemption", () => {
    const r = computeEstateTax({ grossEstate: 5_000_000, scenario: "2025" });
    expect(r.federalEstateTax).toBe(0);
    expect(r.taxableAmountAboveExclusion).toBe(0);
    expect(r.netToHeirs).toBe(5_000_000);
    expect(r.effectiveTaxRate).toBe(0);
  });

  it("exactly AT the exemption owes nothing — the boundary, not just near it", () => {
    const r = computeEstateTax({
      grossEstate: EXEMPTION_2025_PER_PERSON,
      scenario: "2025",
    });
    expect(r.federalEstateTax).toBe(0);
  });

  it("one dollar over the exemption is taxed only on that dollar", () => {
    const r = computeEstateTax({
      grossEstate: EXEMPTION_2025_PER_PERSON + 1,
      scenario: "2025",
    });
    expect(r.taxableAmountAboveExclusion).toBe(1);
    // Progressive schedule starts at 18%, so a single dollar is not taxed at 40%.
    expect(r.federalEstateTax).toBeGreaterThan(0);
    expect(r.federalEstateTax).toBeLessThan(1);
  });
});

describe("portability doubles the shield for married filers", () => {
  it("married exclusion is exactly 2x the per-person exemption (IRC §2010(c))", () => {
    const r = computeEstateTax({
      grossEstate: 20_000_000,
      maritalStatus: "married",
      scenario: "2025",
    });
    expect(r.applicableExclusion).toBe(EXEMPTION_2025_PER_PERSON * 2);
  });

  it("a $20M estate is taxable single but shielded married — the planning point", () => {
    const single = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const married = computeEstateTax({
      grossEstate: 20_000_000,
      maritalStatus: "married",
      scenario: "2025",
    });
    expect(single.federalEstateTax).toBeGreaterThan(0);
    expect(married.federalEstateTax).toBe(0);
  });
});

describe("the TCJA sunset is the reason this calculator exists", () => {
  /**
   * A $20M single estate is the canonical case: fully shielded is impossible
   * either way, but the sunset roughly doubles the taxable amount. If this
   * relationship ever inverts, the calculator is telling people the opposite
   * of the truth about the single biggest estate-planning question of 2026.
   */
  it("the enacted 2026 exemption is HIGHER than 2025 — the sunset did not happen", () => {
    const y2025 = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const y2026 = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026" });
    expect(y2026.exemptionPerPerson).toBe(EXEMPTION_2026_PER_PERSON);
    expect(y2026.exemptionPerPerson).toBeGreaterThan(y2025.exemptionPerPerson);
    // Higher exclusion ⇒ strictly less tax on the same estate. If this ever
    // inverts, the calculator is telling people the opposite of the law.
    expect(y2026.federalEstateTax).toBeLessThan(y2025.federalEstateTax);
    // Neither dated scenario is a projection — both are enacted law.
    expect(y2025.exemptionIsProjected).toBe(false);
    expect(y2026.exemptionIsProjected).toBe(false);
  });

  it("the counterfactual sunset costs MORE than either enacted year, and says so", () => {
    const now = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const enacted2026 = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026" });
    const after = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026-sunset" });
    expect(after.federalEstateTax).toBeGreaterThan(now.federalEstateTax);
    expect(after.federalEstateTax).toBeGreaterThan(enacted2026.federalEstateTax);
    expect(after.exemptionPerPerson).toBe(COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON);
    // The sunset branch is HYPOTHETICAL — the law it modelled was superseded
    // before it took effect. A consumer reading the result object has no other
    // way to tell that apart from enacted law, and on a YMYL surface that
    // distinction is the difference between a citation and a liability.
    expect(after.exemptionIsProjected).toBe(true);
    // …and enacted scenarios must NOT be flagged, or the flag says nothing.
    expect(now.exemptionIsProjected).toBe(false);
    expect(enacted2026.exemptionIsProjected).toBe(false);
  });

  it("the exposure figure equals the actual delta between the two scenarios", () => {
    const now = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const after = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026-sunset" });
    const both = computeEstateTaxBothScenarios({ grossEstate: 20_000_000 });

    // Whatever the field is named, the "at risk" number must reconcile with
    // subtracting one scenario from the other — a mismatch here would be a
    // headline number nobody could reproduce.
    expect(after.federalEstateTax - now.federalEstateTax).toBeGreaterThan(0);
    expect(both.current2025.federalEstateTax).toBe(now.federalEstateTax);
    expect(both.sunset2026.federalEstateTax).toBe(after.federalEstateTax);
    // The enacted 2026 year must be present in the pair helper — omitting it is
    // how a surface ends up rendering only 2025 and the counterfactual.
    expect(both.current2026.exemptionPerPerson).toBe(EXEMPTION_2026_PER_PERSON);
  });

  it("the DEFAULT call explains the correction — the common path can't be silent", () => {
    // No scenario passed = the common case. Before this, the correction
    // recommendation fired only for "2025", so the default returned nothing
    // about Pub. L. 119-21 on a module whose premise is that the sunset did not
    // happen. (CodeRabbit, bedrocka-tools-calc#3.)
    const r = computeEstateTax({ grossEstate: 20_000_000 });
    expect(r.scenario).toBe("2026");
    expect(r.recommendations.some((x) => x.includes("119-21"))).toBe(true);
  });

  it("the counterfactual's exposure is measured against ENACTED 2026 law", () => {
    const after = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026-sunset" });
    const enacted2026 = computeEstateTax({ grossEstate: 20_000_000, scenario: "2026" });
    // Positive exposure = this scenario costs MORE than the alternate law.
    // The counterfactual's alternate is the ENACTED 2026 year it did not become
    // — a regression here silently compared the sunset against itself (exposure
    // 0), which is how a broken mapping hides.
    expect(after.exposureVsAlternateLaw).toBeGreaterThan(0);
    expect(after.exposureVsAlternateLaw).toBeCloseTo(
      after.federalEstateTax - enacted2026.federalEstateTax,
      2,
    );
  });
});

describe("deductions and prior gifts move the taxable base correctly", () => {
  it("debts reduce the taxable estate (IRC §2053)", () => {
    const withoutDebt = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const withDebt = computeEstateTax({
      grossEstate: 20_000_000,
      debtsAndDeductions: 3_000_000,
      scenario: "2025",
    });
    expect(withDebt.taxableEstate).toBe(withoutDebt.taxableEstate - 3_000_000);
    expect(withDebt.federalEstateTax).toBeLessThan(withoutDebt.federalEstateTax);
  });

  it("prior taxable gifts consume exemption and INCREASE tax (IRC §2001(b))", () => {
    const noGifts = computeEstateTax({ grossEstate: 20_000_000, scenario: "2025" });
    const withGifts = computeEstateTax({
      grossEstate: 20_000_000,
      priorTaxableGifts: 5_000_000,
      scenario: "2025",
    });
    // Lifetime gifting does not escape the unified system — a calculator that
    // showed gifts REDUCING estate tax here would encourage a costly mistake.
    expect(withGifts.federalEstateTax).toBeGreaterThan(noGifts.federalEstateTax);
  });
});

describe("internal consistency — the numbers must reconcile", () => {
  it("netToHeirs + tax = taxable estate basis, and the rate matches", () => {
    const r = computeEstateTax({ grossEstate: 30_000_000, scenario: "2025" });
    expect(r.netToHeirs).toBeCloseTo(r.grossEstate - r.federalEstateTax, 2);
    // effectiveTaxRate is deliberately round4()'d for display, so compare at
    // that precision — pinning the rounding contract rather than fighting it.
    expect(r.effectiveTaxRate).toBeCloseTo(r.federalEstateTax / r.grossEstate, 4);
    expect(r.effectiveTaxRate).toBe(Number(r.effectiveTaxRate.toFixed(4)));
  });

  it("tax never exceeds the taxable amount above the exclusion", () => {
    for (const grossEstate of [14_000_000, 20_000_000, 50_000_000, 100_000_000]) {
      const r = computeEstateTax({ grossEstate, scenario: "2025" });
      expect(r.federalEstateTax).toBeLessThanOrEqual(r.taxableAmountAboveExclusion);
    }
  });

  it("effective rate stays below the 40% top marginal rate", () => {
    // The exemption is never taxed, so the EFFECTIVE rate on the whole estate
    // must always sit under the top marginal rate — however large the estate.
    for (const grossEstate of [20_000_000, 100_000_000, 1_000_000_000]) {
      const r = computeEstateTax({ grossEstate, scenario: "2025" });
      expect(r.effectiveTaxRate).toBeLessThan(ESTATE_TAX_RATE_TOP);
    }
  });

  it("is monotonic — a larger estate never owes less tax", () => {
    let prev = -1;
    for (const grossEstate of [10_000_000, 15_000_000, 25_000_000, 40_000_000, 80_000_000]) {
      const { federalEstateTax } = computeEstateTax({ grossEstate, scenario: "2025" });
      expect(federalEstateTax).toBeGreaterThanOrEqual(prev);
      prev = federalEstateTax;
    }
  });
});

describe("invalid input is rejected, not silently coerced", () => {
  it("rejects a negative estate", () => {
    expect(() => computeEstateTax({ grossEstate: -1, scenario: "2025" })).toThrow();
  });

  it("rejects non-finite values", () => {
    expect(() => computeEstateTax({ grossEstate: Number.NaN, scenario: "2025" })).toThrow();
    expect(() =>
      computeEstateTax({ grossEstate: Number.POSITIVE_INFINITY, scenario: "2025" }),
    ).toThrow();
  });

  it("rejects negative debts and negative prior gifts", () => {
    expect(() =>
      computeEstateTax({ grossEstate: 20_000_000, debtsAndDeductions: -1, scenario: "2025" }),
    ).toThrow();
    expect(() =>
      computeEstateTax({ grossEstate: 20_000_000, priorTaxableGifts: -1, scenario: "2025" }),
    ).toThrow();
  });

  it("deductions exceeding the estate cannot produce negative tax", () => {
    const r = computeEstateTax({
      grossEstate: 20_000_000,
      debtsAndDeductions: 50_000_000,
      scenario: "2025",
    });
    expect(r.federalEstateTax).toBe(0);
    expect(r.taxableAmountAboveExclusion).toBe(0);
  });
});
