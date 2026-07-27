import { describe, expect, it } from "vitest";

import {
  computeScholarshipROI,
  type ScholarshipEntry,
} from "./scholarship-roi";

/**
 * A small helper so each test only states the fields it cares about. Defaults
 * make a non-renewable, certain-to-win, zero-displacement, one-hour award —
 * tests override the fields under test.
 */
function entry(overrides: Partial<ScholarshipEntry>): ScholarshipEntry {
  return {
    name: "Test Scholarship",
    awardAmount: 1_000,
    renewable: false,
    years: 1,
    awardProbabilityPct: 100,
    applicationHours: 1,
    aidDisplacementPct: 0,
    ...overrides,
  };
}

/**
 * Reference scenario — the documented FAQ example on the live page:
 *
 *   A: $2,000 × 20% / 5h = ($2,000 × 0.20) / 5 = $400 / 5  = $80.00/hr  → apply
 *   B: $500   × 10% / 5h = ($500   × 0.10) / 5 = $50  / 5  = $10.00/hr  → skip
 *
 * Both non-renewable (years ignored), no displacement, opportunity cost $25/hr.
 *
 *   totalNetExpectedValue = 400 + 50 = 450.00
 *   totalApplicationHours = 5 + 5     = 10
 *   portfolioEvPerHour    = 450 / 10  = 45.00
 *   applyCount            = 1 (A clears $25/hr; B does not)
 */
describe("computeScholarshipROI — FAQ reference scenario", () => {
  const r = computeScholarshipROI({
    scholarships: [
      entry({ name: "Big Award", awardAmount: 2_000, awardProbabilityPct: 20, applicationHours: 5 }),
      entry({ name: "Small Award", awardAmount: 500, awardProbabilityPct: 10, applicationHours: 5 }),
    ],
    hourlyOpportunityCost: 25,
  });

  it("computes $80/hr for the $2,000 @ 20% / 5h award", () => {
    const big = r.rows.find((row) => row.name === "Big Award")!;
    expect(big.totalAward).toBe(2_000);
    expect(big.expectedValue).toBe(400);
    expect(big.netExpectedValue).toBe(400);
    expect(big.expectedValuePerHour).toBe(80);
    expect(big.beatsOpportunityCost).toBe(true);
    expect(big.recommendation).toBe("apply");
  });

  it("computes $10/hr for the $500 @ 10% / 5h award", () => {
    const small = r.rows.find((row) => row.name === "Small Award")!;
    expect(small.expectedValue).toBe(50);
    expect(small.netExpectedValue).toBe(50);
    expect(small.expectedValuePerHour).toBe(10);
    expect(small.beatsOpportunityCost).toBe(false);
    expect(small.recommendation).toBe("skip");
  });

  it("ranks the higher EV/hr award first", () => {
    expect(r.rows.map((row) => row.name)).toEqual(["Big Award", "Small Award"]);
  });

  it("aggregates the portfolio totals", () => {
    expect(r.totalNetExpectedValue).toBe(450);
    expect(r.totalApplicationHours).toBe(10);
    expect(r.portfolioEvPerHour).toBe(45);
    expect(r.applyCount).toBe(1);
  });
});

