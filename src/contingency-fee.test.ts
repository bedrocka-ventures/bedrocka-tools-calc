import { describe, expect, it } from "vitest";

import { computeContingencyFee } from "./contingency-fee";

/**
 * Hand-verified reference scenario — $100,000 gross, 33.33% contingency,
 * $5,000 case costs, $10,000 liens, fee computed on the GROSS recovery
 * (costsBeforeFee = false, the common default):
 *
 *   feeBase         = 100,000.00                       (gross)
 *   attorneyFee     = 100,000 × 0.3333  = 33,330.00
 *   netToClient     = 100,000 − 33,330 − 5,000 − 10,000 = 51,670.00
 *   netToClientPct  = 51,670 / 100,000  × 100 = 51.67%
 *   effectiveFeePct = 33,330 / 100,000  × 100 = 33.33%
 *
 * Costs-before-fee variant (costsBeforeFee = true) — same inputs:
 *
 *   feeBase         = 100,000 − 5,000   = 95,000.00     (net of costs)
 *   attorneyFee     = 95,000 × 0.3333   = 31,663.50
 *   netToClient     = 100,000 − 31,663.50 − 5,000 − 10,000 = 53,336.50
 *   netToClientPct  = 53,336.50 / 100,000 × 100 = 53.34%  (53.3365 → 53.34)
 *   effectiveFeePct = 31,663.50 / 100,000 × 100 = 31.66%  (31.6635 → 31.66)
 *
 * The costs-before-fee variant lowers the fee base, so the attorney fee is
 * smaller and the client keeps more — the more client-favorable convention.
 */

describe("computeContingencyFee — reference scenario (fee on gross)", () => {
  const r = computeContingencyFee({
    grossRecovery: 100_000,
    contingencyPct: 33.33,
    caseCosts: 5_000,
    liens: 10_000,
    costsBeforeFee: false,
  });

  it("uses the gross recovery as the fee base", () => {
    expect(r.feeBase).toBe(100_000);
  });

  it("computes the attorney fee on the gross (33.33% → $33,330)", () => {
    expect(r.attorneyFee).toBe(33_330);
  });

  it("nets the client $51,670 after fee, costs, and liens", () => {
    expect(r.netToClient).toBe(51_670);
  });

  it("reports net-to-client and effective-fee percentages of the gross", () => {
    expect(r.netToClientPct).toBe(51.67);
    expect(r.effectiveFeePct).toBe(33.33);
  });

  it("echoes back case costs and liens", () => {
    expect(r.caseCosts).toBe(5_000);
    expect(r.liens).toBe(10_000);
  });

  it("when fee is on the gross, effectiveFeePct equals the contingency rate", () => {
    expect(r.effectiveFeePct).toBe(33.33);
  });
});

describe("computeContingencyFee — costs-before-fee lowers the base and raises net", () => {
  const onGross = computeContingencyFee({
    grossRecovery: 100_000,
    contingencyPct: 33.33,
    caseCosts: 5_000,
    liens: 10_000,
    costsBeforeFee: false,
  });
  const beforeFee = computeContingencyFee({
    grossRecovery: 100_000,
    contingencyPct: 33.33,
    caseCosts: 5_000,
    liens: 10_000,
    costsBeforeFee: true,
  });

  it("shrinks the fee base to (gross − costs)", () => {
    expect(beforeFee.feeBase).toBe(95_000); // 100,000 − 5,000
  });

  it("produces a smaller attorney fee (31,663.50 < 33,330)", () => {
    expect(beforeFee.attorneyFee).toBe(31_663.5);
    expect(beforeFee.attorneyFee).toBeLessThan(onGross.attorneyFee);
  });

  it("leaves the client with more take-home ($53,336.50 > $51,670)", () => {
    expect(beforeFee.netToClient).toBe(53_336.5);
    expect(beforeFee.netToClient).toBeGreaterThan(onGross.netToClient);
    expect(beforeFee.netToClientPct).toBe(53.34); // 53.3365 → 53.34
  });

  it("yields an effective fee BELOW the nominal contingency rate", () => {
    expect(beforeFee.effectiveFeePct).toBe(31.66); // 31.6635 → 31.66
    expect(beforeFee.effectiveFeePct).toBeLessThan(33.33);
  });

  it("defaults costsBeforeFee to false (fee on gross) when omitted", () => {
    const withoutFlag = computeContingencyFee({
      grossRecovery: 100_000,
      contingencyPct: 33.33,
      caseCosts: 5_000,
      liens: 10_000,
    });
    expect(withoutFlag).toEqual(onGross);
  });
});

