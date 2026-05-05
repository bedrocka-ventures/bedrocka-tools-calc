import { describe, it, expect } from "vitest";
import { computeCustomerEconomics } from "./customer-economics";

describe("computeCustomerEconomics — textbook SaaS case", () => {
  it("CAC $300, ARPC $100, GM 80%, churn 3%/mo → LTV=$2,667, ratio≈8.89, healthy/world-class", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    // LTV = 100 × 0.8 / 0.03 = 2,666.67
    expect(r.ltvMonthly).toBeCloseTo(2666.67, 1);
    // Customer lifetime = 1 / 0.03 = 33.33 months
    expect(r.customerLifetimeMonths).toBeCloseTo(33.33, 1);
    // LTV:CAC = 2666.67 / 300 = 8.89
    expect(r.ltvToCacRatio).toBeCloseTo(8.89, 2);
    expect(r.ltvToCacTier).toBe("world-class");
    // Payback = 300 / (100 × 0.8) = 3.75 months
    expect(r.cacPaybackMonths).toBeCloseTo(3.75, 2);
    expect(r.paybackTier).toBe("world-class");
  });

  it("CAC derived from S&M spend ÷ new customers", () => {
    const r = computeCustomerEconomics({
      salesAndMarketingSpend: 100_000,
      newCustomersAcquired: 250,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    // Derived CAC = 100,000 / 250 = 400
    expect(r.cac).toBe(400);
  });

  it("explicit cacPerCustomer overrides the spend-÷-customers derivation", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 250,
      salesAndMarketingSpend: 100_000,
      newCustomersAcquired: 100, // would derive 1000, but cacPerCustomer wins
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.cac).toBe(250);
  });
});

describe("computeCustomerEconomics — LTV:CAC tier boundaries", () => {
  it("ratio 5.0 → world-class", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 533.33, // chosen to land near 5.0
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBeCloseTo(5.0, 1);
    expect(r.ltvToCacTier).toBe("world-class");
  });

  it("ratio 3.5 → healthy (just above the 3.0 boundary)", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 762, // 2666.67 / 762 ≈ 3.5
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBeGreaterThan(3.0);
    expect(r.ltvToCacRatio).toBeLessThan(5.0);
    expect(r.ltvToCacTier).toBe("healthy");
  });

  it("ratio 2.5 → marginal", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 1066.67,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBeCloseTo(2.5, 1);
    expect(r.ltvToCacTier).toBe("marginal");
  });

  it("ratio 1.5 → concerning + recommendation fires", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 1777.78,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBeCloseTo(1.5, 1);
    expect(r.ltvToCacTier).toBe("concerning");
    expect(r.recommendations.some((r) => r.includes("freeze paid acquisition"))).toBe(true);
  });

  it("ratio 0.5 → broken + recommendation fires", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 5333.33,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBeCloseTo(0.5, 1);
    expect(r.ltvToCacTier).toBe("broken");
    expect(r.recommendations.some((r) => r.includes("loses money"))).toBe(true);
  });
});

describe("computeCustomerEconomics — payback tier boundaries", () => {
  it("payback 6 months → world-class", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 480, // 480 / (100 × 0.8) = 6
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.cacPaybackMonths).toBeCloseTo(6, 2);
    expect(r.paybackTier).toBe("world-class");
  });

  it("payback 12 months → healthy", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 960,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.cacPaybackMonths).toBeCloseTo(12, 2);
    expect(r.paybackTier).toBe("healthy");
  });

  it("payback 18 months → marginal", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 1440,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.cacPaybackMonths).toBeCloseTo(18, 2);
    expect(r.paybackTier).toBe("marginal");
  });

  it("payback 30 months → broken", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 2400,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.cacPaybackMonths).toBeCloseTo(30, 2);
    expect(r.paybackTier).toBe("broken");
  });
});

describe("computeCustomerEconomics — NRR-adjusted LTV", () => {
  it("NRR 110% extends LTV beyond churn-only baseline", () => {
    const baseline = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    const withNrr = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netRevenueRetention: 1.1,
    });
    expect(withNrr.ltvAdjustedForNrr).toBeGreaterThan(baseline.ltvMonthly);
    expect(withNrr.ltvToCacRatioAdjustedForNrr).toBeGreaterThan(baseline.ltvToCacRatio);
  });

  it("NRR 100% leaves LTV unchanged from baseline (within rounding)", () => {
    const baseline = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    const flat = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netRevenueRetention: 1.0,
    });
    expect(flat.ltvAdjustedForNrr).toBeCloseTo(baseline.ltvMonthly, 0);
  });

  it("NRR 95% (below 100%) shrinks LTV + fires recommendation", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netRevenueRetention: 0.95,
    });
    expect(r.ltvAdjustedForNrr).toBeLessThan(r.ltvMonthly);
    expect(r.recommendations.some((rec) => rec.includes("net-shrinking"))).toBe(true);
  });

  it("NRR high enough to overcome churn → infinite LTV", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netRevenueRetention: 2.0, // very high; monthly net expansion >> churn
    });
    expect(r.ltvAdjustedForNrr).toBe(Infinity);
    expect(r.ltvToCacRatioAdjustedForNrr).toBe(Infinity);
  });

  it("NRR not provided → adjusted fields are null", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvAdjustedForNrr).toBeNull();
    expect(r.ltvToCacRatioAdjustedForNrr).toBeNull();
  });
});

