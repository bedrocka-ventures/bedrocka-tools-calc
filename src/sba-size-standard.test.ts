import { describe, expect, it } from "vitest";

import { checkSbaSizeStandard } from "./sba-size-standard";

/**
 * Hand-verified reference scenarios.
 *
 * Receipts-based qualify ($5M receipts vs $9M standard):
 *   metricValue     = 5,000,000
 *   qualifiesAsSmall = 5,000,000 ≤ 9,000,000 = true
 *   headroom        = 9,000,000 − 5,000,000 = 4,000,000
 *   pctOfThreshold  = 5,000,000 / 9,000,000 × 100 = 55.5555… → 55.56%
 *
 * Receipts-based over ($12M receipts vs $9M standard):
 *   qualifiesAsSmall = 12,000,000 ≤ 9,000,000 = false
 *   headroom        = 9,000,000 − 12,000,000 = −3,000,000
 *   pctOfThreshold  = 12,000,000 / 9,000,000 × 100 = 133.3333… → 133.33%
 *
 * Employee-based qualify (250 employees vs 500 standard):
 *   qualifiesAsSmall = 250 ≤ 500 = true; headroom = 250; pct = 50%
 *
 * Employee-based over (600 employees vs 500 standard):
 *   qualifiesAsSmall = 600 ≤ 500 = false; headroom = −100; pct = 120%
 */

describe("checkSbaSizeStandard — receipts-based standard", () => {
  it("qualifies when receipts are under the receipts threshold ($5M vs $9M)", () => {
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 5_000_000,
      employeeCount: 25, // present but ignored for a receipts standard
    });
    expect(r.standardType).toBe("receipts");
    expect(r.metricValue).toBe(5_000_000);
    expect(r.threshold).toBe(9_000_000);
    expect(r.qualifiesAsSmall).toBe(true);
    expect(r.headroom).toBe(4_000_000);
    expect(r.pctOfThreshold).toBe(55.56);
  });

  it("does NOT qualify when receipts exceed the receipts threshold ($12M vs $9M)", () => {
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 12_000_000,
      employeeCount: 25,
    });
    expect(r.qualifiesAsSmall).toBe(false);
    expect(r.metricValue).toBe(12_000_000);
    expect(r.headroom).toBe(-3_000_000); // negative — over by $3M
    expect(r.pctOfThreshold).toBe(133.33);
  });

  it("ignores employeeCount entirely when the standard is receipts-based", () => {
    const lowEmp = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 5_000_000,
      employeeCount: 1,
    });
    const highEmp = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 5_000_000,
      employeeCount: 9_999,
    });
    expect(lowEmp).toEqual(highEmp);
  });
});

describe("checkSbaSizeStandard — employee-based standard", () => {
  it("qualifies when headcount is under the employee threshold (250 vs 500)", () => {
    const r = checkSbaSizeStandard({
      standardType: "employees",
      sizeStandardThreshold: 500,
      avgAnnualReceipts: 0, // present but ignored for an employee standard
      employeeCount: 250,
    });
    expect(r.standardType).toBe("employees");
    expect(r.metricValue).toBe(250);
    expect(r.threshold).toBe(500);
    expect(r.qualifiesAsSmall).toBe(true);
    expect(r.headroom).toBe(250);
    expect(r.pctOfThreshold).toBe(50);
  });

  it("does NOT qualify when headcount exceeds the employee threshold (600 vs 500)", () => {
    const r = checkSbaSizeStandard({
      standardType: "employees",
      sizeStandardThreshold: 500,
      avgAnnualReceipts: 0,
      employeeCount: 600,
    });
    expect(r.qualifiesAsSmall).toBe(false);
    expect(r.metricValue).toBe(600);
    expect(r.headroom).toBe(-100); // over by 100 employees
    expect(r.pctOfThreshold).toBe(120);
  });

  it("ignores avgAnnualReceipts entirely when the standard is employee-based", () => {
    const lowRev = checkSbaSizeStandard({
      standardType: "employees",
      sizeStandardThreshold: 500,
      avgAnnualReceipts: 1,
      employeeCount: 250,
    });
    const highRev = checkSbaSizeStandard({
      standardType: "employees",
      sizeStandardThreshold: 500,
      avgAnnualReceipts: 500_000_000,
      employeeCount: 250,
    });
    expect(lowRev).toEqual(highRev);
  });
});