describe("computeContingencyFee — negative net surfaces a shortfall", () => {
  it("does NOT floor the net when liens + fee + costs exceed the recovery", () => {
    // $50,000 gross, 40% fee ($20,000), $8,000 costs, $30,000 liens.
    //   net = 50,000 − 20,000 − 8,000 − 30,000 = −8,000  (shortfall)
    const r = computeContingencyFee({
      grossRecovery: 50_000,
      contingencyPct: 40,
      caseCosts: 8_000,
      liens: 30_000,
      costsBeforeFee: false,
    });
    expect(r.attorneyFee).toBe(20_000);
    expect(r.netToClient).toBe(-8_000);
    expect(r.netToClient).toBeLessThan(0);
    expect(r.netToClientPct).toBe(-16); // −8,000 / 50,000 × 100
  });
});

describe("computeContingencyFee — edge cases", () => {
  it("zero costs and zero liens net (gross − fee) only", () => {
    const r = computeContingencyFee({
      grossRecovery: 100_000,
      contingencyPct: 40,
      caseCosts: 0,
      liens: 0,
    });
    expect(r.attorneyFee).toBe(40_000);
    expect(r.netToClient).toBe(60_000);
    expect(r.netToClientPct).toBe(60);
    expect(r.effectiveFeePct).toBe(40);
  });

  it("a 0% contingency leaves the full recovery minus costs and liens", () => {
    const r = computeContingencyFee({
      grossRecovery: 80_000,
      contingencyPct: 0,
      caseCosts: 2_000,
      liens: 3_000,
    });
    expect(r.attorneyFee).toBe(0);
    expect(r.effectiveFeePct).toBe(0);
    expect(r.netToClient).toBe(75_000); // 80,000 − 0 − 2,000 − 3,000
  });

  it("rounds money and percentages to two decimal places", () => {
    // 33.33% of 12,345.67 = 4,114.808811 → 4,114.81
    const r = computeContingencyFee({
      grossRecovery: 12_345.67,
      contingencyPct: 33.33,
      caseCosts: 100.5,
      liens: 0,
    });
    expect(r.attorneyFee).toBe(4_114.81);
    expect(r.caseCosts).toBe(100.5);
  });
});

describe("computeContingencyFee — validation", () => {
  it("throws RangeError when contingencyPct exceeds 50", () => {
    expect(() =>
      computeContingencyFee({
        grossRecovery: 100_000,
        contingencyPct: 55,
        caseCosts: 0,
        liens: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when contingencyPct is negative", () => {
    expect(() =>
      computeContingencyFee({
        grossRecovery: 100_000,
        contingencyPct: -5,
        caseCosts: 0,
        liens: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a non-positive gross recovery", () => {
    expect(() =>
      computeContingencyFee({ grossRecovery: 0, contingencyPct: 33.33, caseCosts: 0, liens: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      computeContingencyFee({
        grossRecovery: -1_000,
        contingencyPct: 33.33,
        caseCosts: 0,
        liens: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on negative case costs or negative liens", () => {
    expect(() =>
      computeContingencyFee({
        grossRecovery: 100_000,
        contingencyPct: 33.33,
        caseCosts: -1,
        liens: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeContingencyFee({
        grossRecovery: 100_000,
        contingencyPct: 33.33,
        caseCosts: 0,
        liens: -1,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeContingencyFee({
        grossRecovery: Number.NaN,
        contingencyPct: 33.33,
        caseCosts: 0,
        liens: 0,
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeContingencyFee({
        grossRecovery: 100_000,
        contingencyPct: Number.POSITIVE_INFINITY,
        caseCosts: 0,
        liens: 0,
      }),
    ).toThrow(TypeError);
  });
});