describe("computeScholarshipROI — renewable vs. non-renewable", () => {
  it("a renewable award multiplies the per-year amount by years", () => {
    // $5,000/yr renewable for 4 years, certain to win, 10h to apply:
    //   totalAward = 5,000 × 4 = 20,000
    //   EV         = 20,000 × 1.00 = 20,000
    //   EV/hr      = 20,000 / 10   = 2,000
    const r = computeScholarshipROI({
      scholarships: [
        entry({
          name: "Renewable",
          awardAmount: 5_000,
          renewable: true,
          years: 4,
          awardProbabilityPct: 100,
          applicationHours: 10,
        }),
      ],
      hourlyOpportunityCost: 25,
    });
    const row = r.rows[0]!;
    expect(row.totalAward).toBe(20_000);
    expect(row.expectedValue).toBe(20_000);
    expect(row.expectedValuePerHour).toBe(2_000);
  });

  it("a non-renewable award ignores years even when years > 1", () => {
    // years=4 but renewable=false → treated as 1 year:
    //   totalAward = 5,000 × 1 = 5,000  (NOT 20,000)
    const r = computeScholarshipROI({
      scholarships: [
        entry({
          name: "One-time",
          awardAmount: 5_000,
          renewable: false,
          years: 4,
          awardProbabilityPct: 100,
          applicationHours: 10,
        }),
      ],
      hourlyOpportunityCost: 25,
    });
    const row = r.rows[0]!;
    expect(row.totalAward).toBe(5_000);
    expect(row.expectedValuePerHour).toBe(500);
  });

  it("a renewable award and an identical non-renewable award diverge by the year multiple", () => {
    const r = computeScholarshipROI({
      scholarships: [
        entry({ name: "Renewable", awardAmount: 1_000, renewable: true, years: 4 }),
        entry({ name: "One-time", awardAmount: 1_000, renewable: false, years: 4 }),
      ],
      hourlyOpportunityCost: 0,
    });
    const renewable = r.rows.find((row) => row.name === "Renewable")!;
    const oneTime = r.rows.find((row) => row.name === "One-time")!;
    expect(renewable.totalAward).toBe(4_000);
    expect(oneTime.totalAward).toBe(1_000);
  });
});

describe("computeScholarshipROI — aid-displacement haircut", () => {
  it("reduces net expected value by the displacement percent", () => {
    // $4,000 award, 50% win, 40% displacement, 2h:
    //   EV      = 4,000 × 0.50           = 2,000
    //   netEV   = 2,000 × (1 − 0.40)     = 1,200
    //   EV/hr   = 1,200 / 2              = 600
    const r = computeScholarshipROI({
      scholarships: [
        entry({
          name: "Displaced",
          awardAmount: 4_000,
          awardProbabilityPct: 50,
          aidDisplacementPct: 40,
          applicationHours: 2,
        }),
      ],
      hourlyOpportunityCost: 25,
    });
    const row = r.rows[0]!;
    expect(row.expectedValue).toBe(2_000);
    expect(row.netExpectedValue).toBe(1_200);
    expect(row.expectedValuePerHour).toBe(600);
  });

  it("defaults aidDisplacementPct to 0 (full award is net benefit) when omitted", () => {
    const withOmitted = computeScholarshipROI({
      scholarships: [
        {
          name: "No displacement field",
          awardAmount: 3_000,
          renewable: false,
          years: 1,
          awardProbabilityPct: 50,
          applicationHours: 3,
          // aidDisplacementPct omitted
        },
      ],
      hourlyOpportunityCost: 25,
    });
    const withZero = computeScholarshipROI({
      scholarships: [entry({ name: "Z", awardAmount: 3_000, awardProbabilityPct: 50, applicationHours: 3, aidDisplacementPct: 0 })],
      hourlyOpportunityCost: 25,
    });
    expect(withOmitted.rows[0]!.netExpectedValue).toBe(1_500); // 3,000 × 0.50 × 1
    expect(withOmitted.rows[0]!.netExpectedValue).toBe(withZero.rows[0]!.netExpectedValue);
  });

  it("100% displacement zeroes the net expected value", () => {
    const r = computeScholarshipROI({
      scholarships: [
        entry({ name: "Fully displaced", awardAmount: 5_000, awardProbabilityPct: 100, aidDisplacementPct: 100 }),
      ],
      hourlyOpportunityCost: 0,
    });
    expect(r.rows[0]!.netExpectedValue).toBe(0);
    expect(r.rows[0]!.expectedValuePerHour).toBe(0);
  });
});

