import { describe, it, expect } from "vitest";
import { computeSelfEmploymentTax } from "./self-employment-tax";

describe("computeSelfEmploymentTax — textbook cases", () => {
  it("$50K SE earnings, single → SE tax ≈ $7,065 (15.3% on net 92.35% earnings)", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 50_000,
      filingStatus: "single",
    });
    // 50,000 × 0.9235 = 46,175 net
    expect(r.netEarningsFromSE).toBeCloseTo(46_175, 2);
    // SS:    46,175 × 0.124 = 5,725.70
    // Medi:  46,175 × 0.029 = 1,339.08
    // Total: 7,064.78
    expect(r.socialSecurityPortion).toBeCloseTo(5_725.7, 1);
    expect(r.medicarePortion).toBeCloseTo(1_339.08, 1);
    expect(r.additionalMedicareTax).toBe(0);
    expect(r.seTaxTotal).toBeCloseTo(7_064.78, 1);
    // Half-deduction = 7,064.78 / 2 = 3,532.39
    expect(r.seTaxDeduction).toBeCloseTo(3_532.39, 1);
    // Effective rate = 7,064.78 / 50,000 ≈ 14.13%
    expect(r.effectiveSeTaxRate).toBeCloseTo(0.1413, 3);
  });

  it("$200K SE earnings → SS portion caps at SS wage base; Medicare on full net", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 200_000,
      filingStatus: "single",
    });
    // 200,000 × 0.9235 = 184,700 net
    expect(r.netEarningsFromSE).toBeCloseTo(184_700, 2);
    // SS portion: min(184,700, 176,100) × 0.124 = 21,836.40
    expect(r.socialSecurityPortion).toBeCloseTo(21_836.4, 1);
    // Medicare on full 184,700 × 0.029 = 5,356.30
    expect(r.medicarePortion).toBeCloseTo(5_356.3, 1);
    // 184,700 < 200,000 surtax threshold for single
    expect(r.additionalMedicareTax).toBe(0);
    expect(r.seTaxTotal).toBeCloseTo(27_192.7, 1);
  });

  it("$80K SE cross-check: 80,000 × 0.9235 × 0.153 ≈ $11,303.64", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 80_000,
      filingStatus: "single",
    });
    // 80,000 × 0.9235 = 73,880 net earnings
    expect(r.netEarningsFromSE).toBeCloseTo(73_880, 2);
    // 73,880 × 0.153 = 11,303.64
    expect(r.seTaxTotal).toBeCloseTo(11_303.64, 1);
  });
});

describe("computeSelfEmploymentTax — W-2 wage interaction", () => {
  it("$50K SE + $100K W-2, single → SS portion uses remaining wage base", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 50_000,
      wagesSubjectToSS: 100_000,
      filingStatus: "single",
    });
    // Net SE = 46,175. Remaining cap = 176,100 - 100,000 = 76,100.
    // SS-eligible SE = min(46,175, 76,100) = 46,175
    // SS portion = 46,175 × 0.124 = 5,725.70
    expect(r.socialSecurityPortion).toBeCloseTo(5_725.7, 1);
    // Medicare = 46,175 × 0.029 = 1,339.08
    expect(r.medicarePortion).toBeCloseTo(1_339.08, 1);
    // Combined wages 100K + 46,175 = 146,175 < 200K → no surtax
    expect(r.additionalMedicareTax).toBe(0);
  });

  it("W-2 wages > SS wage base → SS portion of SE tax = 0", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 50_000,
      wagesSubjectToSS: 200_000, // exceeds 176,100 SS cap
      filingStatus: "single",
    });
    expect(r.socialSecurityPortion).toBe(0);
    // Medicare still applies to full net SE earnings
    expect(r.medicarePortion).toBeCloseTo(46_175 * 0.029, 1);
    // Combined wages 200K + 46,175 = 246,175 > 200K threshold
    // W-2 wages alone (200K) hit threshold, so all SE earnings are subject to surtax
    // Surtax = 46,175 × 0.009 = 415.575
    expect(r.additionalMedicareTax).toBeCloseTo(415.58, 1);
  });

  it("Large SE income with W-2 wages partially filling SS cap", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 150_000,
      wagesSubjectToSS: 50_000,
      filingStatus: "single",
    });
    // Net SE = 138,525. Remaining SS cap = 176,100 - 50,000 = 126,100.
    // SS-eligible SE = min(138,525, 126,100) = 126,100
    // SS portion = 126,100 × 0.124 = 15,636.40
    expect(r.socialSecurityPortion).toBeCloseTo(15_636.4, 1);
  });
});

describe("computeSelfEmploymentTax — Additional Medicare surtax", () => {
  it("$300K SE single → 0.9% surtax on combined earnings above $200K", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 300_000,
      filingStatus: "single",
    });
    // Net SE = 277,050. Combined = 277,050 (no W-2). Threshold = 200K.
    // Surtax base = 277,050 - 200,000 = 77,050
    // Surtax = 77,050 × 0.009 = 693.45
    expect(r.additionalMedicareTax).toBeCloseTo(693.45, 1);
    // SS portion capped: 176,100 × 0.124 = 21,836.40
    expect(r.socialSecurityPortion).toBeCloseTo(21_836.4, 1);
    // Medicare full: 277,050 × 0.029 = 8,034.45
    expect(r.medicarePortion).toBeCloseTo(8_034.45, 1);
    // Total = 21,836.40 + 8,034.45 + 693.45 = 30,564.30
    expect(r.seTaxTotal).toBeCloseTo(30_564.3, 1);
    // Deduction = (SS + Medicare) / 2 = (21,836.40 + 8,034.45) / 2 = 14,935.43
    // Surtax NOT included in deduction
    expect(r.seTaxDeduction).toBeCloseTo(14_935.43, 1);
  });

  it("MFJ at same income → surtax threshold doubles to $250K", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 300_000,
      filingStatus: "mfj",
    });
    // Net SE = 277,050. MFJ threshold = 250K.
    // Surtax base = 277,050 - 250,000 = 27,050
    // Surtax = 27,050 × 0.009 = 243.45
    expect(r.additionalMedicareTax).toBeCloseTo(243.45, 1);
  });
});

