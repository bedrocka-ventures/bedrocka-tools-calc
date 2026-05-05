import { describe, it, expect } from "vitest";
import {
  computeGrossMargin,
  marginToMarkup,
  markupToMargin,
} from "./gross-margin";

describe("computeGrossMargin — direct mode (revenue & COGS)", () => {
  it("$1M revenue / $400K COGS → $600K gross profit, 60% margin, 150% markup", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 1_000_000,
      cogs: 400_000,
    });
    expect(r.mode).toBe("direct");
    expect(r.revenue).toBe(1_000_000);
    expect(r.cogs).toBe(400_000);
    expect(r.grossProfit).toBe(600_000);
    expect(r.grossMarginPct).toBe(0.6);
    expect(r.markupPct).toBe(1.5);
    expect(r.breakEvenPriceForCost).toBe(400_000);
    expect(r.pricingTier).toBe("premium");
    expect(r.industryContext).toBeNull();
    expect(r.requiredPrice).toBeNull();
    expect(r.zeroCogs).toBe(false);
  });
});

describe("computeGrossMargin — per-unit mode", () => {
  it("$100 price / $40 cost → 60% margin, 150% markup, $60 gross profit per unit", () => {
    const r = computeGrossMargin({
      mode: "per-unit",
      pricePerUnit: 100,
      costPerUnit: 40,
    });
    expect(r.mode).toBe("per-unit");
    expect(r.revenue).toBe(100);
    expect(r.cogs).toBe(40);
    expect(r.grossProfit).toBe(60);
    expect(r.grossMarginPct).toBe(0.6);
    expect(r.markupPct).toBe(1.5);
    expect(r.pricingTier).toBe("premium");
  });

  it("$100 price / $40 cost / 5,000 units → $300K gross profit, $500K revenue, $200K COGS", () => {
    const r = computeGrossMargin({
      mode: "per-unit",
      pricePerUnit: 100,
      costPerUnit: 40,
      unitsSold: 5_000,
    });
    expect(r.revenue).toBe(500_000);
    expect(r.cogs).toBe(200_000);
    expect(r.grossProfit).toBe(300_000);
    expect(r.grossMarginPct).toBe(0.6);
    expect(r.markupPct).toBe(1.5);
  });
});

describe("computeGrossMargin — target-margin reverse mode", () => {
  it("$40 cost, target 60% → required price $100", () => {
    const r = computeGrossMargin({
      mode: "target-margin",
      costPerUnit: 40,
      targetMarginPercent: 60,
    });
    expect(r.mode).toBe("target-margin");
    expect(r.requiredPrice).toBe(100);
    expect(r.revenue).toBe(100);
    expect(r.cogs).toBe(40);
    expect(r.grossProfit).toBe(60);
    expect(r.grossMarginPct).toBe(0.6);
    expect(r.markupPct).toBe(1.5);
  });

  it("$40 cost, target 25% → required price $53.33", () => {
    const r = computeGrossMargin({
      mode: "target-margin",
      costPerUnit: 40,
      targetMarginPercent: 25,
    });
    expect(r.requiredPrice).toBeCloseTo(53.33, 2);
    expect(r.grossMarginPct).toBe(0.25);
    // Markup at 25% margin should be ~33.33%.
    expect(r.markupPct).toBeCloseTo(0.3333, 3);
  });

  it("target 50% → markup = 100% (the canonical relationship)", () => {
    const r = computeGrossMargin({
      mode: "target-margin",
      costPerUnit: 50,
      targetMarginPercent: 50,
    });
    expect(r.requiredPrice).toBe(100);
    expect(r.grossMarginPct).toBe(0.5);
    expect(r.markupPct).toBe(1); // = 100%
  });
});

describe("computeGrossMargin — margin <-> markup conversion helpers", () => {
  it("25% margin → 33.33% markup", () => {
    expect(marginToMarkup(0.25)).toBeCloseTo(0.3333, 3);
  });

  it("50% margin → 100% markup", () => {
    expect(marginToMarkup(0.5)).toBe(1);
  });

  it("75% margin → 300% markup", () => {
    expect(marginToMarkup(0.75)).toBe(3);
  });

  it("100% markup → 50% margin (round-trip)", () => {
    expect(markupToMargin(1)).toBe(0.5);
  });

  it("margin >= 1 throws (markup is undefined / infinite)", () => {
    expect(() => marginToMarkup(1)).toThrow(RangeError);
    expect(() => marginToMarkup(1.5)).toThrow(RangeError);
  });
});

