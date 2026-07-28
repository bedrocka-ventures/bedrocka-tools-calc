import { describe, expect, it } from "vitest";

import {
  DEFAULT_ARBITRAGE_ESCALATION_PCT,
  DEFAULT_BATTERY_DEGRADATION_PCT,
  DEFAULT_BATTERY_WARRANTY_YEARS,
  DEFAULT_DISCOUNT_RATE_PCT,
  computeBatteryStorageROI,
} from "./battery-storage-roi";

/**
 * Hand-verified reference scenario — a realistic California install:
 *   batteryCost            = $12,000
 *   batteryIncentive       = $3,000   (e.g. an SGIP rebate, user-entered)
 *   annualArbitrageSavings = $700     (year-1 TOU arbitrage)
 *   annualBackupValue      = $200     (subjective outage-backup value, flat)
 *   arbitrageEscalationPct = 2.8%
 *   degradationPct         = 2%
 *   warrantyYears          = 10
 *   discountRatePct        = 7%
 *
 * netCost = 12,000 − 3,000 = 9,000
 *
 * arbitrage(t) = 700 × 1.028^(t−1) × 0.98^(t−1)   (escalating spread, fading capacity)
 * backup(t)    = 200                              (flat)
 *
 *   Y    arb       total     cumulative   discounted (÷1.07^t)
 *   1    700.00    900.00       900.00       841.12
 *   2    705.21    905.21     1,805.21       790.64
 *   3    710.45    910.45     2,715.66       743.20
 *   4    715.74    915.74     3,631.40       698.61
 *   5    721.07    921.07     4,552.47       656.71
 *   6    726.43    926.43     5,478.90       617.32
 *   7    731.84    931.84     6,410.73       580.30
 *   8    737.28    937.28     7,348.01       545.51
 *   9    742.77    942.77     8,290.78       512.80
 *  10    748.29    948.29     9,239.07       482.06
 *
 *   simplePaybackYears = 9 + (9,000 − 8,290.78) / 948.29 = 9.7479… ≈ 9.75
 *   npv                = −9,000 + Σ discounted (6,468.27) = −2,531.72  (−2,531.73 by rounding path)
 *   totalLifetimeBenefit = 9,239.07
 *   roiPct             = (9,239.07 − 9,000) / 9,000 × 100 = 2.66%
 */

