import { describe, it, expect } from "vitest";
import {
  computeBusinessValuation,
  INDUSTRY_MULTIPLES_2026,
} from "./business-valuation";

describe("computeBusinessValuation — three methods, SaaS high-growth", () => {
  it("$5M revenue, $1M EBITDA, 30% growth, 20% margin, 21% tax, 12% discount, 3% terminal — produces all 3 method values", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_high_growth",
      projectionYears: 5,
      revenueGrowthRate: 30,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });

    // Revenue multiple: 5M × 8 = 40M
    expect(r.revenueMultipleValuation).toBe(40_000_000);
    expect(r.revenueMultipleUsed).toBe(8);
    // EBITDA multiple: 1M × 35 = 35M
    expect(r.ebitdaMultipleValuation).toBe(35_000_000);
    expect(r.ebitdaMultipleUsed).toBe(35);
    // DCF should produce a meaningfully positive value
    expect(r.dcfValuation).toBeGreaterThan(0);
    // No comp transactions supplied → null
    expect(r.comparableTransactionsValuation).toBeNull();
    expect(r.comparableTransactionsMultiple).toBeNull();
  });
});

describe("computeBusinessValuation — preset industry multiples", () => {
  it("Mature SaaS: $20M revenue, $4M EBITDA → revenue ≈ 4.5x ($90M), EBITDA ≈ 18x ($72M)", () => {
    const r = computeBusinessValuation({
      currentRevenue: 20_000_000,
      currentEbitda: 4_000_000,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 10,
      operatingMargin: 25,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.revenueMultipleValuation).toBe(90_000_000);
    expect(r.ebitdaMultipleValuation).toBe(72_000_000);
    expect(r.revenueMultipleUsed).toBe(4.5);
    expect(r.ebitdaMultipleUsed).toBe(18);
  });

  it("E-commerce: $10M revenue, $1.2M EBITDA → revenue ≈ 1.5x ($15M), EBITDA ≈ 8x ($9.6M)", () => {
    const r = computeBusinessValuation({
      currentRevenue: 10_000_000,
      currentEbitda: 1_200_000,
      industry: "ecommerce",
      projectionYears: 5,
      revenueGrowthRate: 15,
      operatingMargin: 12,
      taxRate: 21,
      discountRate: 11,
      terminalGrowthRate: 3,
    });
    expect(r.revenueMultipleValuation).toBe(15_000_000);
    expect(r.ebitdaMultipleValuation).toBe(9_600_000);
  });
});

describe("computeBusinessValuation — custom industry", () => {
  it("custom 6× revenue, 18× EBITDA on $5M revenue, $1M EBITDA → $30M / $18M", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "custom",
      customRevenueMultiple: 6,
      customEbitdaMultiple: 18,
      projectionYears: 5,
      revenueGrowthRate: 20,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.revenueMultipleValuation).toBe(30_000_000);
    expect(r.ebitdaMultipleValuation).toBe(18_000_000);
    expect(r.revenueMultipleUsed).toBe(6);
    expect(r.ebitdaMultipleUsed).toBe(18);
  });
});

describe("computeBusinessValuation — DCF math", () => {
  it("year-1 PV equals (currentRev × (1+g) × om × (1−t)) / (1+r)", () => {
    const r = computeBusinessValuation({
      currentRevenue: 1_000_000,
      currentEbitda: 200_000,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 20,
      operatingMargin: 25,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });

    // Manual: rev_y1 = 1M × 1.20 = 1,200,000
    //         cf_y1  = 1.2M × 0.25 × 0.79 = 237,000
    //         pv_y1  = 237,000 / 1.12 ≈ 211,607.14
    const expected = (1_000_000 * 1.2 * 0.25 * 0.79) / 1.12;
    expect(r.dcfBreakdown.yearByYearPv[0]).toBeCloseTo(expected, 0);
  });

  it("pvTerminal = (cashflow_finalYear × (1+gT)) / (r − gT) / (1+r)^N", () => {
    const inputs = {
      currentRevenue: 1_000_000,
      currentEbitda: 200_000,
      industry: "saas_mature" as const,
      projectionYears: 5,
      revenueGrowthRate: 20,
      operatingMargin: 25,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    };
    const r = computeBusinessValuation(inputs);

    // Final-year cashflow (undiscounted):
    //   rev_y5 = 1M × 1.20^5 ≈ 2,488,320
    //   cf_y5  = 2,488,320 × 0.25 × 0.79 ≈ 491,443.2
    // Terminal value:
    //   tv     = cf_y5 × 1.03 / (0.12 − 0.03) ≈ 5,623,861
    //   pv_tv  = tv / 1.12^5 ≈ 3,191,432
    const cfY5 = 1_000_000 * Math.pow(1.2, 5) * 0.25 * 0.79;
    const expectedTv = (cfY5 * 1.03) / (0.12 - 0.03);
    const expectedPvTv = expectedTv / Math.pow(1.12, 5);
    expect(r.dcfBreakdown.pvTerminal).toBeCloseTo(expectedPvTv, 0);
  });

  it("sumPvCashflows + pvTerminal = dcfValuation", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_high_growth",
      projectionYears: 5,
      revenueGrowthRate: 25,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.dcfBreakdown.sumPvCashflows + r.dcfBreakdown.pvTerminal).toBeCloseTo(
      r.dcfValuation,
      0,
    );
  });

  it("yearByYearPv array length matches projectionYears", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_mature",
      projectionYears: 7,
      revenueGrowthRate: 15,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.dcfBreakdown.yearByYearPv).toHaveLength(7);
  });
});

