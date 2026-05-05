import { describe, it, expect } from "vitest";
import {
  computeRdCredit,
  ASC_STARTUP_RATE,
  ASC_INCREMENTAL_RATE,
  PAYROLL_TAX_CREDIT_CAP_2026,
  QSB_GROSS_RECEIPTS_LIMIT,
} from "./rd-tax-credit";

describe("computeRdCredit — ASC method selection", () => {
  it("startup with $1M QRE and no prior history → 6% × $1M = $60,000", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 0,
      electPayrollTaxCredit: false,
    });
    expect(r.ascMethod).toBe("startup-6pct");
    expect(r.ascCreditAmount).toBe(60_000);
    expect(r.baseAmount).toBe(0);
  });

  it("4-year company $2M current, $1.5M avg prior 3 → $175,000 incremental credit", () => {
    // base = 50% × 1.5M = 750,000
    // incremental = 2M − 750K = 1.25M
    // credit = 14% × 1.25M = 175,000
    const r = computeRdCredit({
      currentYearQres: 2_000_000,
      yearMinus1Qres: 1_500_000,
      yearMinus2Qres: 1_500_000,
      yearMinus3Qres: 1_500_000,
      currentYearGrossReceipts: 10_000_000,
      yearsWithGrossReceiptsAboveZero: 4,
      electPayrollTaxCredit: false,
    });
    expect(r.ascMethod).toBe("incremental-14pct");
    expect(r.baseAmount).toBe(750_000);
    expect(r.ascCreditAmount).toBe(175_000);
  });

  it("uses constants exactly — startup rate is 6%, incremental rate is 14%", () => {
    expect(ASC_STARTUP_RATE).toBe(0.06);
    expect(ASC_INCREMENTAL_RATE).toBe(0.14);
  });
});

describe("computeRdCredit — payroll-tax election application", () => {
  it("eligible startup, $5M QRE, 6% formula → $300K credit, all to payroll tax (under cap)", () => {
    const r = computeRdCredit({
      currentYearQres: 5_000_000,
      currentYearGrossReceipts: 4_000_000,
      yearsWithGrossReceiptsAboveZero: 2,
      electPayrollTaxCredit: true,
    });
    expect(r.ascMethod).toBe("startup-6pct");
    expect(r.ascCreditAmount).toBe(300_000);
    expect(r.payrollTaxElectionEligible).toBe(true);
    expect(r.payrollTaxCreditApplied).toBe(300_000);
    expect(r.remainingCreditAgainstIncomeTax).toBe(0);
  });

  it("eligible startup, $10M QRE → $600K credit; $500K payroll, $100K income", () => {
    const r = computeRdCredit({
      currentYearQres: 10_000_000,
      currentYearGrossReceipts: 4_500_000,
      yearsWithGrossReceiptsAboveZero: 3,
      electPayrollTaxCredit: true,
    });
    expect(r.ascCreditAmount).toBe(600_000);
    expect(r.payrollTaxElectionEligible).toBe(true);
    expect(r.payrollTaxCreditApplied).toBe(500_000);
    expect(r.remainingCreditAgainstIncomeTax).toBe(100_000);
    expect(r.payrollTaxCap).toBe(PAYROLL_TAX_CREDIT_CAP_2026);
  });

  it("election = false: $300K credit, all to income tax (no cap applied)", () => {
    const r = computeRdCredit({
      currentYearQres: 5_000_000,
      currentYearGrossReceipts: 4_000_000,
      yearsWithGrossReceiptsAboveZero: 2,
      electPayrollTaxCredit: false,
    });
    expect(r.ascCreditAmount).toBe(300_000);
    expect(r.payrollTaxElectionEligible).toBe(true); // still eligible
    expect(r.payrollTaxCreditApplied).toBe(0); // but didn't elect
    expect(r.remainingCreditAgainstIncomeTax).toBe(300_000);
  });
});

describe("computeRdCredit — QSB eligibility", () => {
  it("$4M gross receipts, 3 years old → eligible", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 4_000_000,
      yearsWithGrossReceiptsAboveZero: 3,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(true);
    expect(r.payrollTaxCreditCap).toBe(500_000);
    expect(r.payrollTaxElectionEligibilityReason).toContain("Eligible");
  });

  it("$6M gross receipts, 2 years old → NOT eligible (over $5M)", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 6_000_000,
      yearsWithGrossReceiptsAboveZero: 2,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(false);
    expect(r.payrollTaxCreditCap).toBe(0);
    expect(r.payrollTaxElectionEligibilityReason).toContain("$5M");
    expect(r.payrollTaxCreditApplied).toBe(0);
    expect(r.remainingCreditAgainstIncomeTax).toBe(60_000);
  });

  it("5 prior years of receipts, $2M current → NOT eligible (too old)", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 2_000_000,
      yearsWithGrossReceiptsAboveZero: 5,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(false);
    expect(r.payrollTaxCreditCap).toBe(0);
    expect(r.payrollTaxElectionEligibilityReason).toContain("4");
  });

  it("$0 gross receipts but 6 prior years → NOT eligible (older)", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 6,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(false);
    expect(r.payrollTaxCreditCap).toBe(0);
  });

  it("exactly $5M gross receipts → NOT eligible (limit is strict <$5M)", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: QSB_GROSS_RECEIPTS_LIMIT,
      yearsWithGrossReceiptsAboveZero: 2,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(false);
  });

  it("exactly 4 prior years of receipts → eligible (boundary)", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      currentYearGrossReceipts: 4_000_000,
      yearsWithGrossReceiptsAboveZero: 4,
      electPayrollTaxCredit: true,
    });
    expect(r.payrollTaxElectionEligible).toBe(true);
  });
});

