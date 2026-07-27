import { describe, expect, it } from "vitest";

import {
  DEFAULT_DISCOUNT_PCT,
  DEFAULT_PROPERTY_TAX_EXEMPTION_YEARS,
  DEFAULT_SREC_YEARS,
  annuityPV,
  computeIncentiveStack,
} from "./solar-incentive-stack";

/**
 * Hand-verified reference scenario — the Massachusetts-ish default stack:
 *   grossCost                  = 24,000
 *   annualProductionKwh        = 8,000
 *   federalCredit              = 0           (§25D expired Dec 2025)
 *   stateIncomeTaxCredit       = 1,000
 *   srecPricePerMwh            = 45
 *   srecYears                  = 10  @ 5%
 *   propertyTaxAnnualSavings   = 300
 *   propertyTaxExemptionYears  = 20  @ 5%
 *   salesTaxExemption          = 1,200
 *   utilityRebate              = 0
 *
 * SREC layer:
 *   srecAnnualCount   = 8,000 / 1,000      = 8 SRECs/yr
 *   annualSrecIncome  = 8 × 45             = $360/yr
 *   annuityPV(10, 5%) = (1 − 1.05^−10)/0.05 = 7.7217349292
 *   srecPresentValue  = 360 × 7.7217349292 = 2,779.8245745  → 2,779.82
 *
 * Property-tax layer:
 *   annuityPV(20, 5%) = (1 − 1.05^−20)/0.05 = 12.4622103855
 *   propertyTaxPV     = 300 × 12.4622103855 = 3,738.6631157  → 3,738.66
 *
 * Stack:
 *   total  = 0 + 1,000 + 2,779.8245745 + 3,738.6631157 + 1,200 + 0 = 8,718.4876902  → 8,718.49
 *   net    = max(0, 24,000 − 8,718.4876902) = 15,281.5123098            → 15,281.51
 *   effRate = 8,718.4876902 / 24,000 × 100   = 36.3270320%              → 36.33
 */

describe("annuityPV helper", () => {
  it("returns n when the discount rate is 0 (straight, undiscounted sum)", () => {
    expect(annuityPV(10, 0)).toBe(10);
    expect(annuityPV(20, 0)).toBe(20);
    expect(annuityPV(1, 0)).toBe(1);
  });

  it("returns 0 for a zero-year horizon regardless of rate", () => {
    expect(annuityPV(0, 5)).toBe(0);
    expect(annuityPV(0, 0)).toBe(0);
  });

  it("matches the closed-form (1 − (1+r)^−n)/r for a known rate", () => {
    // annuityPV(10, 5%) = (1 − 1.05^−10)/0.05 ≈ 7.7217349292
    expect(annuityPV(10, 5)).toBeCloseTo(7.7217349292, 7);
    // annuityPV(20, 5%) = (1 − 1.05^−20)/0.05 ≈ 12.4622103855
    expect(annuityPV(20, 5)).toBeCloseTo(12.4622103855, 7);
  });
});

describe("computeIncentiveStack — reference MA-ish stack", () => {
  const r = computeIncentiveStack({
    grossCost: 24_000,
    annualProductionKwh: 8_000,
    federalCredit: 0,
    stateIncomeTaxCredit: 1_000,
    srecPricePerMwh: 45,
    srecYears: 10,
    srecDiscountPct: 5,
    propertyTaxAnnualSavings: 300,
    propertyTaxExemptionYears: 20,
    propertyTaxDiscountPct: 5,
    salesTaxExemption: 1_200,
    utilityRebate: 0,
  });

  it("computes the SREC annual count as kWh / 1000 (= MWh = SRECs/yr)", () => {
    expect(r.srecAnnualCount).toBe(8);
  });

  it("computes the SREC present value as annual income × annuityPV(10, 5%)", () => {
    expect(r.srecPresentValue).toBe(2_779.82);
  });

  it("computes the property-tax present value over the exemption window", () => {
    expect(r.propertyTaxPresentValue).toBe(3_738.66);
  });

  it("orders the six layers Federal → State → SREC PV → Property-tax PV → Sales-tax → Utility", () => {
    expect(r.layers).toHaveLength(6);
    expect(r.layers.map((l) => l.label)).toEqual([
      "Federal credit (§25D expired Dec 2025; §48E commercial only)",
      "State income tax credit",
      "SREC income (present value)",
      "Property-tax exemption (present value)",
      "Sales-tax exemption",
      "Utility rebate",
    ]);
    expect(r.layers.map((l) => l.value)).toEqual([0, 1_000, 2_779.82, 3_738.66, 1_200, 0]);
  });

  it("sums every layer into totalIncentiveValue", () => {
    expect(r.totalIncentiveValue).toBe(8_718.49);
  });

  it("nets the gross cost against the total incentive value", () => {
    expect(r.netCost).toBe(15_281.51);
    expect(r.grossCost).toBe(24_000);
  });

  it("expresses the effective incentive rate on the capped net", () => {
    expect(r.effectiveIncentiveRatePct).toBe(36.33);
  });
});

