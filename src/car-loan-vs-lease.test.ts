import { describe, expect, it } from "vitest";

import { computeLoanVsLease } from "./car-loan-vs-lease";

/**
 * Hand-verified reference scenario — a 36-month comparison window pitting a
 * 60-month purchase loan against a 36-month lease on the SAME $40,000 vehicle.
 *
 * LOAN side:
 *   principal        = 40,000 − 4,000 down = 36,000
 *   rate             = 6% APR → monthly r = 0.06/12 = 0.005, n = 60
 *   monthly payment  = 36,000 × [r(1+r)^60] / [(1+r)^60 − 1] = 695.98 (round2)
 *   payments made    = 695.98 × 36                           = 25,055.28
 *   balance @ mo 36  = 15,703.32  (remaining principal after 36 of 60 payments)
 *   equity @ end     = resale 27,000 − balance 15,703.32     = 11,296.68
 *   total paid       = down 4,000 + payments 25,055.28       = 29,055.28
 *   net cost         = down 4,000 + payments 25,055.28 − equity 11,296.68
 *                    = 17,758.60
 *
 * LEASE side:
 *   total / net cost = down 2,000 + 450 × 36 + disposition 395
 *                    = 2,000 + 16,200 + 395 = 18,595.00
 *   equity @ end     = 0 (you return the car)
 *
 * → loan net 17,758.60  <  lease net 18,595.00  → LOAN cheaper by 836.40.
 */
const REFERENCE = {
  vehiclePrice: 40_000,
  comparisonMonths: 36,
  loanDownPayment: 4_000,
  loanAnnualRatePct: 6,
  loanTermMonths: 60,
  estimatedResaleValue: 27_000,
  leaseDownPayment: 2_000,
  leaseMonthlyPayment: 450,
  leaseTermMonths: 36,
  leaseDispositionFee: 395,
} as const;

describe("computeLoanVsLease — hand-verified 36-mo loan-vs-lease scenario", () => {
  const r = computeLoanVsLease(REFERENCE);

  it("loan monthly payment amortizes $36,000 @ 6%/60mo to $695.98", () => {
    expect(r.loan.monthlyPayment).toBe(695.98);
  });

  it("loan total paid over window = down + payments made = $29,055.28", () => {
    // 4,000 + 695.98 × 36 = 4,000 + 25,055.28
    expect(r.loan.totalPaidOverTerm).toBe(29_055.28);
  });

  it("loan equity at end = resale − remaining balance = $11,296.68", () => {
    // 27,000 − 15,703.32 (remaining principal at month 36)
    expect(r.loan.equityAtEnd).toBe(11_296.68);
  });

  it("loan net cost = down + payments − equity = $17,758.60", () => {
    expect(r.loan.netCost).toBe(17_758.6);
  });

  it("lease total paid = down + 450×36 + disposition = $18,595.00", () => {
    expect(r.lease.totalPaidOverTerm).toBe(18_595);
  });

  it("lease builds no equity and lease net cost = lease total paid", () => {
    expect(r.lease.equityAtEnd).toBe(0);
    expect(r.lease.netCost).toBe(18_595);
  });

  it("loan is the cheaper option at this resale value", () => {
    expect(r.cheaperOption).toBe("loan");
  });

  it("net difference is the cent-exact gap = $836.40", () => {
    // 18,595.00 − 17,758.60
    expect(r.netDifference).toBe(836.4);
  });

  it("recommendation states the math but issues no blanket buy/lease mandate", () => {
    expect(r.recommendation).toContain("$836");
    expect(r.recommendation).toContain("NOT a blanket recommendation");
    expect(r.recommendation.toLowerCase()).toContain("equity");
  });
});