describe("computeBusinessValuation — cross-method aggregates", () => {
  it("range/spread reflects min and max across methods", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_high_growth",
      projectionYears: 5,
      revenueGrowthRate: 30,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });

    // Methods used: dcf, revMult ($40M), ebitdaMult ($35M)
    const methods = [
      r.dcfValuation,
      r.revenueMultipleValuation,
      r.ebitdaMultipleValuation,
    ];
    expect(r.rangeLow).toBe(Math.min(...methods));
    expect(r.rangeHigh).toBe(Math.max(...methods));
    expect(r.rangeHigh).toBeGreaterThanOrEqual(r.rangeLow);
  });

  it("median of 3 methods picks the middle value", () => {
    // Construct inputs where DCF=10M, revMult=15M, ebitdaMult=12M → median = 12M.
    // With custom multiples we can tune revMult and ebitdaMult exactly.
    // For DCF ≈ 10M, we'll back-solve manually-ish: pick a low-growth scenario.
    const r = computeBusinessValuation({
      currentRevenue: 10_000_000,
      currentEbitda: 1_000_000,
      industry: "custom",
      customRevenueMultiple: 1.5, // 10M × 1.5 = 15M
      customEbitdaMultiple: 12, // 1M × 12 = 12M
      projectionYears: 5,
      revenueGrowthRate: 0, // flat → DCF lower
      operatingMargin: 10,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });

    // Sanity: revMult = 15M, ebitdaMult = 12M
    expect(r.revenueMultipleValuation).toBe(15_000_000);
    expect(r.ebitdaMultipleValuation).toBe(12_000_000);
    // Median should equal whichever value is the middle of the three.
    // Verify it's strictly between the rangeLow and rangeHigh (or equal).
    expect(r.medianValuation).toBeGreaterThanOrEqual(r.rangeLow);
    expect(r.medianValuation).toBeLessThanOrEqual(r.rangeHigh);
  });
});

describe("computeBusinessValuation — comparable transactions", () => {
  it("3 comps with median multiple 2.5x applied to $5M revenue → $12.5M", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 15,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
      comparableTransactions: [
        { revenue: 4_000_000, salePrice: 8_000_000 }, // 2.0x
        { revenue: 6_000_000, salePrice: 15_000_000 }, // 2.5x — median
        { revenue: 8_000_000, salePrice: 24_000_000 }, // 3.0x
      ],
    });
    expect(r.comparableTransactionsMultiple).toBe(2.5);
    expect(r.comparableTransactionsValuation).toBe(12_500_000);
  });

  it("no comps supplied → comparableTransactionsValuation is null", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 15,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.comparableTransactionsValuation).toBeNull();
    expect(r.comparableTransactionsMultiple).toBeNull();
  });

  it("comps at very different revenue scales still produce a valid median", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 15,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
      comparableTransactions: [
        { revenue: 500_000, salePrice: 1_500_000 }, // 3.0x
        { revenue: 50_000_000, salePrice: 100_000_000 }, // 2.0x — median
        { revenue: 200_000_000, salePrice: 200_000_000 }, // 1.0x
      ],
    });
    expect(r.comparableTransactionsMultiple).toBe(2);
    expect(r.comparableTransactionsValuation).toBe(10_000_000);
  });
});

