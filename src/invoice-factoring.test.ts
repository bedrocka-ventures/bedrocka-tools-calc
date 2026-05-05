import { describe, it, expect } from "vitest";
import { computeInvoiceFactoring } from "./invoice-factoring";

describe("computeInvoiceFactoring — standard cases", () => {
  it("$10K invoice, 85% advance, 2.5%/30, 30 days → cash $8.5K, fee $250, ~35.8% APR, expensive", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 30,
    });
    expect(r.cashAdvanced).toBe(8_500);
    expect(r.reserveHeld).toBe(1_500);
    expect(r.factoringFee).toBe(250);
    expect(r.netReserveReturned).toBe(1_250);
    expect(r.totalCostOfFactoring).toBe(250);
    // APR = (250/8500) × (365/30) ≈ 0.3578
    expect(r.effectiveApr).toBeCloseTo(0.3578, 3);
    expect(r.costAsPercentOfInvoice).toBeCloseTo(0.025, 4);
    expect(r.tier).toBe("expensive");
  });

  it("same invoice but 60 days → fee $500 (2 periods); per-day APR is identical", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 60,
    });
    expect(r.factoringFee).toBe(500);
    expect(r.netReserveReturned).toBe(1_000);
    // (500/8500) × (365/60) = 0.0588 × 6.083 ≈ 0.3578 — same per-day cost
    expect(r.effectiveApr).toBeCloseTo(0.3578, 3);
    expect(r.tier).toBe("expensive");
  });

  it("premium factoring: $50K / 90% / 1.5% / 45 days → fee $1,125, APR ~20%, moderate", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 50_000,
      advanceRate: 0.90,
      factoringFeeRate: 0.015,
      daysOutstanding: 45,
    });
    expect(r.cashAdvanced).toBe(45_000);
    expect(r.reserveHeld).toBe(5_000);
    expect(r.factoringFee).toBe(1_125);
    // (1125/45000) × (365/45) = 0.025 × 8.111 ≈ 0.2028
    expect(r.effectiveApr).toBeCloseTo(0.2028, 3);
    expect(r.tier).toBe("moderate");
  });

  it("predatory factoring: $5K / 80% / 5% / 30 days → APR ~76%, predatory", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 5_000,
      advanceRate: 0.80,
      factoringFeeRate: 0.05,
      daysOutstanding: 30,
    });
    expect(r.cashAdvanced).toBe(4_000);
    expect(r.factoringFee).toBe(250);
    // (250/4000) × (365/30) = 0.0625 × 12.167 ≈ 0.7604
    expect(r.effectiveApr).toBeCloseTo(0.7604, 3);
    expect(r.tier).toBe("predatory");
  });

  it("non-recourse premium: same invoice with +0.5pp on fee bumps APR proportionally", () => {
    const recourse = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 30,
      recourse: true,
    });
    const nonRecourse = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.030, // +0.5pp premium for risk transfer
      daysOutstanding: 30,
      recourse: false,
    });
    // Non-recourse fee scales with rate: 300 vs 250.
    expect(nonRecourse.factoringFee).toBe(300);
    // APR bumps proportionally — (300/250 = 1.2×) × recourse APR.
    expect(nonRecourse.effectiveApr).toBeCloseTo(recourse.effectiveApr * 1.2, 3);
    expect(nonRecourse.tier).toBe("expensive");
  });
});

describe("computeInvoiceFactoring — batch (numberOfInvoices)", () => {
  it("10 × $10K invoices same terms → $2,500 total fee, $85K total cash advanced", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 30,
      numberOfInvoices: 10,
    });
    expect(r.cashAdvanced).toBe(85_000);
    expect(r.reserveHeld).toBe(15_000);
    expect(r.factoringFee).toBe(2_500);
    expect(r.netReserveReturned).toBe(12_500);
    // APR is per-invoice and unchanged by batch size.
    expect(r.effectiveApr).toBeCloseTo(0.3578, 3);
  });
});

describe("computeInvoiceFactoring — LOC comparison", () => {
  it("12% LOC vs 35.8% effective factoring → LOC is cheaper, saves ~$166", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 30,
      comparisonLineOfCreditRate: 0.12,
    });
    expect(r.comparisonLOC).not.toBeNull();
    // LOC cost = 8500 × 0.12 × (30/365) ≈ $83.84
    expect(r.comparisonLOC?.locCost).toBeCloseTo(83.84, 1);
    // Savings = 250 − 83.84 ≈ $166.16
    expect(r.comparisonLOC?.savingsVsFactoring).toBeCloseTo(166.16, 1);
    expect(r.comparisonLOC?.cheaperOption).toBe("loc");
  });

  it("25% LOC vs ~20% factoring → factoring wins", () => {
    // Tune fee rate to give exactly 20% APR: 0.20 × 30 × 0.85 / 365 = 0.013973
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.013973, // ≈ 1.40% / 30 days
      daysOutstanding: 30,
      comparisonLineOfCreditRate: 0.25,
    });
    // Factoring fee ≈ $139.73, LOC cost = 8500 × 0.25 × 30/365 ≈ $174.66
    expect(r.factoringFee).toBeCloseTo(139.73, 1);
    expect(r.comparisonLOC?.locCost).toBeCloseTo(174.66, 1);
    expect(r.comparisonLOC?.cheaperOption).toBe("factoring");
    // Savings is negative (LOC would cost more than factoring).
    expect(r.comparisonLOC?.savingsVsFactoring).toBeLessThan(0);
  });
});

