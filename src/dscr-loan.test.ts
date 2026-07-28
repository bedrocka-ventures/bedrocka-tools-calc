import { describe, expect, it } from "vitest";

import { computeDSCRLoan } from "./dscr-loan";

const baseInputs = {
  annualNOI: 24_000,
  loanAmount: 200_000,
  annualInterestRatePct: 8,
  amortizationYears: 30,
  dscrFloor: 1.20,
  originationPointsPct: 1.5,
  lenderFees: 1_000,
  expectedHoldYears: 5,
};

describe("computeDSCRLoan — qualification math", () => {
  const result = computeDSCRLoan(baseInputs);

  it("computes annual debt service correctly", () => {
    // $200K @ 8% / 30y → monthly P&I ~$1,467 → annual ~$17,610
    expect(result.annualDebtService).toBeGreaterThan(17_500);
    expect(result.annualDebtService).toBeLessThan(17_700);
  });

  it("DSCR = NOI / debt service", () => {
    // $24,000 / ~$17,610 ≈ 1.36
    expect(result.actualDSCR).toBeGreaterThan(1.30);
    expect(result.actualDSCR).toBeLessThan(1.40);
  });

  it("qualifies at 1.20 floor (1.36 > 1.20)", () => {
    expect(result.qualifies).toBe(true);
  });

  it("DSCR headroom = actual − floor", () => {
    expect(result.dscrHeadroom).toBeGreaterThan(0.10);
    expect(result.dscrHeadroom).toBeLessThan(0.20);
  });
});

describe("computeDSCRLoan — does NOT qualify scenario", () => {
  it("low NOI fails 1.20 floor", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      annualNOI: 18_000, // tight — barely above debt service
    });
    expect(r.qualifies).toBe(false);
    expect(r.dscrHeadroom).toBeLessThan(0);
    expect(r.commentary).toContain("Does NOT qualify");
  });

  it("commentary suggests max loan supportable", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      annualNOI: 18_000,
    });
    expect(r.commentary).toContain("lower the loan amount");
    expect(r.maxLoanAtFloor).toBeLessThan(baseInputs.loanAmount);
  });

  it("under-water at 1.0 DSCR (NOI < debt service)", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      annualNOI: 15_000,
      dscrFloor: 1.0,
    });
    expect(r.qualifies).toBe(false);
    expect(r.actualDSCR).toBeLessThan(1.0);
  });
});

describe("computeDSCRLoan — max loan solver", () => {
  it("solving for max loan at 1.20 floor", () => {
    // NOI $24K at 1.20 floor → max DS = $20K
    // $20K annual debt service @ 8% / 30y → max loan ~$227K
    const r = computeDSCRLoan({
      ...baseInputs,
      loanAmount: 0, // signals "solve for max"
    });
    expect(r.maxLoanAtFloor).toBeGreaterThan(220_000);
    expect(r.maxLoanAtFloor).toBeLessThan(235_000);
    expect(r.commentary).toContain("Solving for max loan");
  });

  it("higher DSCR floor → lower max loan", () => {
    const at1_00 = computeDSCRLoan({
      ...baseInputs,
      loanAmount: 0,
      dscrFloor: 1.0,
    });
    const at1_25 = computeDSCRLoan({
      ...baseInputs,
      loanAmount: 0,
      dscrFloor: 1.25,
    });
    expect(at1_25.maxLoanAtFloor).toBeLessThan(at1_00.maxLoanAtFloor);
  });

  it("higher interest rate → lower max loan (smaller debt-service capacity)", () => {
    const at7 = computeDSCRLoan({
      ...baseInputs,
      loanAmount: 0,
      annualInterestRatePct: 7,
    });
    const at9 = computeDSCRLoan({
      ...baseInputs,
      loanAmount: 0,
      annualInterestRatePct: 9,
    });
    expect(at9.maxLoanAtFloor).toBeLessThan(at7.maxLoanAtFloor);
  });
});

describe("computeDSCRLoan — true APR over hold period", () => {
  it("true APR exceeds nominal rate when origination points present", () => {
    const r = computeDSCRLoan(baseInputs);
    expect(r.trueAPROverHoldPct).toBeGreaterThan(baseInputs.annualInterestRatePct);
  });

  it("longer hold period reduces true APR (points amortize over more years)", () => {
    const short = computeDSCRLoan({ ...baseInputs, expectedHoldYears: 3 });
    const long = computeDSCRLoan({ ...baseInputs, expectedHoldYears: 10 });
    expect(long.trueAPROverHoldPct).toBeLessThan(short.trueAPROverHoldPct);
  });

  it("zero points + zero fees → true APR = nominal rate", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      originationPointsPct: 0,
      lenderFees: 0,
    });
    expect(r.trueAPROverHoldPct).toBeCloseTo(baseInputs.annualInterestRatePct, 1);
  });
});

describe("computeDSCRLoan — prepayment penalty math", () => {
  it("standard 5-4-3-2-1 prepay schedule with year-1 exit", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      prepayPenaltySchedulePct: [5, 4, 3, 2, 1],
      anticipatedExitYear: 1,
    });
    // Year 1 prepay = 5% of outstanding balance (close to original $200K)
    expect(r.prepayPenaltyCost).toBeGreaterThan(9_000);
    expect(r.prepayPenaltyCost).toBeLessThan(10_500);
  });

  it("year-3 exit on 5-4-3-2-1 = 3% of balance", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      prepayPenaltySchedulePct: [5, 4, 3, 2, 1],
      anticipatedExitYear: 3,
    });
    // Year 3 prepay = 3% of balance (~$192K after some paydown)
    // 3% of ~$192K ≈ $5,760
    expect(r.prepayPenaltyCost).toBeGreaterThan(5_500);
    expect(r.prepayPenaltyCost).toBeLessThan(6_000);
  });

  it("exit AFTER prepay schedule expires → zero penalty", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      prepayPenaltySchedulePct: [5, 4, 3, 2, 1],
      anticipatedExitYear: 7,
    });
    expect(r.prepayPenaltyCost).toBe(0);
  });

  it("no prepay schedule → undefined penalty", () => {
    const r = computeDSCRLoan(baseInputs);
    expect(r.prepayPenaltyCost).toBeUndefined();
  });
});

describe("computeDSCRLoan — commentary tier logic", () => {
  it("comfortable headroom → 'qualifies comfortably'", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      annualNOI: 35_000, // high NOI, lots of headroom
    });
    expect(r.commentary).toContain("comfortably");
  });

  it("tight headroom → 'tight' warning", () => {
    const r = computeDSCRLoan({
      ...baseInputs,
      annualNOI: 22_000, // close to floor
    });
    if (r.qualifies) {
      expect(r.commentary).toContain("tight");
    }
  });
});

describe("computeDSCRLoan — input validation", () => {
  it("throws on negative NOI", () => {
    expect(() =>
      computeDSCRLoan({ ...baseInputs, annualNOI: -1 }),
    ).toThrow(RangeError);
  });

  it("throws on DSCR floor outside 0.5-3.0 range", () => {
    expect(() =>
      computeDSCRLoan({ ...baseInputs, dscrFloor: 0.3 }),
    ).toThrow(RangeError);
    expect(() =>
      computeDSCRLoan({ ...baseInputs, dscrFloor: 5 }),
    ).toThrow(RangeError);
  });

  it("throws on zero amortization years", () => {
    expect(() =>
      computeDSCRLoan({ ...baseInputs, amortizationYears: 0 }),
    ).toThrow(RangeError);
  });
});