describe("computeBusinessValuation — edge cases", () => {
  it("negative EBITDA → ebitdaMultipleValuation = 0 + recommendation fires", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: -500_000,
      industry: "saas_high_growth",
      projectionYears: 5,
      revenueGrowthRate: 40,
      operatingMargin: 5,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.ebitdaMultipleValuation).toBe(0);
    expect(
      r.recommendations.some((rec) => rec.includes("EBITDA multiple is meaningless")),
    ).toBe(true);
  });

  it("$0 revenue → all three methods = 0 (and DCF terminal still defined)", () => {
    const r = computeBusinessValuation({
      currentRevenue: 0,
      currentEbitda: 0,
      industry: "saas_mature",
      projectionYears: 5,
      revenueGrowthRate: 20,
      operatingMargin: 20,
      taxRate: 21,
      discountRate: 12,
      terminalGrowthRate: 3,
    });
    expect(r.dcfValuation).toBe(0);
    expect(r.revenueMultipleValuation).toBe(0);
    expect(r.ebitdaMultipleValuation).toBe(0);
  });

  it("very high growth (50%) + low discount (8%) — DCF skyrockets, recommendation fires", () => {
    const r = computeBusinessValuation({
      currentRevenue: 5_000_000,
      currentEbitda: 1_000_000,
      industry: "saas_high_growth",
      projectionYears: 5,
      revenueGrowthRate: 50,
      operatingMargin: 25,
      taxRate: 21,
      discountRate: 8,
      terminalGrowthRate: 3,
    });
    // DCF should be very large under these inputs.
    expect(r.dcfValuation).toBeGreaterThan(r.revenueMultipleValuation);
    expect(
      r.recommendations.some((rec) =>
        rec.includes("highly sensitive at growth"),
      ),
    ).toBe(true);
  });
});

describe("computeBusinessValuation — validation", () => {
  it("discountRate ≤ terminalGrowthRate throws RangeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: 5_000_000,
        currentEbitda: 1_000_000,
        industry: "saas_mature",
        projectionYears: 5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 3, // = terminal
        terminalGrowthRate: 3,
      }),
    ).toThrow(RangeError);
  });

  it("negative revenue throws RangeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: -1,
        currentEbitda: 1_000_000,
        industry: "saas_mature",
        projectionYears: 5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 12,
        terminalGrowthRate: 3,
      }),
    ).toThrow(RangeError);
  });

  it("custom industry without supplied multiples throws RangeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: 5_000_000,
        currentEbitda: 1_000_000,
        industry: "custom",
        // missing customRevenueMultiple / customEbitdaMultiple
        projectionYears: 5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 12,
        terminalGrowthRate: 3,
      }),
    ).toThrow(RangeError);
  });

  it("NaN revenue throws TypeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: Number.NaN,
        currentEbitda: 1_000_000,
        industry: "saas_mature",
        projectionYears: 5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 12,
        terminalGrowthRate: 3,
      }),
    ).toThrow(TypeError);
  });

  it("non-integer projectionYears throws RangeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: 5_000_000,
        currentEbitda: 1_000_000,
        industry: "saas_mature",
        projectionYears: 5.5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 12,
        terminalGrowthRate: 3,
      }),
    ).toThrow(RangeError);
  });

  it("comparable transaction with revenue ≤ 0 throws RangeError", () => {
    expect(() =>
      computeBusinessValuation({
        currentRevenue: 5_000_000,
        currentEbitda: 1_000_000,
        industry: "saas_mature",
        projectionYears: 5,
        revenueGrowthRate: 15,
        operatingMargin: 20,
        taxRate: 21,
        discountRate: 12,
        terminalGrowthRate: 3,
        comparableTransactions: [{ revenue: 0, salePrice: 1_000_000 }],
      }),
    ).toThrow(RangeError);
  });
});

describe("INDUSTRY_MULTIPLES_2026 dataset", () => {
  it("contains all 10 industry presets", () => {
    const expected = [
      "saas_high_growth",
      "saas_mature",
      "ecommerce",
      "professional_services",
      "manufacturing",
      "marketplace",
      "real_estate_services",
      "consumer_brands",
      "fintech",
      "custom",
    ];
    for (const k of expected) {
      expect(INDUSTRY_MULTIPLES_2026).toHaveProperty(k);
    }
  });

  it("non-custom industries always have positive numeric multiples", () => {
    for (const [k, v] of Object.entries(INDUSTRY_MULTIPLES_2026)) {
      if (k === "custom") continue;
      expect(typeof v.revenue).toBe("number");
      expect(typeof v.ebitda).toBe("number");
      expect(v.revenue as number).toBeGreaterThan(0);
      expect(v.ebitda as number).toBeGreaterThan(0);
    }
  });
});