describe("computeInvoiceFactoring — edge cases", () => {
  it("100% advance rate → reserveHeld = 0; fee still charged; netReserve goes negative", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 1.0,
      factoringFeeRate: 0.025,
      daysOutstanding: 30,
    });
    expect(r.cashAdvanced).toBe(10_000);
    expect(r.reserveHeld).toBe(0);
    expect(r.factoringFee).toBe(250);
    // When fee exceeds reserve, business owes the difference back at settlement.
    expect(r.netReserveReturned).toBe(-250);
  });

  it("0% fee rate → effective APR is 0, tier is competitive", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0,
      daysOutstanding: 30,
    });
    expect(r.factoringFee).toBe(0);
    expect(r.effectiveApr).toBe(0);
    expect(r.tier).toBe("competitive");
  });

  it("very short days outstanding (5) — APR formula stays consistent on a per-day basis", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.025,
      daysOutstanding: 5,
    });
    // Fee = 10000 × 0.025 × (5/30) ≈ $41.67. APR = (41.67/8500) × (365/5) ≈ 0.358.
    // Per-day cost is the same as the 30- or 60-day case — but a real factor
    // often charges a one-period minimum, so a 5-day quick-pay invoice can
    // still bill 2.5%, blowing the APR past 180%. We model the pro-rata case
    // here; the worked example flags the minimum-fee gotcha separately.
    expect(r.factoringFee).toBeCloseTo(41.67, 1);
    expect(r.effectiveApr).toBeCloseTo(0.3578, 3);
    expect(r.tier).toBe("expensive");
  });

  it("15-day fee period (some trucking factors) → fee compounds twice as fast", () => {
    const r30 = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 0.85,
      factoringFeeRate: 0.0125,
      daysOutstanding: 30,
      feePeriodDays: 15,
    });
    // Two 15-day periods at 1.25% each = 2.5% total → same fee as 2.5%/30.
    expect(r30.factoringFee).toBe(250);
    expect(r30.effectiveApr).toBeCloseTo(0.3578, 3);
  });
});

describe("computeInvoiceFactoring — tier boundaries", () => {
  // Pick parameters so APR collapses to `rate` exactly:
  //   APR = rate × 365 / (feePeriodDays × advanceRate)
  // With advanceRate=1 and feePeriodDays=365 → APR = rate (regardless of daysOutstanding).
  function aprFromRate(rate: number) {
    return computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 1,
      factoringFeeRate: rate,
      daysOutstanding: 180,
      feePeriodDays: 365,
    });
  }

  it("APR exactly 15% → competitive", () => {
    expect(aprFromRate(0.15).tier).toBe("competitive");
  });

  it("APR 15.1% → moderate", () => {
    expect(aprFromRate(0.151).tier).toBe("moderate");
  });

  it("APR exactly 30% → moderate", () => {
    expect(aprFromRate(0.30).tier).toBe("moderate");
  });

  it("APR 30.1% → expensive", () => {
    expect(aprFromRate(0.301).tier).toBe("expensive");
  });

  it("APR exactly 50% → expensive", () => {
    expect(aprFromRate(0.50).tier).toBe("expensive");
  });

  it("APR 50.1% → predatory", () => {
    expect(aprFromRate(0.501).tier).toBe("predatory");
  });
});

describe("computeInvoiceFactoring — recommendations", () => {
  it("predatory tier surfaces an SBA / LOC / insurance suggestion", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 5_000,
      advanceRate: 0.80,
      factoringFeeRate: 0.05,
      daysOutstanding: 30,
    });
    expect(r.tier).toBe("predatory");
    expect(r.recommendations.length).toBeGreaterThan(0);
    expect(r.recommendations.some((s) => /predatory/i.test(s))).toBe(true);
  });

  it("competitive tier still returns at least one suggestion", () => {
    const r = computeInvoiceFactoring({
      invoiceAmount: 10_000,
      advanceRate: 1,
      factoringFeeRate: 0.10,
      daysOutstanding: 180,
      feePeriodDays: 365,
      recourse: false,
    });
    expect(r.tier).toBe("competitive");
    expect(r.recommendations.length).toBeGreaterThanOrEqual(1);
  });
});

describe("computeInvoiceFactoring — validation", () => {
  it("negative invoice throws RangeError", () => {
    expect(() =>
      computeInvoiceFactoring({
        invoiceAmount: -100,
        advanceRate: 0.85,
        factoringFeeRate: 0.025,
        daysOutstanding: 30,
      }),
    ).toThrow(RangeError);
  });

  it("advance rate > 1 throws RangeError", () => {
    expect(() =>
      computeInvoiceFactoring({
        invoiceAmount: 10_000,
        advanceRate: 1.5,
        factoringFeeRate: 0.025,
        daysOutstanding: 30,
      }),
    ).toThrow(RangeError);
  });

  it("NaN fee rate throws TypeError", () => {
    expect(() =>
      computeInvoiceFactoring({
        invoiceAmount: 10_000,
        advanceRate: 0.85,
        factoringFeeRate: Number.NaN,
        daysOutstanding: 30,
      }),
    ).toThrow(TypeError);
  });

  it("daysOutstanding > 180 throws RangeError", () => {
    expect(() =>
      computeInvoiceFactoring({
        invoiceAmount: 10_000,
        advanceRate: 0.85,
        factoringFeeRate: 0.025,
        daysOutstanding: 200,
      }),
    ).toThrow(RangeError);
  });

  it("non-integer daysOutstanding throws RangeError", () => {
    expect(() =>
      computeInvoiceFactoring({
        invoiceAmount: 10_000,
        advanceRate: 0.85,
        factoringFeeRate: 0.025,
        daysOutstanding: 30.5,
      }),
    ).toThrow(RangeError);
  });
});