describe("computeSelfEmploymentTax — tier interactions", () => {
  it("Effective rate decreases past SS wage base (SS portion stops growing)", () => {
    // At $100K SE: net = 92,350; SS portion = 92,350 × 0.124 = 11,451.40
    //   Medicare = 92,350 × 0.029 = 2,678.15; total = 14,129.55
    //   Effective = 14,129.55 / 100,000 = 14.13%
    const small = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 100_000,
      filingStatus: "single",
    });
    // At $500K SE: net = 461,750; SS capped at 21,836.40
    //   Medicare = 461,750 × 0.029 = 13,390.75; surtax = (461,750 - 200,000) × 0.009 = 2,355.75
    //   Total = 21,836.40 + 13,390.75 + 2,355.75 = 37,582.90
    //   Effective = 37,582.90 / 500,000 = 7.52%
    const large = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 500_000,
      filingStatus: "single",
    });
    expect(large.effectiveSeTaxRate).toBeLessThan(small.effectiveSeTaxRate);
  });

  it("Half-deduction uses SS+Medicare only, not the surtax", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 500_000,
      filingStatus: "single",
    });
    // Deduction = (SS + Medicare) × 0.5 = (21,836.40 + 13,390.75) × 0.5 = 17,613.575
    const expectedDeduction = (r.socialSecurityPortion + r.medicarePortion) / 2;
    expect(r.seTaxDeduction).toBeCloseTo(expectedDeduction, 1);
    // Confirm surtax is NOT in the deduction
    expect(r.seTaxDeduction).toBeLessThan(r.seTaxTotal / 2);
  });
});

describe("computeSelfEmploymentTax — edge cases", () => {
  it("Net SE earnings below $400 floor → SE tax = 0 (IRC §1402(b)(2))", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 300, // 300 × 0.9235 = 277.05 < 400
      filingStatus: "single",
    });
    expect(r.seTaxTotal).toBe(0);
    expect(r.seTaxDeduction).toBe(0);
    expect(r.socialSecurityPortion).toBe(0);
    expect(r.medicarePortion).toBe(0);
  });

  it("Negative SE earnings (business loss) → SE tax = 0", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: -10_000,
      filingStatus: "single",
    });
    expect(r.seTaxTotal).toBe(0);
    expect(r.netEarningsFromSE).toBe(0);
    expect(r.effectiveSeTaxRate).toBe(0);
  });

  it("Boundary: $400 gross profit → net earnings $369.40 → still below floor, SE tax = 0", () => {
    // Per IRS Schedule SE: the $400 floor is applied to NET earnings (line 4c),
    // not to gross profit. So $400 × 0.9235 = $369.40 < $400 → no SE tax.
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 400,
      filingStatus: "single",
    });
    expect(r.seTaxTotal).toBe(0);
  });

  it("Boundary: gross profit just above $400 / 0.9235 ≈ $433.15 → SE tax > 0", () => {
    // 433.15 × 0.9235 = 400.01 — just above the floor, so SE tax kicks in.
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 433.15,
      filingStatus: "single",
    });
    expect(r.seTaxTotal).toBeGreaterThan(0);
    // 400.01 × 0.153 ≈ 61.20
    expect(r.seTaxTotal).toBeCloseTo(61.2, 0);
  });

  it("Combined wages + SE >> Additional Medicare threshold → 0.9% applies", () => {
    const r = computeSelfEmploymentTax({
      netSelfEmploymentEarnings: 100_000,
      wagesSubjectToSS: 250_000, // already past 200K single threshold
      filingStatus: "single",
    });
    // W-2 wages alone (250K) exceed 200K threshold → all SE earnings are surtax base
    // Net SE = 92,350; surtax = 92,350 × 0.009 = 831.15
    expect(r.additionalMedicareTax).toBeCloseTo(831.15, 1);
  });
});

describe("computeSelfEmploymentTax — validation", () => {
  it("NaN netSelfEmploymentEarnings throws TypeError", () => {
    expect(() =>
      computeSelfEmploymentTax({
        netSelfEmploymentEarnings: Number.NaN,
        filingStatus: "single",
      }),
    ).toThrow(TypeError);
  });

  it("Invalid filing status throws RangeError", () => {
    expect(() =>
      computeSelfEmploymentTax({
        netSelfEmploymentEarnings: 50_000,
        // @ts-expect-error testing runtime validation of an invalid string
        filingStatus: "invalid",
      }),
    ).toThrow(RangeError);
  });

  it("Negative wagesSubjectToSS throws RangeError", () => {
    expect(() =>
      computeSelfEmploymentTax({
        netSelfEmploymentEarnings: 50_000,
        wagesSubjectToSS: -1_000,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
  });
});
