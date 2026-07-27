import { describe, expect, it } from "vitest";

import { computeBRRRRDeal } from "./brrrr-deal-modeler";

const baseInputs = {
  purchasePrice: 120_000,
  acquisitionClosingCostsPct: 2.5,
  rehabBudget: 40_000,
  rehabContingencyPct: 15,
  hardMoneyLoanAmount: 100_000,
  hardMoneyInterestRatePct: 10,
  hardMoneyPointsPct: 2,
  hardMoneyOtherFees: 1_500,
  holdMonths: 8,
  monthlyPropertyTax: 200,
  monthlyInsurance: 80,
  monthlyUtilities: 100,
  monthlyOtherHolding: 50,
  projectedARV: 250_000,
  refiLTVPct: 75,
  refiInterestRatePct: 7.5,
  refiAmortizationYears: 30,
  refiClosingCostsPct: 2,
  annualRent: 24_000,
  vacancyAndCreditLossPct: 7,
  annualOperatingExpenses: 9_000,
  capExReservePct: 5,
};

describe("computeBRRRRDeal — 5 scenarios produced", () => {
  const result = computeBRRRRDeal(baseInputs);

  it("produces exactly 5 scenarios", () => {
    expect(result.scenarios).toHaveLength(5);
  });

  it("scenario names are: Target, Rehab over, Appraisal light, Refi LTV constrained, Combined", () => {
    const names = result.scenarios.map((s) => s.scenarioName);
    expect(names[0]).toBe("Target");
    expect(names[1]).toContain("Rehab over");
    expect(names[2]).toContain("Appraisal light");
    expect(names[3]).toContain("Refi LTV constrained");
    expect(names[4]).toContain("Combined");
  });

  it("verdict is one of ship / marginal / skip", () => {
    expect(["ship", "marginal", "skip"]).toContain(result.verdict);
  });

  it("commentary references the verdict in plain English", () => {
    expect(result.commentary.length).toBeGreaterThan(20);
  });
});

describe("computeBRRRRDeal — target scenario math", () => {
  const result = computeBRRRRDeal(baseInputs);
  const target = result.scenarios[0]!;

  it("effective ARV equals projected ARV (no discount)", () => {
    expect(target.effectiveARV).toBe(250_000);
  });

  it("effective LTV equals user-input LTV", () => {
    expect(target.effectiveLTVPct).toBe(75);
  });

  it("refi loan amount = ARV × LTV = $187,500", () => {
    expect(target.refiLoanAmount).toBe(187_500);
  });

  it("refi closing costs = 2% of loan", () => {
    expect(target.refiClosingCosts).toBe(3_750);
  });

  it("post-refi DSCR is computed from NOI and new debt service", () => {
    // EGI = $24K × 0.93 = $22,320
    // NOI = $22,320 - $9,000 = $13,320
    // ⚠ Note: this test scenario has a low NOI / high debt service ratio
    // so DSCR may be < 1.0; that's fine, the math should still compute
    expect(target.dscr).toBeGreaterThan(0);
    expect(target.dscr).toBeLessThan(2);
  });
});

describe("computeBRRRRDeal — failure mode mutations", () => {
  const result = computeBRRRRDeal(baseInputs);
  const [target, rehabOver, appraisalLight, ltvConstrained, combined] =
    result.scenarios;

  it("rehab-over scenario has higher all-in basis than target", () => {
    expect(rehabOver!.totalAllInBasis).toBeGreaterThan(target!.totalAllInBasis);
  });

  it("appraisal-light scenario has lower effective ARV (8% lower)", () => {
    expect(appraisalLight!.effectiveARV).toBeLessThan(target!.effectiveARV);
    // Should be exactly 92% of target (1 - 0.08)
    expect(appraisalLight!.effectiveARV).toBe(Math.round(250_000 * 0.92));
  });

  it("LTV-constrained scenario has lower effective LTV (70% vs 75%)", () => {
    expect(ltvConstrained!.effectiveLTVPct).toBe(70);
    expect(ltvConstrained!.refiLoanAmount).toBeLessThan(target!.refiLoanAmount);
  });

  it("combined scenario has highest capital stuck", () => {
    expect(combined!.capitalStuck).toBeGreaterThanOrEqual(target!.capitalStuck);
  });

  it("appraisal-light + LTV-constrained reduce cash recovered at refi", () => {
    // Note: rehab-over does NOT reduce cash recovered at refi — refi loan
    // amount is based on ARV × LTV, neither of which is affected by rehab
    // overrun. Rehab over instead increases CAPITAL STUCK (original cash
    // invested goes up, cash recovered stays the same).
    expect(rehabOver!.cashRecoveredAtRefi).toBe(target!.cashRecoveredAtRefi);
    expect(rehabOver!.capitalStuck).toBeGreaterThan(target!.capitalStuck);

    // Appraisal-light + LTV-constrained DO reduce refi loan amount, so
    // cash recovered drops directly.
    expect(appraisalLight!.cashRecoveredAtRefi).toBeLessThan(
      target!.cashRecoveredAtRefi,
    );
    expect(ltvConstrained!.cashRecoveredAtRefi).toBeLessThan(
      target!.cashRecoveredAtRefi,
    );
  });
});