describe("checkSbaSizeStandard — boundary behavior", () => {
  it("treats exactly-at-threshold as qualifying (receipts; <= is inclusive)", () => {
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 9_000_000,
      employeeCount: 0,
    });
    expect(r.qualifiesAsSmall).toBe(true);
    expect(r.headroom).toBe(0);
    expect(r.pctOfThreshold).toBe(100);
  });

  it("treats exactly-at-threshold as qualifying (employees; <= is inclusive)", () => {
    const r = checkSbaSizeStandard({
      standardType: "employees",
      sizeStandardThreshold: 500,
      avgAnnualReceipts: 0,
      employeeCount: 500,
    });
    expect(r.qualifiesAsSmall).toBe(true);
    expect(r.headroom).toBe(0);
    expect(r.pctOfThreshold).toBe(100);
  });

  it("one dollar over the line does not qualify", () => {
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 9_000_001,
      employeeCount: 0,
    });
    expect(r.qualifiesAsSmall).toBe(false);
    expect(r.headroom).toBe(-1);
  });

  it("rounds pctOfThreshold to 2 dp", () => {
    // 2,000,000 / 3,000,000 × 100 = 66.6666… → 66.67
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 3_000_000,
      avgAnnualReceipts: 2_000_000,
      employeeCount: 0,
    });
    expect(r.pctOfThreshold).toBe(66.67);
  });

  it("handles a zero metric (no receipts) as qualifying at 0% of the threshold", () => {
    const r = checkSbaSizeStandard({
      standardType: "receipts",
      sizeStandardThreshold: 9_000_000,
      avgAnnualReceipts: 0,
      employeeCount: 0,
    });
    expect(r.qualifiesAsSmall).toBe(true);
    expect(r.headroom).toBe(9_000_000);
    expect(r.pctOfThreshold).toBe(0);
  });
});

describe("checkSbaSizeStandard — validation", () => {
  it("throws RangeError when the threshold is zero or negative", () => {
    expect(() =>
      checkSbaSizeStandard({
        standardType: "receipts",
        sizeStandardThreshold: 0,
        avgAnnualReceipts: 5_000_000,
        employeeCount: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      checkSbaSizeStandard({
        standardType: "employees",
        sizeStandardThreshold: -500,
        avgAnnualReceipts: 0,
        employeeCount: 250,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative metric input", () => {
    expect(() =>
      checkSbaSizeStandard({
        standardType: "receipts",
        sizeStandardThreshold: 9_000_000,
        avgAnnualReceipts: -1,
        employeeCount: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      checkSbaSizeStandard({
        standardType: "employees",
        sizeStandardThreshold: 500,
        avgAnnualReceipts: 0,
        employeeCount: -10,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an invalid standardType", () => {
    expect(() =>
      checkSbaSizeStandard({
        // @ts-expect-error — deliberately invalid standardType for the runtime guard
        standardType: "revenue",
        sizeStandardThreshold: 9_000_000,
        avgAnnualReceipts: 5_000_000,
        employeeCount: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      checkSbaSizeStandard({
        standardType: "receipts",
        sizeStandardThreshold: Number.NaN,
        avgAnnualReceipts: 5_000_000,
        employeeCount: 0,
      }),
    ).toThrow(TypeError);
    expect(() =>
      checkSbaSizeStandard({
        standardType: "receipts",
        sizeStandardThreshold: 9_000_000,
        avgAnnualReceipts: Number.POSITIVE_INFINITY,
        employeeCount: 0,
      }),
    ).toThrow(TypeError);
  });
});
