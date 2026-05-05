import { describe, it, expect } from "vitest";
import {
  computeDscr,
  computeMortgagePayment,
  DSCR_QUALIFYING_THRESHOLD,
} from "./dscr";

describe("computeDscr — simple mode (textbook)", () => {
  it("NOI $120K / debt service $96K → DSCR 1.25, tier 'qualifying'", () => {
    const r = computeDscr({ noi: 120_000, annualDebtService: 96_000 });
    expect(r.dscr).toBeCloseTo(1.25, 4);
    expect(r.tier).toBe("qualifying");
    expect(r.noi).toBe(120_000);
    expect(r.annualDebtService).toBe(96_000);
    expect(r.monthlyDebtService).toBeCloseTo(8_000, 2);
    expect(r.effectiveGrossIncome).toBeNull();
    expect(r.qualifyingThreshold).toBe(DSCR_QUALIFYING_THRESHOLD);
  });

  it("excellent tier at DSCR ≥ 1.40 (NOI $140K / debt $100K → 1.40)", () => {
    const r = computeDscr({ noi: 140_000, annualDebtService: 100_000 });
    expect(r.dscr).toBeCloseTo(1.4, 4);
    expect(r.tier).toBe("excellent");
  });

  it("excellent tier at DSCR 1.50 (NOI $150K / debt $100K)", () => {
    const r = computeDscr({ noi: 150_000, annualDebtService: 100_000 });
    expect(r.dscr).toBeCloseTo(1.5, 4);
    expect(r.tier).toBe("excellent");
  });

  it("marginal tier at DSCR 1.10 (NOI $110K / debt $100K)", () => {
    const r = computeDscr({ noi: 110_000, annualDebtService: 100_000 });
    expect(r.dscr).toBeCloseTo(1.1, 4);
    expect(r.tier).toBe("marginal");
  });

  it("non-qualifying tier at DSCR 0.80 (NOI $80K / debt $100K)", () => {
    const r = computeDscr({ noi: 80_000, annualDebtService: 100_000 });
    expect(r.dscr).toBeCloseTo(0.8, 4);
    expect(r.tier).toBe("non-qualifying");
  });

  it("negative tier when NOI is negative (NOI -$5K / debt $50K)", () => {
    const r = computeDscr({ noi: -5_000, annualDebtService: 50_000 });
    expect(r.tier).toBe("negative");
    expect(r.dscr).toBeCloseTo(-0.1, 4);
    expect(r.surplusOrShortfall).toBe(-55_000);
  });

  it("SBA 504 boundary: DSCR exactly 1.25 → qualifying", () => {
    // SBA 504 program requires 1.25 DSCR per SBA SOP 50 10 6 §504.
    const r = computeDscr({ noi: 125_000, annualDebtService: 100_000 });
    expect(r.dscr).toBeCloseTo(1.25, 4);
    expect(r.tier).toBe("qualifying");
  });
});

describe("computeDscr — surplus / shortfall", () => {
  it("surplus = NOI − debt service ($120K NOI − $96K debt = $24K cushion)", () => {
    const r = computeDscr({ noi: 120_000, annualDebtService: 96_000 });
    expect(r.surplusOrShortfall).toBe(24_000);
  });

  it("shortfall when NOI < debt service ($80K − $96K = −$16K deficit)", () => {
    const r = computeDscr({ noi: 80_000, annualDebtService: 96_000 });
    expect(r.surplusOrShortfall).toBe(-16_000);
    expect(r.tier).toBe("non-qualifying");
  });
});

describe("computeDscr — edge cases", () => {
  it("NOI = 0 with debt service > 0 → DSCR = 0, tier = 'non-qualifying'", () => {
    const r = computeDscr({ noi: 0, annualDebtService: 50_000 });
    expect(r.dscr).toBe(0);
    expect(r.tier).toBe("non-qualifying");
    expect(r.surplusOrShortfall).toBe(-50_000);
  });

  it("zero debt service → DSCR = Infinity, tier = 'excellent'", () => {
    const r = computeDscr({ noi: 100_000, annualDebtService: 0 });
    expect(r.dscr).toBe(Infinity);
    expect(r.tier).toBe("excellent");
    expect(r.monthlyDebtService).toBe(0);
  });

  it("NOI = 0 AND debt service = 0 → tier 'non-qualifying' (degenerate)", () => {
    const r = computeDscr({ noi: 0, annualDebtService: 0 });
    expect(r.tier).toBe("non-qualifying");
    expect(r.dscr).toBe(0);
  });
});