describe("computeCustomerEconomics — magic number", () => {
  it("magic number 1.0 → growth-mode", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netNewArrAnnualized: 1_000_000,
      sAndMSpendForMagicNumber: 1_000_000,
    });
    expect(r.magicNumber).toBe(1);
    expect(r.magicNumberTier).toBe("growth-mode");
  });

  it("magic number 0.6 → healthy", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netNewArrAnnualized: 600_000,
      sAndMSpendForMagicNumber: 1_000_000,
    });
    expect(r.magicNumber).toBe(0.6);
    expect(r.magicNumberTier).toBe("healthy");
  });

  it("magic number 0.2 → concerning", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netNewArrAnnualized: 200_000,
      sAndMSpendForMagicNumber: 1_000_000,
    });
    expect(r.magicNumber).toBe(0.2);
    expect(r.magicNumberTier).toBe("concerning");
  });

  it("magic number not computed when only one input provided", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
      netNewArrAnnualized: 1_000_000,
      // sAndMSpendForMagicNumber missing
    });
    expect(r.magicNumber).toBeNull();
    expect(r.magicNumberTier).toBeNull();
  });
});

describe("computeCustomerEconomics — edge cases", () => {
  it("zero churn → infinite lifetime + infinite LTV", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0,
    });
    expect(r.customerLifetimeMonths).toBe(Infinity);
    expect(r.ltvMonthly).toBe(Infinity);
    expect(r.ltvToCacRatio).toBe(Infinity);
    expect(r.ltvToCacTier).toBe("world-class");
  });

  it("zero gross margin → infinite payback period (broken tier)", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 300,
      arpcMonthly: 100,
      grossMargin: 0,
      monthlyChurnRate: 0.03,
    });
    expect(r.cacPaybackMonths).toBe(Infinity);
    expect(r.paybackTier).toBe("broken");
  });

  it("zero CAC → infinite LTV:CAC + world-class tier", () => {
    const r = computeCustomerEconomics({
      cacPerCustomer: 0,
      arpcMonthly: 100,
      grossMargin: 0.8,
      monthlyChurnRate: 0.03,
    });
    expect(r.ltvToCacRatio).toBe(Infinity);
    expect(r.ltvToCacTier).toBe("world-class");
  });
});

describe("computeCustomerEconomics — validation", () => {
  it("missing CAC inputs throws RangeError", () => {
    expect(() =>
      computeCustomerEconomics({
        arpcMonthly: 100,
        grossMargin: 0.8,
        monthlyChurnRate: 0.03,
      }),
    ).toThrow(RangeError);
  });

  it("zero arpcMonthly throws RangeError", () => {
    expect(() =>
      computeCustomerEconomics({
        cacPerCustomer: 300,
        arpcMonthly: 0,
        grossMargin: 0.8,
        monthlyChurnRate: 0.03,
      }),
    ).toThrow(RangeError);
  });

  it("grossMargin > 1 throws RangeError", () => {
    expect(() =>
      computeCustomerEconomics({
        cacPerCustomer: 300,
        arpcMonthly: 100,
        grossMargin: 1.5,
        monthlyChurnRate: 0.03,
      }),
    ).toThrow(RangeError);
  });

  it("monthlyChurnRate > 1 throws RangeError", () => {
    expect(() =>
      computeCustomerEconomics({
        cacPerCustomer: 300,
        arpcMonthly: 100,
        grossMargin: 0.8,
        monthlyChurnRate: 1.5,
      }),
    ).toThrow(RangeError);
  });

  it("NaN arpcMonthly throws TypeError", () => {
    expect(() =>
      computeCustomerEconomics({
        cacPerCustomer: 300,
        arpcMonthly: Number.NaN,
        grossMargin: 0.8,
        monthlyChurnRate: 0.03,
      }),
    ).toThrow(TypeError);
  });

  it("zero newCustomersAcquired throws RangeError (would divide by zero)", () => {
    expect(() =>
      computeCustomerEconomics({
        salesAndMarketingSpend: 100_000,
        newCustomersAcquired: 0,
        arpcMonthly: 100,
        grossMargin: 0.8,
        monthlyChurnRate: 0.03,
      }),
    ).toThrow(RangeError);
  });
});