describe("computeBatteryStorageROI — reference scenario ($12k − $3k SGIP, $700 arb, $200 backup)", () => {
  const r = computeBatteryStorageROI({
    batteryCost: 12_000,
    batteryIncentive: 3_000,
    annualArbitrageSavings: 700,
    annualBackupValue: 200,
    arbitrageEscalationPct: 2.8,
    degradationPct: 2,
    warrantyYears: 10,
    discountRatePct: 7,
  });

  it("netCost subtracts the user-entered incentive (12,000 − 3,000)", () => {
    expect(r.netCost).toBe(9_000);
  });

  it("produces a 10-row schedule indexed 1..10", () => {
    expect(r.schedule).toHaveLength(10);
    expect(r.schedule.map((row) => row.year)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("year 1 equals the entered figures (no escalation/degradation applied yet)", () => {
    const y1 = r.schedule[0]!;
    expect(y1.arbitrageSavings).toBe(700);
    expect(y1.backupValue).toBe(200);
    expect(y1.totalBenefit).toBe(900);
    expect(y1.cumulativeBenefit).toBe(900);
  });

  it("arbitrage escalates × degrades off year 1 (the two compounding effects net out)", () => {
    // Y2: 700 × 1.028 × 0.98 = 705.208  → 705.21
    expect(r.schedule[1]!.arbitrageSavings).toBe(705.21);
    // Y3: 700 × 1.028^2 × 0.98^2 = 710.448… → 710.45
    expect(r.schedule[2]!.arbitrageSavings).toBe(710.45);
    // Y10: 700 × 1.028^9 × 0.98^9 → 748.29
    expect(r.schedule[9]!.arbitrageSavings).toBe(748.29);
  });

  it("backup value is held flat across the whole horizon", () => {
    for (const row of r.schedule) {
      expect(row.backupValue).toBe(200);
    }
  });

  it("cumulative benefit accrues totalBenefit each year", () => {
    expect(r.schedule[1]!.cumulativeBenefit).toBe(1_805.21);
    expect(r.schedule[9]!.cumulativeBenefit).toBe(9_239.07);
  });

  it("simple payback is interpolated within the crossing year (≈ 9.75)", () => {
    expect(r.simplePaybackYears).toBe(9.75);
    expect(r.paysOffWithinWarranty).toBe(true);
  });

  it("NPV nets discounted benefit against the up-front net cost", () => {
    // −9,000 + Σ discounted; rounding path lands at −2,531.73.
    expect(r.npv).toBeCloseTo(-2_531.72, 0);
  });

  it("totalLifetimeBenefit is the undiscounted sum of yearly benefit", () => {
    expect(r.totalLifetimeBenefit).toBe(9_239.07);
  });

  it("roiPct is computed on lifetime benefit vs net cost", () => {
    // (9,239.07 − 9,000) / 9,000 × 100 = 2.656… → 2.66
    expect(r.roiPct).toBe(2.66);
  });
});

describe("computeBatteryStorageROI — defaults", () => {
  it("exposes the documented default constants", () => {
    expect(DEFAULT_BATTERY_DEGRADATION_PCT).toBe(2);
    expect(DEFAULT_BATTERY_WARRANTY_YEARS).toBe(10);
    expect(DEFAULT_ARBITRAGE_ESCALATION_PCT).toBe(2.8);
    expect(DEFAULT_DISCOUNT_RATE_PCT).toBe(7);
  });

  it("omitting optional inputs applies the documented defaults", () => {
    const withDefaults = computeBatteryStorageROI({
      batteryCost: 12_000,
      annualArbitrageSavings: 700,
    });
    const explicit = computeBatteryStorageROI({
      batteryCost: 12_000,
      batteryIncentive: 0,
      annualArbitrageSavings: 700,
      annualBackupValue: 0,
      arbitrageEscalationPct: DEFAULT_ARBITRAGE_ESCALATION_PCT,
      degradationPct: DEFAULT_BATTERY_DEGRADATION_PCT,
      warrantyYears: DEFAULT_BATTERY_WARRANTY_YEARS,
      discountRatePct: DEFAULT_DISCOUNT_RATE_PCT,
    });
    expect(withDefaults).toEqual(explicit);
    // No incentive ⇒ netCost equals batteryCost.
    expect(withDefaults.netCost).toBe(12_000);
    expect(withDefaults.schedule).toHaveLength(10);
  });
});

describe("computeBatteryStorageROI — payback interpolation", () => {
  it("interpolates a fractional payback year (netCost 1,000 at 300/yr → 3.33)", () => {
    // Flat benefit (no escalation, no degradation, no backup, 0% discount):
    // cum: 300, 600, 900, 1,200 → crosses 1,000 in year 4.
    // payback = 3 + (1,000 − 900) / 300 = 3.3333… → 3.33
    const r = computeBatteryStorageROI({
      batteryCost: 1_000,
      annualArbitrageSavings: 300,
      arbitrageEscalationPct: 0,
      degradationPct: 0,
      warrantyYears: 5,
      discountRatePct: 0,
    });
    expect(r.netCost).toBe(1_000);
    expect(r.simplePaybackYears).toBe(3.33);
    expect(r.paysOffWithinWarranty).toBe(true);
  });

  it("returns a whole-year payback when cumulative lands exactly on netCost", () => {
    // netCost 900 at 300/yr → cumulative hits 900 exactly at end of year 3.
    const r = computeBatteryStorageROI({
      batteryCost: 900,
      annualArbitrageSavings: 300,
      arbitrageEscalationPct: 0,
      degradationPct: 0,
      warrantyYears: 5,
      discountRatePct: 0,
    });
    expect(r.simplePaybackYears).toBe(3);
  });
});

describe("computeBatteryStorageROI — never pays off within warranty", () => {
  it("returns null payback + false flag when benefit never reaches netCost", () => {
    // $50,000 battery, only $100/yr arbitrage — cumulative benefit over 10
    // years is ~$1,034, nowhere near the $50,000 net cost.
    const r = computeBatteryStorageROI({
      batteryCost: 50_000,
      annualArbitrageSavings: 100,
      arbitrageEscalationPct: 2.8,
      degradationPct: 2,
      warrantyYears: 10,
      discountRatePct: 7,
    });
    expect(r.simplePaybackYears).toBeNull();
    expect(r.paysOffWithinWarranty).toBe(false);
    expect(r.npv).toBeLessThan(0);
    expect(r.totalLifetimeBenefit).toBeCloseTo(1_034.15, 1);
    expect(r.roiPct).toBeLessThan(0); // negative ROI — a money-loser
  });
});

describe("computeBatteryStorageROI — NPV hand-check (clean numbers)", () => {
  it("discounts each year's benefit one period (cost 1,000, 100/yr flat, 10% discount, 3yr)", () => {
    // discounted: 100/1.1 = 90.909…, 100/1.21 = 82.6446…, 100/1.331 = 75.1315…
    //   Σ discounted = 248.685… ; npv = −1,000 + 248.685 = −751.31 (rounding path)
    const r = computeBatteryStorageROI({
      batteryCost: 1_000,
      annualArbitrageSavings: 100,
      arbitrageEscalationPct: 0,
      degradationPct: 0,
      warrantyYears: 3,
      discountRatePct: 10,
    });
    expect(r.schedule[0]!.discountedBenefit).toBe(90.91);
    expect(r.schedule[1]!.discountedBenefit).toBe(82.64);
    expect(r.schedule[2]!.discountedBenefit).toBe(75.13);
    expect(r.npv).toBeCloseTo(-751.31, 1);
    expect(r.totalLifetimeBenefit).toBe(300);
    expect(r.simplePaybackYears).toBeNull(); // 300 cumulative < 1,000 net cost
  });
});

describe("computeBatteryStorageROI — backup value contribution", () => {
  it("adding backup value increases total benefit and shortens payback", () => {
    const base = {
      batteryCost: 5_000,
      annualArbitrageSavings: 500,
      arbitrageEscalationPct: 0,
      degradationPct: 0,
      warrantyYears: 10,
      discountRatePct: 0,
    } as const;

    const noBackup = computeBatteryStorageROI({ ...base, annualBackupValue: 0 });
    const withBackup = computeBatteryStorageROI({ ...base, annualBackupValue: 200 });

    // Year-1 totalBenefit reflects the added backup value.
    expect(noBackup.schedule[0]!.totalBenefit).toBe(500);
    expect(withBackup.schedule[0]!.totalBenefit).toBe(700);

    // Lifetime benefit is exactly 200 × 10 years higher.
    expect(withBackup.totalLifetimeBenefit - noBackup.totalLifetimeBenefit).toBeCloseTo(2_000, 6);

    // More benefit per year ⇒ faster payback.
    expect(withBackup.simplePaybackYears!).toBeLessThan(noBackup.simplePaybackYears!);
  });
});

describe("computeBatteryStorageROI — incentive can exceed cost (free battery)", () => {
  it("a netCost of 0 pays off at year 0 and yields a positive NPV", () => {
    const r = computeBatteryStorageROI({
      batteryCost: 5_000,
      batteryIncentive: 5_000, // fully rebated
      annualArbitrageSavings: 400,
      warrantyYears: 5,
    });
    expect(r.netCost).toBe(0);
    expect(r.simplePaybackYears).toBe(0);
    expect(r.paysOffWithinWarranty).toBe(true);
    expect(r.npv).toBeGreaterThan(0);
  });
});

describe("computeBatteryStorageROI — validation", () => {
  it("throws RangeError on a non-positive battery cost", () => {
    expect(() => computeBatteryStorageROI({ batteryCost: 0, annualArbitrageSavings: 700 })).toThrow(
      RangeError,
    );
    expect(() =>
      computeBatteryStorageROI({ batteryCost: -1_000, annualArbitrageSavings: 700 }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on negative incentive / arbitrage / backup", () => {
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        batteryIncentive: -1,
        annualArbitrageSavings: 700,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({ batteryCost: 12_000, annualArbitrageSavings: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        annualBackupValue: -1,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when warrantyYears is out of [1, 20] or non-integer", () => {
    expect(() =>
      computeBatteryStorageROI({ batteryCost: 12_000, annualArbitrageSavings: 700, warrantyYears: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        warrantyYears: 21,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        warrantyYears: 10.5,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when a rate is outside its allowed band", () => {
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        arbitrageEscalationPct: 60,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        degradationPct: 6,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: 700,
        discountRatePct: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeBatteryStorageROI({ batteryCost: Number.NaN, annualArbitrageSavings: 700 }),
    ).toThrow(TypeError);
    expect(() =>
      computeBatteryStorageROI({
        batteryCost: 12_000,
        annualArbitrageSavings: Number.POSITIVE_INFINITY,
      }),
    ).toThrow(TypeError);
  });
});