describe("computeScholarshipROI — ranking + stable ties", () => {
  it("sorts DESC by expectedValuePerHour", () => {
    const r = computeScholarshipROI({
      scholarships: [
        entry({ name: "Low", awardAmount: 100, applicationHours: 1 }), // 100/hr
        entry({ name: "High", awardAmount: 900, applicationHours: 1 }), // 900/hr
        entry({ name: "Mid", awardAmount: 500, applicationHours: 1 }), // 500/hr
      ],
      hourlyOpportunityCost: 0,
    });
    expect(r.rows.map((row) => row.name)).toEqual(["High", "Mid", "Low"]);
    expect(r.rows.map((row) => row.expectedValuePerHour)).toEqual([900, 500, 100]);
  });

  it("preserves input order for ties (stable sort)", () => {
    // All three have identical EV/hr = 1,000/hr; input order must survive.
    const r = computeScholarshipROI({
      scholarships: [
        entry({ name: "First", awardAmount: 1_000, applicationHours: 1 }),
        entry({ name: "Second", awardAmount: 2_000, applicationHours: 2 }),
        entry({ name: "Third", awardAmount: 3_000, applicationHours: 3 }),
      ],
      hourlyOpportunityCost: 0,
    });
    expect(r.rows.map((row) => row.expectedValuePerHour)).toEqual([1_000, 1_000, 1_000]);
    expect(r.rows.map((row) => row.name)).toEqual(["First", "Second", "Third"]);
  });
});

describe("computeScholarshipROI — apply/skip threshold vs. opportunity cost", () => {
  it("recommends 'apply' exactly at the threshold (>= is inclusive)", () => {
    // $250 @ 100% / 10h = $25/hr, opportunity cost = $25/hr → apply (tie clears).
    const r = computeScholarshipROI({
      scholarships: [entry({ name: "At threshold", awardAmount: 250, applicationHours: 10 })],
      hourlyOpportunityCost: 25,
    });
    expect(r.rows[0]!.expectedValuePerHour).toBe(25);
    expect(r.rows[0]!.beatsOpportunityCost).toBe(true);
    expect(r.rows[0]!.recommendation).toBe("apply");
  });

  it("recommends 'skip' just below the threshold", () => {
    // $240 @ 100% / 10h = $24/hr < $25/hr → skip.
    const r = computeScholarshipROI({
      scholarships: [entry({ name: "Below", awardAmount: 240, applicationHours: 10 })],
      hourlyOpportunityCost: 25,
    });
    expect(r.rows[0]!.expectedValuePerHour).toBe(24);
    expect(r.rows[0]!.recommendation).toBe("skip");
  });

  it("counts how many rows clear the hurdle in applyCount", () => {
    const r = computeScholarshipROI({
      scholarships: [
        entry({ name: "Apply A", awardAmount: 1_000, applicationHours: 1 }), // 1,000/hr
        entry({ name: "Skip B", awardAmount: 10, applicationHours: 1 }), // 10/hr
        entry({ name: "Apply C", awardAmount: 500, applicationHours: 1 }), // 500/hr
      ],
      hourlyOpportunityCost: 25,
    });
    expect(r.applyCount).toBe(2);
  });
});

describe("computeScholarshipROI — validation", () => {
  it("throws RangeError on 0 scholarships", () => {
    expect(() => computeScholarshipROI({ scholarships: [], hourlyOpportunityCost: 25 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on 11 scholarships (over the cap of 10)", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => entry({ name: `S${i}` }));
    expect(() => computeScholarshipROI({ scholarships: eleven, hourlyOpportunityCost: 25 })).toThrow(
      RangeError,
    );
  });

  it("throws RangeError on a zero (non-positive) applicationHours", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ applicationHours: 0 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an out-of-range probability", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ awardProbabilityPct: 150 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ awardProbabilityPct: -1 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an out-of-range aidDisplacementPct", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ aidDisplacementPct: 101 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an empty scholarship name", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ name: "   " })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when years is non-integer or out of [1, 8]", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ renewable: true, years: 9 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ renewable: true, years: 2.5 })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative hourlyOpportunityCost", () => {
    expect(() =>
      computeScholarshipROI({ scholarships: [entry({})], hourlyOpportunityCost: -1 }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeScholarshipROI({
        scholarships: [entry({ awardAmount: Number.NaN })],
        hourlyOpportunityCost: 25,
      }),
    ).toThrow(TypeError);
  });
});