describe("computeLoanVsLease — cheaper-option flips on resale value", () => {
  // Same deal, but a weak resale market: resale 20,000 instead of 27,000.
  //   loan equity = 20,000 − 15,703.32 = 4,296.68
  //   loan net    = 4,000 + 25,055.28 − 4,296.68 = 24,758.60
  //   lease net   = 18,595.00 (unchanged)
  // → lease now cheaper by 24,758.60 − 18,595.00 = 6,163.60.
  const lowResale = computeLoanVsLease({ ...REFERENCE, estimatedResaleValue: 20_000 });

  it("high resale (27k) → loan cheaper", () => {
    expect(computeLoanVsLease(REFERENCE).cheaperOption).toBe("loan");
  });

  it("low resale (20k) → lease cheaper (the equity collapse flips it)", () => {
    expect(lowResale.cheaperOption).toBe("lease");
  });

  it("low-resale loan equity and net cost recompute correctly", () => {
    expect(lowResale.loan.equityAtEnd).toBe(4_296.68);
    expect(lowResale.loan.netCost).toBe(24_758.6);
    expect(lowResale.netDifference).toBe(6_163.6); // 24,758.60 − 18,595.00
  });
});

describe("computeLoanVsLease — window shorter than lease term skips disposition", () => {
  // comparisonMonths 24 < leaseTermMonths 36 → no disposition fee, 24 payments.
  //   lease total = 2,000 + 450 × 24 + 0 = 12,800.00
  const r = computeLoanVsLease({ ...REFERENCE, comparisonMonths: 24 });

  it("lease total excludes the disposition fee when the window ends mid-lease", () => {
    expect(r.lease.totalPaidOverTerm).toBe(12_800);
    expect(r.lease.netCost).toBe(12_800);
  });
});

describe("computeLoanVsLease — payments stop after loan payoff", () => {
  // 36-mo loan, but a 48-mo comparison window: payments cap at 36, balance → 0,
  // so loan equity = full resale value.
  //   principal 30,000 − 3,000 = 27,000 @ 5%/36mo → monthly 809.21
  //   payments made = 809.21 × 36 = 29,131.56  (NOT × 48)
  //   total paid    = 3,000 + 29,131.56 = 32,131.56
  //   equity        = resale 12,000 − balance 0 = 12,000
  //   net cost      = 3,000 + 29,131.56 − 12,000 = 20,131.56
  const r = computeLoanVsLease({
    vehiclePrice: 30_000,
    comparisonMonths: 48,
    loanDownPayment: 3_000,
    loanAnnualRatePct: 5,
    loanTermMonths: 36,
    estimatedResaleValue: 12_000,
    leaseDownPayment: 2_000,
    leaseMonthlyPayment: 400,
    leaseTermMonths: 36,
    leaseDispositionFee: 350,
  });

  it("loan payments cap at the loan term, not the comparison window", () => {
    expect(r.loan.monthlyPayment).toBe(809.21);
    expect(r.loan.totalPaidOverTerm).toBe(32_131.56); // 3,000 + 809.21 × 36
  });

  it("a paid-off loan's equity equals the full resale value (balance 0)", () => {
    expect(r.loan.equityAtEnd).toBe(12_000);
    expect(r.loan.netCost).toBe(20_131.56);
  });
});

describe("computeLoanVsLease — validation", () => {
  it("throws RangeError on non-positive vehiclePrice", () => {
    expect(() => computeLoanVsLease({ ...REFERENCE, vehiclePrice: 0 })).toThrow(RangeError);
  });

  it("throws RangeError on a non-integer comparisonMonths", () => {
    expect(() => computeLoanVsLease({ ...REFERENCE, comparisonMonths: 36.5 })).toThrow(RangeError);
  });

  it("throws RangeError when the down payment is not less than the price", () => {
    // Nothing to finance — loan principal would be <= 0.
    expect(() => computeLoanVsLease({ ...REFERENCE, loanDownPayment: 40_000 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite rate", () => {
    expect(() => computeLoanVsLease({ ...REFERENCE, loanAnnualRatePct: NaN })).toThrow(TypeError);
  });

  it("throws RangeError on a negative resale value", () => {
    expect(() => computeLoanVsLease({ ...REFERENCE, estimatedResaleValue: -1 })).toThrow(
      RangeError,
    );
  });
});