describe("computeGrossMargin — industry context", () => {
  it("industry=saas → returns SaaS context with 70-85% range", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 1_000_000,
      cogs: 250_000,
      industry: "saas",
    });
    expect(r.industryContext).not.toBeNull();
    expect(r.industryContext?.industry).toBe("saas");
    expect(r.industryContext?.lowPct).toBe(0.7);
    expect(r.industryContext?.highPct).toBe(0.85);
  });

  it("industry=ecommerce → returns e-commerce context with 25-45% range", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100_000,
      cogs: 65_000,
      industry: "ecommerce",
    });
    expect(r.industryContext?.industry).toBe("ecommerce");
    expect(r.industryContext?.lowPct).toBe(0.25);
    expect(r.industryContext?.highPct).toBe(0.45);
  });

  it("no industry passed → industryContext is null", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 1_000_000,
      cogs: 400_000,
    });
    expect(r.industryContext).toBeNull();
  });

  it("industry=null explicitly → industryContext is null", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 1_000_000,
      cogs: 400_000,
      industry: null,
    });
    expect(r.industryContext).toBeNull();
  });
});

describe("computeGrossMargin — pricing-tier classification", () => {
  it("70% → premium", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 30,
    });
    expect(r.grossMarginPct).toBe(0.7);
    expect(r.pricingTier).toBe("premium");
  });

  it("35% → competitive", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 65,
    });
    expect(r.grossMarginPct).toBe(0.35);
    expect(r.pricingTier).toBe("competitive");
  });

  it("15% → thin", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 85,
    });
    expect(r.grossMarginPct).toBe(0.15);
    expect(r.pricingTier).toBe("thin");
  });

  it("-5% (revenue < COGS) → negative", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 105,
    });
    expect(r.grossMarginPct).toBe(-0.05);
    expect(r.pricingTier).toBe("negative");
  });

  it("50% → standard (40-60% band)", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 50,
    });
    expect(r.pricingTier).toBe("standard");
  });

  it("3% positive → loss-leading (< 5%)", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 100,
      cogs: 97,
    });
    expect(r.grossMarginPct).toBe(0.03);
    expect(r.pricingTier).toBe("loss-leading");
  });
});

describe("computeGrossMargin — edge cases", () => {
  it("revenue = COGS → gross profit 0, margin 0, markup 0, tier 'zero'", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 500,
      cogs: 500,
    });
    expect(r.grossProfit).toBe(0);
    expect(r.grossMarginPct).toBe(0);
    expect(r.markupPct).toBe(0);
    expect(r.pricingTier).toBe("zero");
  });

  it("COGS = 0 → margin = 100%, markup = Infinity, zeroCogs flag set", () => {
    const r = computeGrossMargin({
      mode: "direct",
      revenue: 1_000,
      cogs: 0,
    });
    expect(r.grossProfit).toBe(1_000);
    expect(r.grossMarginPct).toBe(1); // 100%
    expect(r.markupPct).toBe(Infinity);
    expect(r.zeroCogs).toBe(true);
    // 100% margin classifies as premium (≥ 60%).
    expect(r.pricingTier).toBe("premium");
  });

  it("per-unit with zero-cost digital good → zeroCogs flag, infinite markup", () => {
    const r = computeGrossMargin({
      mode: "per-unit",
      pricePerUnit: 49,
      costPerUnit: 0,
      unitsSold: 100,
    });
    expect(r.zeroCogs).toBe(true);
    expect(r.markupPct).toBe(Infinity);
    expect(r.grossMarginPct).toBe(1);
    expect(r.revenue).toBe(4_900);
    expect(r.cogs).toBe(0);
    expect(r.grossProfit).toBe(4_900);
  });
});

describe("computeGrossMargin — input validation", () => {
  it("negative revenue throws RangeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "direct",
        revenue: -1,
        cogs: 10,
      }),
    ).toThrow(RangeError);
  });

  it("zero revenue throws RangeError (margin undefined)", () => {
    expect(() =>
      computeGrossMargin({
        mode: "direct",
        revenue: 0,
        cogs: 0,
      }),
    ).toThrow(RangeError);
  });

  it("negative COGS throws RangeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "direct",
        revenue: 100,
        cogs: -10,
      }),
    ).toThrow(RangeError);
  });

  it("per-unit: zero price throws RangeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "per-unit",
        pricePerUnit: 0,
        costPerUnit: 5,
      }),
    ).toThrow(RangeError);
  });

  it("target-margin: target 100% throws RangeError (price would be infinite)", () => {
    expect(() =>
      computeGrossMargin({
        mode: "target-margin",
        costPerUnit: 40,
        targetMarginPercent: 100,
      }),
    ).toThrow(RangeError);
  });

  it("target-margin: target 150% throws RangeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "target-margin",
        costPerUnit: 40,
        targetMarginPercent: 150,
      }),
    ).toThrow(RangeError);
  });

  it("target-margin: negative target throws RangeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "target-margin",
        costPerUnit: 40,
        targetMarginPercent: -10,
      }),
    ).toThrow(RangeError);
  });

  it("NaN revenue throws TypeError", () => {
    expect(() =>
      computeGrossMargin({
        mode: "direct",
        revenue: Number.NaN,
        cogs: 10,
      }),
    ).toThrow(TypeError);
  });
});