describe("computeRdCredit — edge cases", () => {
  it("current QRE below incremental base → credit floors at 0", () => {
    // base = 50% × 2M = 1M; current = 500K; would-be incremental = -500K
    const r = computeRdCredit({
      currentYearQres: 500_000,
      yearMinus1Qres: 2_000_000,
      yearMinus2Qres: 2_000_000,
      yearMinus3Qres: 2_000_000,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 0,
      electPayrollTaxCredit: false,
    });
    expect(r.ascMethod).toBe("incremental-14pct");
    expect(r.baseAmount).toBe(1_000_000);
    expect(r.ascCreditAmount).toBe(0);
  });

  it("$0 current QRE → credit = 0", () => {
    const r = computeRdCredit({
      currentYearQres: 0,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 0,
      electPayrollTaxCredit: true,
    });
    expect(r.ascCreditAmount).toBe(0);
    expect(r.payrollTaxCreditApplied).toBe(0);
    expect(r.remainingCreditAgainstIncomeTax).toBe(0);
  });

  it("partial prior history (only y-1 known) uses incremental method with year-2/3 = 0", () => {
    // average across 3 years = 600K / 3 = 200K
    // base = 50% × 200K = 100K
    // incremental = 1M − 100K = 900K
    // credit = 14% × 900K = 126,000
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      yearMinus1Qres: 600_000,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 0,
      electPayrollTaxCredit: false,
    });
    expect(r.ascMethod).toBe("incremental-14pct");
    expect(r.baseAmount).toBe(100_000);
    expect(r.ascCreditAmount).toBe(126_000);
  });

  it("all prior years explicitly 0 → uses startup formula", () => {
    const r = computeRdCredit({
      currentYearQres: 1_000_000,
      yearMinus1Qres: 0,
      yearMinus2Qres: 0,
      yearMinus3Qres: 0,
      currentYearGrossReceipts: 0,
      yearsWithGrossReceiptsAboveZero: 0,
      electPayrollTaxCredit: false,
    });
    expect(r.ascMethod).toBe("startup-6pct");
    expect(r.ascCreditAmount).toBe(60_000);
  });
});

describe("computeRdCredit — validation", () => {
  it("negative currentYearQres throws RangeError", () => {
    expect(() =>
      computeRdCredit({
        currentYearQres: -1,
        currentYearGrossReceipts: 0,
        yearsWithGrossReceiptsAboveZero: 0,
        electPayrollTaxCredit: false,
      }),
    ).toThrow(RangeError);
  });

  it("yearsWithGrossReceiptsAboveZero > 100 throws RangeError", () => {
    expect(() =>
      computeRdCredit({
        currentYearQres: 100_000,
        currentYearGrossReceipts: 0,
        yearsWithGrossReceiptsAboveZero: 200,
        electPayrollTaxCredit: false,
      }),
    ).toThrow(RangeError);
  });

  it("NaN currentYearQres throws TypeError", () => {
    expect(() =>
      computeRdCredit({
        currentYearQres: Number.NaN,
        currentYearGrossReceipts: 0,
        yearsWithGrossReceiptsAboveZero: 0,
        electPayrollTaxCredit: false,
      }),
    ).toThrow(TypeError);
  });

  it("negative gross receipts throws RangeError", () => {
    expect(() =>
      computeRdCredit({
        currentYearQres: 100_000,
        currentYearGrossReceipts: -100,
        yearsWithGrossReceiptsAboveZero: 0,
        electPayrollTaxCredit: false,
      }),
    ).toThrow(RangeError);
  });
});

describe("computeRdCredit — worked example from page", () => {
  it("3-year-old startup, $3M current QRE, no prior history → $180K, all to payroll", () => {
    const r = computeRdCredit({
      currentYearQres: 3_000_000,
      currentYearGrossReceipts: 1_500_000,
      yearsWithGrossReceiptsAboveZero: 3,
      electPayrollTaxCredit: true,
    });
    expect(r.ascMethod).toBe("startup-6pct");
    expect(r.ascCreditAmount).toBe(180_000);
    expect(r.payrollTaxElectionEligible).toBe(true);
    expect(r.payrollTaxCreditApplied).toBe(180_000);
    expect(r.remainingCreditAgainstIncomeTax).toBe(0);
    expect(r.taxYear).toBe(2026);
  });
});
