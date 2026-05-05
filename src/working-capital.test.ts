import { describe, it, expect } from "vitest";
import { computeWorkingCapital } from "./working-capital";

describe("computeWorkingCapital — Layer 1: NWC, ratios, tier", () => {
  it("healthy tier: $1,050K assets, $450K liabilities → NWC $600K, CR 2.33, QR 1.22 → healthy", () => {
    const r = computeWorkingCapital({
      cash: 200_000,
      accountsReceivable: 300_000,
      inventory: 500_000,
      otherCurrentAssets: 50_000,
      accountsPayable: 300_000,
      accruedExpenses: 50_000,
      shortTermDebt: 100_000,
    });
    expect(r.currentAssets).toBe(1_050_000);
    expect(r.currentLiabilities).toBe(450_000);
    expect(r.netWorkingCapital).toBe(600_000);
    expect(r.currentRatio).toBeCloseTo(2.3333, 3);
    expect(r.quickRatio).toBeCloseTo(1.2222, 3);
    expect(r.tier).toBe("healthy");
  });

  it("deficit tier: $300K assets, $400K liabilities → NWC -$100K, CR 0.75 → deficit", () => {
    const r = computeWorkingCapital({
      cash: 50_000,
      accountsReceivable: 100_000,
      inventory: 100_000,
      otherCurrentAssets: 50_000,
      accountsPayable: 200_000,
      accruedExpenses: 100_000,
      shortTermDebt: 100_000,
    });
    expect(r.currentAssets).toBe(300_000);
    expect(r.currentLiabilities).toBe(400_000);
    expect(r.netWorkingCapital).toBe(-100_000);
    expect(r.currentRatio).toBe(0.75);
    expect(r.tier).toBe("deficit");
  });

  it("inventory-heavy: CR 1.5 but QR 0.4 → tier downgrades to adequate", () => {
    const r = computeWorkingCapital({
      cash: 100_000,
      accountsReceivable: 200_000,
      inventory: 1_100_000, // bulk of assets are inventory
      otherCurrentAssets: 100_000,
      accountsPayable: 600_000,
      accruedExpenses: 200_000,
      shortTermDebt: 200_000,
    });
    // CA = 1.5M, CL = 1.0M, CR = 1.5 → would be healthy on CR alone…
    expect(r.currentRatio).toBe(1.5);
    // …but QR = (1.5M - 1.1M) / 1M = 0.4 → fails the AND condition.
    expect(r.quickRatio).toBe(0.4);
    expect(r.tier).toBe("adequate");
  });

  it("cash-dominant balance sheet → cash ratio reflects pure liquidity", () => {
    const r = computeWorkingCapital({
      cash: 800_000,
      accountsReceivable: 100_000,
      inventory: 50_000,
      accountsPayable: 200_000,
      accruedExpenses: 50_000,
      shortTermDebt: 50_000,
    });
    // CL = 300K. Cash ratio = 800K / 300K = 2.6667.
    expect(r.cashRatio).toBeCloseTo(2.6667, 3);
    expect(r.currentRatio).toBeCloseTo(3.1667, 3);
    // Quick ratio = (950K − 50K) / 300K = 3.0.
    expect(r.quickRatio).toBe(3);
  });
});

describe("computeWorkingCapital — Layer 2: days of working capital", () => {
  it("NWC $600K with $4M annual revenue → 54.75 days of WC", () => {
    const r = computeWorkingCapital({
      cash: 200_000,
      accountsReceivable: 300_000,
      inventory: 500_000,
      otherCurrentAssets: 50_000,
      accountsPayable: 300_000,
      accruedExpenses: 50_000,
      shortTermDebt: 100_000,
      annualRevenue: 4_000_000,
    });
    expect(r.daysOfWorkingCapital).toBe(54.75);
  });
});

