import { describe, it, expect } from "vitest";
import { computeSbaGuaranteeFee, SBA_7A_FEE_SCHEDULE_2026 } from "./sba-fees";

describe("computeSbaGuaranteeFee — long-term tiered", () => {
  it("$250K 10yr: 2% on $187,500 guaranteed portion = $3,750", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 250_000, termMonths: 120 });
    expect(r.guaranteedPortion).toBe(187_500);
    expect(r.guaranteeFee).toBe(3_750);
    expect(r.effectiveFeeRate).toBeCloseTo(0.02, 6);
    expect(r.appliedTier.term).toBe("long");
  });

  it("$1.5M long-term: $1M at 2% + $500K at 3.05% on guaranteed fractions", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 1_500_000, termMonths: 120 });
    // Tier 1 slice: $1M × 75% × 2%      = $15,000
    // Tier 2 slice: $500K × 75% × 3.05% = $11,437.50
    // Total = $26,437.50
    expect(r.guaranteeFee).toBeCloseTo(26_437.5, 2);
    expect(r.appliedTier.minLoanSize).toBe(1_000_001);
  });

  it("$3M long-term: tier 3 applied", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 3_000_000, termMonths: 120 });
    expect(r.appliedTier.minLoanSize).toBe(2_000_001);
    // Sanity check fee is strictly greater than fee at $2M.
    const r2m = computeSbaGuaranteeFee({ loanAmount: 2_000_000, termMonths: 120 });
    expect(r.guaranteeFee).toBeGreaterThan(r2m.guaranteeFee);
  });

  it("default guaranteePct is 0.75", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 250_000, termMonths: 120 });
    expect(r.guaranteedPortion).toBe(187_500);
  });

  it("custom guaranteePct is respected", () => {
    const r = computeSbaGuaranteeFee({
      loanAmount: 250_000,
      termMonths: 120,
      guaranteePct: 0.85,
    });
    expect(r.guaranteedPortion).toBe(212_500);
    expect(r.guaranteeFee).toBe(4_250);
  });
});

describe("computeSbaGuaranteeFee — short-term", () => {
  it("$500K short-term (6 months): short-term tier applied at 0.25%", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 500_000, termMonths: 6 });
    expect(r.appliedTier.term).toBe("short");
    // $500K × 75% × 0.25% = $937.50
    expect(r.guaranteeFee).toBe(937.5);
    expect(r.effectiveFeeRate).toBe(0.0025);
  });

  it("exactly 12-month term uses short-term tier", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 500_000, termMonths: 12 });
    expect(r.appliedTier.term).toBe("short");
  });

  it("13-month term uses long-term tier", () => {
    const r = computeSbaGuaranteeFee({ loanAmount: 500_000, termMonths: 13 });
    expect(r.appliedTier.term).toBe("long");
  });
});

describe("computeSbaGuaranteeFee — validation", () => {
  it("loan exceeds $5M cap → throws RangeError", () => {
    expect(() =>
      computeSbaGuaranteeFee({ loanAmount: 5_000_001, termMonths: 120 }),
    ).toThrow(RangeError);
  });

  it("negative loanAmount throws RangeError", () => {
    expect(() => computeSbaGuaranteeFee({ loanAmount: -1, termMonths: 120 })).toThrow(
      RangeError,
    );
  });

  it("NaN loanAmount throws TypeError", () => {
    expect(() =>
      computeSbaGuaranteeFee({ loanAmount: Number.NaN, termMonths: 120 }),
    ).toThrow(TypeError);
  });

  it("guaranteePct > 1 throws RangeError", () => {
    expect(() =>
      computeSbaGuaranteeFee({
        loanAmount: 500_000,
        termMonths: 120,
        guaranteePct: 1.5,
      }),
    ).toThrow(RangeError);
  });
});

describe("SBA_7A_FEE_SCHEDULE_2026 — shape", () => {
  it("contains the four documented tiers", () => {
    expect(SBA_7A_FEE_SCHEDULE_2026).toHaveLength(4);
  });

  it("every tier applies to guaranteed-portion", () => {
    for (const tier of SBA_7A_FEE_SCHEDULE_2026) {
      expect(tier.appliesTo).toBe("guaranteed-portion");
    }
  });
});
