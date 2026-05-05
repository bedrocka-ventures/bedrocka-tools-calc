import { describe, it, expect } from "vitest";
import { computeCashRunway } from "./cash-runway";

describe("computeCashRunway — no revenue", () => {
  it("$500K cash, $75K burn, no revenue: ~6.67 months, default-dead", () => {
    const r = computeCashRunway({ currentCash: 500_000, monthlyBurn: 75_000 });
    expect(r.runwayMonthsFlat).toBeCloseTo(6.6667, 2);
    expect(r.classification).toBe("ambiguous");
    expect(r.burnMultiple).toBeNull();
  });
});

describe("computeCashRunway — with revenue and growth", () => {
  it("default-alive when revenue growth surpasses burn before zero cash", () => {
    // $500K cash, $75K burn, $50K revenue growing 10%/mo.
    // Revenue hits 75K at ~month 5, well before cash runs out.
    const r = computeCashRunway({
      currentCash: 500_000,
      monthlyBurn: 75_000,
      monthlyRevenue: 50_000,
      monthlyRevenueGrowthPct: 10,
    });
    expect(r.classification).toBe("default-alive");
    expect(r.runwayMonthsWithGrowth).toBe(Infinity);
  });

  it("default-dead when growth is too slow to catch burn", () => {
    const r = computeCashRunway({
      currentCash: 100_000,
      monthlyBurn: 75_000,
      monthlyRevenue: 10_000,
      monthlyRevenueGrowthPct: 1,
    });
    expect(r.classification).toBe("default-dead");
    expect(r.runwayMonthsWithGrowth).toBeLessThan(Infinity);
  });

  it("growth changes runway vs. flat", () => {
    const r = computeCashRunway({
      currentCash: 500_000,
      monthlyBurn: 75_000,
      monthlyRevenue: 50_000,
      monthlyRevenueGrowthPct: 10,
    });
    expect(r.runwayMonthsWithGrowth).toBeGreaterThan(r.runwayMonthsFlat);
  });
});

describe("computeCashRunway — edge cases", () => {
  it("zero burn returns Infinity runway", () => {
    const r = computeCashRunway({ currentCash: 100_000, monthlyBurn: 0 });
    expect(r.runwayMonthsFlat).toBe(Infinity);
    expect(r.zeroCashDateFlat).toBe("never");
  });

  it("revenue >= burn returns Infinity flat runway", () => {
    const r = computeCashRunway({
      currentCash: 100_000,
      monthlyBurn: 50_000,
      monthlyRevenue: 50_000,
    });
    expect(r.runwayMonthsFlat).toBe(Infinity);
  });
});

describe("computeCashRunway — planned raise", () => {
  it("$2M raise in month 3 shows cash bump in projection", () => {
    const r = computeCashRunway({
      currentCash: 500_000,
      monthlyBurn: 100_000,
      plannedCapitalRaise: 2_000_000,
      plannedRaiseMonth: 3,
    });
    const month2 = r.monthlyProjection.find((m) => m.month === 2);
    const month3 = r.monthlyProjection.find((m) => m.month === 3);
    expect(month2).toBeDefined();
    expect(month3).toBeDefined();
    // Month 3 cash should be approximately month-2 cash + raise - burn.
    const delta = (month3?.cash ?? 0) - (month2?.cash ?? 0);
    // -100K burn + 2M raise = +1.9M delta.
    expect(delta).toBeCloseTo(1_900_000, -2);
  });
});

describe("computeCashRunway — burn multiple", () => {
  it("burn multiple = (burn - revenue) / (revenue * growthRate)", () => {
    const r = computeCashRunway({
      currentCash: 1_000_000,
      monthlyBurn: 200_000,
      monthlyRevenue: 100_000,
      monthlyRevenueGrowthPct: 10,
    });
    // Net burn = 100K; net new ARR (monthly) = 100K × 0.10 = 10K.
    // Burn multiple = 100K / 10K = 10.
    expect(r.burnMultiple).toBeCloseTo(10, 3);
  });

  it("burn multiple is null when growth is 0", () => {
    const r = computeCashRunway({
      currentCash: 1_000_000,
      monthlyBurn: 200_000,
      monthlyRevenue: 100_000,
      monthlyRevenueGrowthPct: 0,
    });
    expect(r.burnMultiple).toBeNull();
  });

  it("burn multiple is null when revenue is 0", () => {
    const r = computeCashRunway({
      currentCash: 1_000_000,
      monthlyBurn: 200_000,
    });
    expect(r.burnMultiple).toBeNull();
  });
});

describe("computeCashRunway — validation", () => {
  it("negative cash throws", () => {
    expect(() =>
      computeCashRunway({ currentCash: -1, monthlyBurn: 100 }),
    ).toThrow(RangeError);
  });

  it("NaN burn throws TypeError", () => {
    expect(() =>
      computeCashRunway({ currentCash: 100_000, monthlyBurn: Number.NaN }),
    ).toThrow(TypeError);
  });

  it("non-integer plannedRaiseMonth throws", () => {
    expect(() =>
      computeCashRunway({
        currentCash: 100_000,
        monthlyBurn: 10_000,
        plannedCapitalRaise: 500_000,
        plannedRaiseMonth: 3.5,
      }),
    ).toThrow(RangeError);
  });
});