describe("computeWorkingCapital — Layer 3: cash conversion cycle", () => {
  it("DSO: AR $300K with $4M annual revenue → 27.4 days", () => {
    const r = computeWorkingCapital({
      cash: 0,
      accountsReceivable: 300_000,
      inventory: 0,
      accountsPayable: 0,
      annualRevenue: 4_000_000,
    });
    expect(r.dso).toBeCloseTo(27.4, 1);
  });

  it("DIO: Inventory $500K with $2M annual COGS → 91.25 days", () => {
    const r = computeWorkingCapital({
      cash: 0,
      accountsReceivable: 0,
      inventory: 500_000,
      accountsPayable: 0,
      annualCogs: 2_000_000,
    });
    expect(r.dio).toBe(91.25);
  });

  it("DPO: AP $300K with $2M annual COGS → 54.75 days", () => {
    const r = computeWorkingCapital({
      cash: 0,
      accountsReceivable: 0,
      inventory: 0,
      accountsPayable: 300_000,
      annualCogs: 2_000_000,
    });
    expect(r.dpo).toBe(54.75);
  });

  it("positive CCC: DSO 27 + DIO 91 − DPO 55 ≈ 63 days (cash trapped in operations)", () => {
    const r = computeWorkingCapital({
      cash: 100_000,
      accountsReceivable: 300_000,
      inventory: 500_000,
      accountsPayable: 300_000,
      annualRevenue: 4_000_000,
      annualCogs: 2_000_000,
    });
    // 27.375 + 91.25 - 54.75 = 63.875
    expect(r.cashConversionCycle).toBeCloseTo(63.875, 1);
  });

  it("negative CCC (Amazon model): DSO 5 + DIO 30 − DPO 50 = -15 → recommendation preserves the advantage", () => {
    // Construct a balance sheet that yields ~these days.
    // DSO = 5  → AR / Rev * 365 = 5  → AR = Rev * 5/365 = 1M * 5/365 ≈ 13,699
    // DIO = 30 → Inv / COGS * 365 = 30 → Inv = COGS * 30/365 = 600K * 30/365 ≈ 49,315
    // DPO = 50 → AP / COGS * 365 = 50 → AP = 600K * 50/365 ≈ 82,192
    const r = computeWorkingCapital({
      cash: 200_000,
      accountsReceivable: 13_699,
      inventory: 49_315,
      accountsPayable: 82_192,
      annualRevenue: 1_000_000,
      annualCogs: 600_000,
    });
    expect(r.dso).toBeCloseTo(5, 0);
    expect(r.dio).toBeCloseTo(30, 0);
    expect(r.dpo).toBeCloseTo(50, 0);
    expect(r.cashConversionCycle).toBeLessThan(0);
    expect(r.cashConversionCycle).toBeCloseTo(-15, 0);
    // Preservation recommendation should fire.
    expect(r.recommendations.some((s) => /negative CCC|Amazon/i.test(s))).toBe(
      true,
    );
  });

  it("recommendations: high DSO + high DIO + negative CCC each fire when conditions are met", () => {
    // High DSO case (>60).
    const high = computeWorkingCapital({
      cash: 100_000,
      accountsReceivable: 250_000, // DSO = 250K/1M*365 = 91.25
      inventory: 200_000, // DIO = 200K/500K*365 = 146
      accountsPayable: 50_000,
      annualRevenue: 1_000_000,
      annualCogs: 500_000,
    });
    expect(high.dso).toBeGreaterThan(60);
    expect(high.dio).toBeGreaterThan(90);
    expect(high.recommendations.some((s) => /DSO/.test(s))).toBe(true);
    expect(high.recommendations.some((s) => /DIO/.test(s))).toBe(true);
  });
});

describe("computeWorkingCapital — edge cases", () => {
  it("zero current liabilities → ratios are Infinity (no debt to compare against), tier is healthy", () => {
    const r = computeWorkingCapital({
      cash: 100_000,
      accountsReceivable: 50_000,
      inventory: 50_000,
      accountsPayable: 0,
      accruedExpenses: 0,
      shortTermDebt: 0,
    });
    expect(r.currentLiabilities).toBe(0);
    expect(r.currentRatio).toBe(Infinity);
    expect(r.quickRatio).toBe(Infinity);
    expect(r.cashRatio).toBe(Infinity);
    expect(r.tier).toBe("healthy");
    expect(r.netWorkingCapital).toBe(200_000);
  });

  it("zero current assets → all ratios are 0, tier is deficit", () => {
    const r = computeWorkingCapital({
      cash: 0,
      accountsReceivable: 0,
      inventory: 0,
      accountsPayable: 100_000,
    });
    expect(r.currentAssets).toBe(0);
    expect(r.currentLiabilities).toBe(100_000);
    expect(r.currentRatio).toBe(0);
    expect(r.quickRatio).toBe(0);
    expect(r.cashRatio).toBe(0);
    expect(r.tier).toBe("deficit");
  });

  it("annualRevenue not provided → DSO and daysOfWorkingCapital are null, tier still computes", () => {
    const r = computeWorkingCapital({
      cash: 200_000,
      accountsReceivable: 300_000,
      inventory: 500_000,
      otherCurrentAssets: 50_000,
      accountsPayable: 300_000,
      accruedExpenses: 50_000,
      shortTermDebt: 100_000,
      // no annualRevenue / annualCogs
    });
    expect(r.daysOfWorkingCapital).toBeNull();
    expect(r.dso).toBeNull();
    expect(r.dio).toBeNull();
    expect(r.dpo).toBeNull();
    expect(r.cashConversionCycle).toBeNull();
    expect(r.tier).toBe("healthy");
  });
});

describe("computeWorkingCapital — validation", () => {
  it("negative cash throws RangeError", () => {
    expect(() =>
      computeWorkingCapital({
        cash: -1,
        accountsReceivable: 0,
        inventory: 0,
        accountsPayable: 0,
      }),
    ).toThrow(RangeError);
  });

  it("NaN inventory throws TypeError", () => {
    expect(() =>
      computeWorkingCapital({
        cash: 100_000,
        accountsReceivable: 0,
        inventory: Number.NaN,
        accountsPayable: 0,
      }),
    ).toThrow(TypeError);
  });
});