describe("computeDscr — detailed mode (derivation)", () => {
  it("derives NOI and debt service from full detailed input set", () => {
    // $200K gross rent, 5% vacancy, $10K other income, $80K opex,
    // $1M loan @ 7% / 30y.
    //   EGI = 200K × 0.95 + 10K = 200K
    //   NOI = 200K − 80K = 120K
    //   Monthly P&I @ 7% on $1M / 30y ≈ $6,653.02
    //   Annual debt service ≈ $79,836.27
    //   DSCR ≈ 120,000 / 79,836 ≈ 1.503
    const r = computeDscr({
      grossRentalIncome: 200_000,
      vacancyRate: 0.05,
      otherIncome: 10_000,
      operatingExpenses: 80_000,
      loanAmount: 1_000_000,
      interestRate: 7,
      loanTermYears: 30,
    });
    expect(r.effectiveGrossIncome).toBeCloseTo(200_000, 2);
    expect(r.noi).toBeCloseTo(120_000, 2);
    expect(r.monthlyDebtService).toBeCloseTo(6_653.02, 0);
    expect(r.annualDebtService).toBeCloseTo(79_836.27, 0);
    expect(r.dscr).toBeCloseTo(1.503, 2);
    expect(r.tier).toBe("excellent");
  });

  it("vacancy rate impact: 0% vs 10% on the same gross rent", () => {
    const baseInputs = {
      grossRentalIncome: 200_000,
      otherIncome: 0,
      operatingExpenses: 80_000,
      loanAmount: 1_000_000,
      interestRate: 7,
      loanTermYears: 30,
    } as const;
    const at0 = computeDscr({ ...baseInputs, vacancyRate: 0 });
    const at10 = computeDscr({ ...baseInputs, vacancyRate: 0.1 });
    // 10% vacancy strips $20K of EGI → strips $20K of NOI.
    expect((at0.noi - at10.noi)).toBeCloseTo(20_000, 2);
    expect(at0.dscr).toBeGreaterThan(at10.dscr);
  });

  it("operating expense ratio test (40% of EGI is typical stabilized multifamily)", () => {
    // EGI = 200K, opex = 80K (40% ratio). Verify NOI flow-through.
    const r = computeDscr({
      grossRentalIncome: 200_000,
      vacancyRate: 0,
      operatingExpenses: 80_000,
      loanAmount: 1_000_000,
      interestRate: 7,
      loanTermYears: 30,
    });
    expect(r.effectiveGrossIncome).toBe(200_000);
    expect(r.noi).toBe(120_000);
    // Opex ratio = 80K / 200K = 0.40 — within typical 35-50% band for stabilized garden multifamily.
    const opexRatio = 80_000 / (r.effectiveGrossIncome ?? 1);
    expect(opexRatio).toBeCloseTo(0.4, 2);
  });

  it("mortgage derivation matches business-loan math: $500K @ 7% / 30y ≈ $3,327/mo", () => {
    // Cross-check against the standard formula used by the business-loan calculator.
    const monthly = computeMortgagePayment(500_000, 7, 30);
    expect(monthly).toBeCloseTo(3_327, 0);
  });
});

describe("computeDscr — validation", () => {
  it("simple mode accepts negative NOI (returns 'negative' tier)", () => {
    const r = computeDscr({ noi: -10_000, annualDebtService: 50_000 });
    expect(r.tier).toBe("negative");
  });

  it("NaN NOI throws TypeError", () => {
    expect(() =>
      computeDscr({ noi: Number.NaN, annualDebtService: 50_000 }),
    ).toThrow(TypeError);
  });

  it("vacancy rate > 1 throws RangeError", () => {
    expect(() =>
      computeDscr({
        grossRentalIncome: 200_000,
        vacancyRate: 1.5,
        operatingExpenses: 80_000,
        loanAmount: 1_000_000,
        interestRate: 7,
        loanTermYears: 30,
      }),
    ).toThrow(RangeError);
  });

  it("loan term 0 throws RangeError", () => {
    expect(() =>
      computeDscr({
        grossRentalIncome: 200_000,
        vacancyRate: 0.05,
        operatingExpenses: 80_000,
        loanAmount: 1_000_000,
        interestRate: 7,
        loanTermYears: 0,
      }),
    ).toThrow(RangeError);
  });

  it("interest rate > 50 throws RangeError", () => {
    expect(() =>
      computeDscr({
        grossRentalIncome: 200_000,
        vacancyRate: 0.05,
        operatingExpenses: 80_000,
        loanAmount: 1_000_000,
        interestRate: 75,
        loanTermYears: 30,
      }),
    ).toThrow(RangeError);
  });

  it("negative loan amount throws RangeError", () => {
    expect(() =>
      computeDscr({
        grossRentalIncome: 200_000,
        vacancyRate: 0.05,
        operatingExpenses: 80_000,
        loanAmount: -1_000_000,
        interestRate: 7,
        loanTermYears: 30,
      }),
    ).toThrow(RangeError);
  });
});