describe("computeIncentiveStack — federal layer & defaults", () => {
  it("defaults federalCredit to 0 (§25D expired Dec 2025)", () => {
    const r = computeIncentiveStack({ grossCost: 20_000, annualProductionKwh: 0 });
    expect(r.layers[0]!.value).toBe(0);
    // With no other incentives entered, the stack is empty and net == gross.
    expect(r.totalIncentiveValue).toBe(0);
    expect(r.netCost).toBe(20_000);
    expect(r.effectiveIncentiveRatePct).toBe(0);
  });

  it("applies a commercial §48E federal credit when explicitly entered", () => {
    const r = computeIncentiveStack({
      grossCost: 100_000,
      annualProductionKwh: 0,
      federalCredit: 30_000, // a 30% commercial §48E credit
    });
    expect(r.layers[0]!.value).toBe(30_000);
    expect(r.totalIncentiveValue).toBe(30_000);
    expect(r.netCost).toBe(70_000);
    expect(r.effectiveIncentiveRatePct).toBe(30);
  });

  it("exposes documented defaults (10yr SREC, 20yr property tax, 5% discount)", () => {
    expect(DEFAULT_SREC_YEARS).toBe(10);
    expect(DEFAULT_PROPERTY_TAX_EXEMPTION_YEARS).toBe(20);
    expect(DEFAULT_DISCOUNT_PCT).toBe(5);

    // Omitting srecYears / discount should match passing the defaults explicitly.
    const withDefaults = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 8_000,
      srecPricePerMwh: 45,
    });
    const explicit = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 8_000,
      srecPricePerMwh: 45,
      srecYears: DEFAULT_SREC_YEARS,
      srecDiscountPct: DEFAULT_DISCOUNT_PCT,
      propertyTaxExemptionYears: DEFAULT_PROPERTY_TAX_EXEMPTION_YEARS,
      propertyTaxDiscountPct: DEFAULT_DISCOUNT_PCT,
    });
    expect(withDefaults).toEqual(explicit);
  });
});

describe("computeIncentiveStack — SREC behavior", () => {
  it("produces a zero SREC present value when production is zero", () => {
    const r = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 0,
      srecPricePerMwh: 45,
    });
    expect(r.srecAnnualCount).toBe(0);
    expect(r.srecPresentValue).toBe(0);
  });

  it("produces a zero SREC present value when the SREC price is zero", () => {
    const r = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 8_000,
      srecPricePerMwh: 0,
    });
    expect(r.srecAnnualCount).toBe(8);
    expect(r.srecPresentValue).toBe(0);
  });

  it("uses the undiscounted straight sum when srecDiscountPct is 0", () => {
    // 8 SRECs × $45 = $360/yr × 10yr (no discount) = $3,600
    const r = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 8_000,
      srecPricePerMwh: 45,
      srecYears: 10,
      srecDiscountPct: 0,
    });
    expect(r.srecPresentValue).toBe(3_600);
  });
});

describe("computeIncentiveStack — property-tax behavior", () => {
  it("uses the undiscounted straight sum when the discount rate is 0", () => {
    // $300/yr × 20yr (no discount) = $6,000
    const r = computeIncentiveStack({
      grossCost: 24_000,
      annualProductionKwh: 0,
      propertyTaxAnnualSavings: 300,
      propertyTaxExemptionYears: 20,
      propertyTaxDiscountPct: 0,
    });
    expect(r.propertyTaxPresentValue).toBe(6_000);
  });
});

describe("computeIncentiveStack — net cost floor & effective rate", () => {
  it("floors net cost at 0 for an over-incentivized system and caps the rate at 100%", () => {
    // Lump-sum incentives ($5k + $5k + $5k) exceed the $10k gross cost.
    const r = computeIncentiveStack({
      grossCost: 10_000,
      annualProductionKwh: 0,
      stateIncomeTaxCredit: 5_000,
      salesTaxExemption: 5_000,
      utilityRebate: 5_000,
    });
    expect(r.totalIncentiveValue).toBe(15_000);
    expect(r.netCost).toBe(0); // floored, not negative
    expect(r.effectiveIncentiveRatePct).toBe(100); // capped on the floored net
  });

  it("reaches exactly 0 net / 100% rate when incentives equal the gross cost", () => {
    const r = computeIncentiveStack({
      grossCost: 8_000,
      annualProductionKwh: 0,
      stateIncomeTaxCredit: 8_000,
    });
    expect(r.netCost).toBe(0);
    expect(r.effectiveIncentiveRatePct).toBe(100);
  });
});

describe("computeIncentiveStack — validation", () => {
  it("throws RangeError on a non-positive gross cost", () => {
    expect(() => computeIncentiveStack({ grossCost: 0, annualProductionKwh: 8_000 })).toThrow(
      RangeError,
    );
    expect(() => computeIncentiveStack({ grossCost: -5_000, annualProductionKwh: 8_000 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a negative production or negative dollar layer", () => {
    expect(() => computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: -1 })).toThrow(
      RangeError,
    );
    expect(() =>
      computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: 0, stateIncomeTaxCredit: -100 }),
    ).toThrow(RangeError);
    expect(() =>
      computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: 0, srecPricePerMwh: -45 }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on out-of-range or non-integer year horizons", () => {
    expect(() =>
      computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: 8_000, srecYears: 21 }),
    ).toThrow(RangeError);
    expect(() =>
      computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: 8_000, srecYears: 10.5 }),
    ).toThrow(RangeError);
    expect(() =>
      computeIncentiveStack({
        grossCost: 24_000,
        annualProductionKwh: 8_000,
        propertyTaxExemptionYears: 31,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a discount rate outside 0–20", () => {
    expect(() =>
      computeIncentiveStack({ grossCost: 24_000, annualProductionKwh: 8_000, srecDiscountPct: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeIncentiveStack({
        grossCost: 24_000,
        annualProductionKwh: 8_000,
        propertyTaxDiscountPct: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeIncentiveStack({ grossCost: Number.NaN, annualProductionKwh: 8_000 }),
    ).toThrow(TypeError);
    expect(() =>
      computeIncentiveStack({
        grossCost: 24_000,
        annualProductionKwh: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(TypeError);
  });
});
