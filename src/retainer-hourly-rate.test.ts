import { describe, it, expect } from "vitest";
import { computeRetainerHourlyRate } from "./retainer-hourly-rate";

describe("computeRetainerHourlyRate — reverse mode (target take-home → required rate)", () => {
  it("textbook case: $100K take-home, 30% tax, 4+1+2+1 off-weeks, 25 hr/wk → 1,100 billable hrs and ~$130/hr", () => {
    const r = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      vacationWeeks: 4,
      sickWeeks: 1,
      holidayWeeks: 2,
      adminWeeks: 1,
      billableHoursPerWeek: 25,
      effectiveTaxRatePercent: 30,
    });
    // 52 − (4+1+2+1) = 44 working weeks
    expect(r.availableWeeksWorkedPerYear).toBe(44);
    // 44 × 25 = 1,100 billable hrs
    expect(r.availableBillableHoursPerYear).toBe(1_100);
    // Required gross = 100,000 / 0.70 = 142,857.14
    expect(r.totalAnnualGrossRevenue).toBeCloseTo(142_857.14, 1);
    // Required rate = 142,857.14 / 1,100 ≈ 129.87
    expect(r.requiredHourlyRate).toBeCloseTo(129.87, 0);
    // Spec rounds-to-rule-of-thumb $130/hr — within $1
    expect(r.requiredHourlyRate).toBeGreaterThan(129);
    expect(r.requiredHourlyRate).toBeLessThan(131);
    // Forward-mode field unused in reverse mode
    expect(r.projectedTakeHome).toBeNull();
  });

  it("high-tax CA scenario: 40% effective tax rate raises required gross + rate vs the 30% baseline", () => {
    const baseline = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      effectiveTaxRatePercent: 30,
    });
    const highTax = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      effectiveTaxRatePercent: 40,
    });
    expect(highTax.totalAnnualGrossRevenue).toBeGreaterThan(
      baseline.totalAnnualGrossRevenue,
    );
    expect(highTax.requiredHourlyRate ?? 0).toBeGreaterThan(
      baseline.requiredHourlyRate ?? 0,
    );
    // Required gross at 40% tax = 100,000 / 0.60 ≈ 166,666.67
    expect(highTax.totalAnnualGrossRevenue).toBeCloseTo(166_666.67, 1);
  });

  it("$200K take-home target with 30 hr/wk billable computes a higher required rate than 25 hr/wk", () => {
    const at25 = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 200_000,
      billableHoursPerWeek: 25,
    });
    const at30 = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 200_000,
      billableHoursPerWeek: 30,
    });
    // 30 hr/wk → more billable hours → lower rate per hour for same target
    expect(at30.requiredHourlyRate ?? 0).toBeLessThan(
      at25.requiredHourlyRate ?? 0,
    );
    // Required gross = 200,000 / 0.70 = 285,714.29; at 30 hr/wk × 44 = 1,320 hrs
    // → 285,714.29 / 1,320 ≈ 216.45
    expect(at30.requiredHourlyRate).toBeCloseTo(216.45, 0);
    // At 25 hr/wk × 44 = 1,100 hrs → 285,714.29 / 1,100 ≈ 259.74
    expect(at25.requiredHourlyRate).toBeCloseTo(259.74, 0);
  });
});

describe("computeRetainerHourlyRate — forward mode (rate → projected take-home)", () => {
  it("$150/hr × 1,100 billable hrs × (1 − 0.30 tax) = $115,500 take-home (no expenses)", () => {
    const r = computeRetainerHourlyRate({
      mode: "forward",
      proposedHourlyRate: 150,
      vacationWeeks: 4,
      sickWeeks: 1,
      holidayWeeks: 2,
      adminWeeks: 1,
      billableHoursPerWeek: 25,
      effectiveTaxRatePercent: 30,
    });
    expect(r.totalAnnualGrossRevenue).toBe(165_000);
    expect(r.projectedTakeHome).toBeCloseTo(115_500, 0);
    // Reverse-mode field unused in forward mode
    expect(r.requiredHourlyRate).toBeNull();
  });
});