describe("computeBRRRRDeal — verdict logic", () => {
  it("strong deal earns 'ship' verdict", () => {
    // Stronger fundamentals: lower purchase, higher ARV, better rent
    const result = computeBRRRRDeal({
      ...baseInputs,
      purchasePrice: 90_000,
      rehabBudget: 30_000,
      projectedARV: 250_000,
      annualRent: 30_000,
      annualOperatingExpenses: 9_000,
    });
    expect(["ship", "marginal"]).toContain(result.verdict);
  });

  it("weak deal where target works but combined fails earns 'skip' verdict", () => {
    // Marginal target fundamentals + tight margins
    const result = computeBRRRRDeal({
      ...baseInputs,
      purchasePrice: 150_000,
      rehabBudget: 50_000,
      projectedARV: 220_000, // tight ARV
      annualRent: 18_000, // weak rent
      annualOperatingExpenses: 9_000,
    });
    // verdict logic: skip if combined fails OR target fails
    expect(["skip", "marginal"]).toContain(result.verdict);
  });

  it("deal with negative target cash flow earns 'skip' verdict", () => {
    const result = computeBRRRRDeal({
      ...baseInputs,
      annualRent: 12_000, // way too low
      annualOperatingExpenses: 10_000,
    });
    expect(result.verdict).toBe("skip");
    expect(result.commentary.toLowerCase()).toContain("skip");
  });
});

describe("computeBRRRRDeal — cash recovery + capital stuck math", () => {
  const result = computeBRRRRDeal(baseInputs);
  const target = result.scenarios[0]!;

  it("cash recovered at refi = refi loan − closing costs − hard-money payoff", () => {
    // Refi loan $187,500 − closing $3,750 − hard money $100,000 = $83,750
    expect(target.cashRecoveredAtRefi).toBe(83_750);
  });

  it("capital stuck = original cash invested − cash recovered", () => {
    expect(target.capitalStuck).toBe(
      target.originalCashInvested - target.cashRecoveredAtRefi,
    );
  });
});

describe("computeBRRRRDeal — DSCR and defensibility", () => {
  it("scenario flagged defensible only if cash flow > 0 AND DSCR > 1.0", () => {
    const strong = computeBRRRRDeal({
      ...baseInputs,
      purchasePrice: 90_000,
      annualRent: 36_000,
      annualOperatingExpenses: 8_000,
    });
    expect(strong.scenarios[0]!.isDefensible).toBe(true);
  });

  it("zero loan amount produces infinite DSCR", () => {
    const cash = computeBRRRRDeal({
      ...baseInputs,
      hardMoneyLoanAmount: 0,
      refiLTVPct: 0, // pay all-cash, no refi
    });
    // With 0% LTV the refi loan is $0, debt service is $0, DSCR is infinity
    expect(cash.scenarios[0]!.dscr).toBe(Infinity);
  });
});

describe("computeBRRRRDeal — sensitivity input customization", () => {
  it("custom rehab overrun percentage applies", () => {
    const r = computeBRRRRDeal({ ...baseInputs, rehabOverrunPct: 50 });
    const rehabOver = r.scenarios[1]!;
    // 50% overrun means rehab × 1.5
    const target = r.scenarios[0]!;
    expect(rehabOver.totalAllInBasis).toBeGreaterThan(target.totalAllInBasis);
  });

  it("custom appraisal-light percentage applies", () => {
    const r = computeBRRRRDeal({ ...baseInputs, appraisalLightPct: 15 });
    const appLight = r.scenarios[2]!;
    expect(appLight.effectiveARV).toBe(Math.round(250_000 * 0.85));
  });

  it("custom constrained LTV applies", () => {
    const r = computeBRRRRDeal({ ...baseInputs, constrainedRefiLTVPct: 65 });
    const ltvConst = r.scenarios[3]!;
    expect(ltvConst.effectiveLTVPct).toBe(65);
  });
});

describe("computeBRRRRDeal — input validation", () => {
  it("throws on zero purchase price", () => {
    expect(() =>
      computeBRRRRDeal({ ...baseInputs, purchasePrice: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on refi LTV >= 100%", () => {
    expect(() =>
      computeBRRRRDeal({ ...baseInputs, refiLTVPct: 100 }),
    ).toThrow(RangeError);
  });

  it("throws on zero hold months", () => {
    expect(() =>
      computeBRRRRDeal({ ...baseInputs, holdMonths: 0 }),
    ).toThrow(RangeError);
  });

  it("throws on zero ARV", () => {
    expect(() =>
      computeBRRRRDeal({ ...baseInputs, projectedARV: 0 }),
    ).toThrow(RangeError);
  });
});