describe("computeRetainerHourlyRate — input sensitivity", () => {
  it("increasing vacation weeks reduces available hours and raises the required rate", () => {
    const fewerVac = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      vacationWeeks: 2,
    });
    const moreVac = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      vacationWeeks: 8,
    });
    expect(moreVac.availableBillableHoursPerYear).toBeLessThan(
      fewerVac.availableBillableHoursPerYear,
    );
    expect(moreVac.requiredHourlyRate ?? 0).toBeGreaterThan(
      fewerVac.requiredHourlyRate ?? 0,
    );
  });

  it("adding $20K of business expenses raises required gross + required rate", () => {
    const noExpenses = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      annualBusinessExpenses: 0,
    });
    const withExpenses = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      annualBusinessExpenses: 20_000,
    });
    expect(withExpenses.totalAnnualGrossRevenue).toBeGreaterThan(
      noExpenses.totalAnnualGrossRevenue,
    );
    expect(withExpenses.requiredHourlyRate ?? 0).toBeGreaterThan(
      noExpenses.requiredHourlyRate ?? 0,
    );
    // Required gross with $20K expenses = 100,000 / 0.70 + 20,000 = 162,857.14
    expect(withExpenses.totalAnnualGrossRevenue).toBeCloseTo(162_857.14, 1);
  });

  it("comparison rate points table is complete for the 8 standard rates", () => {
    const r = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
    });
    const expectedRates = [50, 75, 100, 125, 150, 200, 250, 300];
    expect(r.comparisonRatePoints).toHaveLength(8);
    expect(r.comparisonRatePoints.map((p) => p.hourlyRate)).toEqual(
      expectedRates,
    );
    // Each point has a finite projected take-home
    for (const p of r.comparisonRatePoints) {
      expect(Number.isFinite(p.projectedTakeHome)).toBe(true);
    }
  });

  it("zero of every off-week category → 52 working weeks (max billable hours)", () => {
    const r = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      vacationWeeks: 0,
      sickWeeks: 0,
      holidayWeeks: 0,
      adminWeeks: 0,
      billableHoursPerWeek: 25,
    });
    expect(r.availableWeeksWorkedPerYear).toBe(52);
    expect(r.availableBillableHoursPerYear).toBe(52 * 25);
    // Recommendation about 0 weeks fires
    expect(
      r.recommendations.some((rec) => rec.includes("0 vacation")),
    ).toBe(true);
  });
});

describe("computeRetainerHourlyRate — recommendations", () => {
  it("> 40 billable hours/week fires the burnout-risk recommendation", () => {
    const r = computeRetainerHourlyRate({
      mode: "reverse",
      desiredTakeHomePerYear: 100_000,
      billableHoursPerWeek: 45,
    });
    expect(
      r.recommendations.some((rec) => rec.includes("> 40 billable")),
    ).toBe(true);
  });

  it("solved hourly rate under $50 fires the rate-floor recommendation", () => {
    // Forward mode at $40/hr — well under the $50 floor
    const r = computeRetainerHourlyRate({
      mode: "forward",
      proposedHourlyRate: 40,
    });
    expect(
      r.recommendations.some((rec) => rec.includes("under $50")),
    ).toBe(true);
  });
});

describe("computeRetainerHourlyRate — validation", () => {
  it("0 billable hours/week throws RangeError (would divide by zero)", () => {
    expect(() =>
      computeRetainerHourlyRate({
        mode: "reverse",
        desiredTakeHomePerYear: 100_000,
        billableHoursPerWeek: 0,
      }),
    ).toThrow(RangeError);
  });

  it("negative target take-home throws RangeError", () => {
    expect(() =>
      computeRetainerHourlyRate({
        mode: "reverse",
        desiredTakeHomePerYear: -10_000,
      }),
    ).toThrow(RangeError);
  });

  it("off-weeks summing > 52 throws RangeError", () => {
    expect(() =>
      computeRetainerHourlyRate({
        mode: "reverse",
        desiredTakeHomePerYear: 100_000,
        vacationWeeks: 20,
        sickWeeks: 15,
        holidayWeeks: 15,
        adminWeeks: 5,
      }),
    ).toThrow(RangeError);
  });

  it('invalid mode (anything other than "reverse" or "forward") throws RangeError', () => {
    expect(() =>
      computeRetainerHourlyRate({
        // @ts-expect-error -- intentional bad input for runtime guard
        mode: "sideways",
        desiredTakeHomePerYear: 100_000,
      }),
    ).toThrow(RangeError);
  });
});
