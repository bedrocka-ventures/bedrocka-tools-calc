import { describe, expect, it } from "vitest";

import { computeAmortization } from "./amortization";
import { computeSolarFinancing, type SolarFinancingInputs } from "./solar-financing";

/**
 * Hand-verified reference scenario — a realistic, well-shopped 2026 system:
 *   grossCost            = $24,000
 *   totalIncentives      = $4,000   (state/utility — §25D expired, not federal)
 *   annualProductionKwh  = 11,000   (NREL PVWatts-style estimate)
 *   utilityRatePerKwh    = $0.16
 *   utilityEscalationPct = 2.8   degradationPct = 0.5   discountRatePct = 7
 *   projectionYears      = 25
 *   loan                 = 6.5% / 15yr, $0 down
 *   lease                = $90/month, 2.9%/yr escalation
 *
 * Shared savings stream (production × degradation, rate × escalation):
 *   savings_1 = 11,000 × 1      × 0.16 × 1      = 1,760.00
 *   savings_2 = 11,000 × 0.995  × 0.16 × 1.028  = 1,800.2336
 *   ...
 *   Σ savings over 25 yr (undiscounted)         = 58,479.06
 *
 * Loan: financed = 24,000 − 4,000 − 0 = 20,000 at 6.5%/15yr (12 pmts/yr)
 *   → monthly = $174.22 (computeAmortization rounds scheduledPayment to cents)
 *   → annual  = 174.22 × 12 = $2,090.64
 *
 * NPV (discounted at 7%):
 *   CASH  : upfront 20,000;  npv = −20,000 + Σ savings_t/1.07^t            =  5,231.47
 *   LOAN  : down 0;          npv = −0 + Σ (savings_t − loanPmt_t)/1.07^t   =  6,190.10
 *   LEASE : upfront 0; NO incentives; npv = Σ (savings_t − leasePmt_t)/... =  8,808.13
 *
 * year1NetCashFlow:
 *   cash  = 1,760.00            loan = 1,760 − 2,090.64 = −330.64
 *   lease = 1,760 − (90×12)     = 1,760 − 1,080 = 680.00
 *
 * In THIS scenario the loan rate (6.5%) sits below the discount rate (7%), so
 * financing beats paying cash on NPV, and the cheap, zero-upfront lease beats
 * both — bestNpvOption = "Lease / PPA". (The "loan lower than cash by interest"
 * relationship is exercised in its own high-rate scenario below.)
 */

const REF: SolarFinancingInputs = {
  grossCost: 24_000,
  totalIncentives: 4_000,
  annualProductionKwh: 11_000,
  utilityRatePerKwh: 0.16,
  utilityEscalationPct: 2.8,
  degradationPct: 0.5,
  discountRatePct: 7,
  projectionYears: 25,
  loanRatePct: 6.5,
  loanTermYears: 15,
  loanDownPayment: 0,
  leaseMonthlyPayment: 90,
  leaseEscalationPct: 2.9,
};

describe("computeSolarFinancing — reference scenario ($24k / $4k / 11,000 kWh / $0.16)", () => {
  const r = computeSolarFinancing(REF);
  const cash = r.options.find((o) => o.option === "Cash Purchase")!;
  const loan = r.options.find((o) => o.option === "Solar Loan")!;
  const lease = r.options.find((o) => o.option === "Lease / PPA")!;

  it("returns exactly three options in Cash → Loan → Lease/PPA order", () => {
    expect(r.options).toHaveLength(3);
    expect(r.options.map((o) => o.option)).toEqual([
      "Cash Purchase",
      "Solar Loan",
      "Lease / PPA",
    ]);
  });

  it("year-1 annual savings = production × rate", () => {
    expect(r.annualSavingsYear1).toBe(1_760); // 11,000 × 0.16
  });

  it("the shared 25-yr savings stream sums (undiscounted) the same for every option", () => {
    expect(cash.totalSavings25yr).toBe(58_479.06);
    expect(loan.totalSavings25yr).toBe(58_479.06);
    expect(lease.totalSavings25yr).toBe(58_479.06);
  });

  it("CASH: upfront is net of incentives and NPV hand-checks", () => {
    expect(cash.upfrontCost).toBe(20_000); // 24,000 − 4,000
    expect(cash.totalOutlay25yr).toBe(20_000); // cash pays nothing after upfront
    expect(cash.year1NetCashFlow).toBe(1_760); // no payment, full savings
    expect(cash.npv).toBe(5_231.47);
  });

  it("LOAN: monthly payment is cross-checked against computeAmortization", () => {
    const amort = computeAmortization({
      principal: 20_000, // gross − incentives − down
      annualRatePct: 6.5,
      termYears: 15,
      paymentsPerYear: 12,
    });
    // computeAmortization rounds scheduledPayment to cents — the comparator
    // uses that rounded monthly figure, so every downstream number ties to it.
    expect(amort.scheduledPayment).toBe(174.22);

    // year-1 loan net = savings_1 − annual loan payment (12 × monthly)
    const expectedYear1 = 1_760 - amort.scheduledPayment * 12;
    expect(loan.year1NetCashFlow).toBeCloseTo(expectedYear1, 2); // ≈ −330.64
    expect(loan.year1NetCashFlow).toBe(-330.64);

    // total outlay = $0 down + 15 yr of annual loan payments
    expect(loan.totalOutlay25yr).toBeCloseTo(amort.scheduledPayment * 12 * 15, 1);
    expect(loan.totalOutlay25yr).toBe(31_359.6);
    expect(loan.upfrontCost).toBe(0);
    expect(loan.npv).toBe(6_190.1);
  });

  it("LEASE/PPA: zero upfront, captures NO incentives, escalating payment", () => {
    expect(lease.upfrontCost).toBe(0);
    expect(lease.year1NetCashFlow).toBe(680); // 1,760 − (90 × 12)
    // 25 yr of escalating $90/mo payments, no incentive offset
    expect(lease.totalOutlay25yr).toBe(38_863.08);
    expect(lease.npv).toBe(8_808.13);
  });

  it("bestNpvOption is the highest-NPV option (Lease/PPA here)", () => {
    expect(r.bestNpvOption).toBe("Lease / PPA");
    const maxNpv = Math.max(...r.options.map((o) => o.npv));
    expect(lease.npv).toBe(maxNpv);
  });
});

describe("computeSolarFinancing — loan NPV lower than cash by the cost of interest", () => {
  // High loan rate (12%) above a low discount rate (4%) makes the interest
  // drag dominate — financing is now strictly worse than paying cash.
  const r = computeSolarFinancing({
    ...REF,
    discountRatePct: 4,
    loanRatePct: 12,
  });
  const cash = r.options.find((o) => o.option === "Cash Purchase")!;
  const loan = r.options.find((o) => o.option === "Solar Loan")!;

  it("loan NPV is lower than cash NPV when the loan rate exceeds the discount rate", () => {
    expect(cash.npv).toBe(14_908.2);
    expect(loan.npv).toBe(2_883.24);
    expect(loan.npv).toBeLessThan(cash.npv);
  });

  it("cash wins the comparison in the high-loan-rate scenario", () => {
    expect(r.bestNpvOption).toBe("Cash Purchase");
  });
});

describe("computeSolarFinancing — incentive capture asymmetry", () => {
  it("incentives reduce the cash & loan upfront but never the lease/PPA path", () => {
    const withIncentive = computeSolarFinancing({ ...REF, totalIncentives: 4_000 });
    const without = computeSolarFinancing({ ...REF, totalIncentives: 0 });

    const cashWith = withIncentive.options.find((o) => o.option === "Cash Purchase")!;
    const cashWithout = without.options.find((o) => o.option === "Cash Purchase")!;
    const leaseWith = withIncentive.options.find((o) => o.option === "Lease / PPA")!;
    const leaseWithout = without.options.find((o) => o.option === "Lease / PPA")!;

    // Cash upfront drops by exactly the incentive amount.
    expect(cashWithout.upfrontCost).toBe(24_000);
    expect(cashWith.upfrontCost).toBe(20_000);
    expect(cashWith.npv).toBeGreaterThan(cashWithout.npv);

    // Lease/PPA is completely unaffected by incentives — third party owns it.
    expect(leaseWith.npv).toBe(leaseWithout.npv);
    expect(leaseWith.totalOutlay25yr).toBe(leaseWithout.totalOutlay25yr);
  });

  it("incentives reduce the loan financed amount, raising its NPV", () => {
    const withIncentive = computeSolarFinancing({ ...REF, totalIncentives: 4_000 });
    const without = computeSolarFinancing({ ...REF, totalIncentives: 0 });
    const loanWith = withIncentive.options.find((o) => o.option === "Solar Loan")!;
    const loanWithout = without.options.find((o) => o.option === "Solar Loan")!;
    // Smaller financed amount → smaller payments → higher net NPV.
    expect(loanWith.npv).toBeGreaterThan(loanWithout.npv);
    expect(loanWith.totalOutlay25yr).toBeLessThan(loanWithout.totalOutlay25yr);
  });
});

describe("computeSolarFinancing — loan down-payment effect", () => {
  it("a down payment shifts upfront cost onto the loan path and lowers payments", () => {
    const noDown = computeSolarFinancing({ ...REF, loanDownPayment: 0 });
    const withDown = computeSolarFinancing({ ...REF, loanDownPayment: 5_000 });

    const loanNoDown = noDown.options.find((o) => o.option === "Solar Loan")!;
    const loanWithDown = withDown.options.find((o) => o.option === "Solar Loan")!;

    expect(loanNoDown.upfrontCost).toBe(0);
    expect(loanWithDown.upfrontCost).toBe(5_000);

    // financed = 20,000 − 5,000 = 15,000 → smaller monthly → smaller year-1 outflow
    expect(loanWithDown.year1NetCashFlow).toBeGreaterThan(loanNoDown.year1NetCashFlow);

    // NPV hand-checked (rounded monthly): 6,190.10 (no down) vs 5,949.89 (5k down)
    expect(loanNoDown.npv).toBe(6_190.1);
    expect(loanWithDown.npv).toBe(5_949.89);
  });

  it("when down payment + incentives cover gross cost, the loan carries no payments", () => {
    // gross 24,000, incentives 4,000, down 20,000 → financed 0 → all-cash-like loan
    const r = computeSolarFinancing({ ...REF, loanDownPayment: 20_000 });
    const loan = r.options.find((o) => o.option === "Solar Loan")!;
    expect(loan.totalOutlay25yr).toBe(20_000); // only the down payment
    expect(loan.year1NetCashFlow).toBe(1_760); // full savings, no loan payment
  });
});

describe("computeSolarFinancing — lease/PPA escalation", () => {
  it("zero lease escalation keeps the payment flat across the horizon", () => {
    const flat = computeSolarFinancing({ ...REF, leaseEscalationPct: 0 });
    const lease = flat.options.find((o) => o.option === "Lease / PPA")!;
    // 25 flat years × $90 × 12 = $27,000 total outlay (no escalation)
    expect(lease.totalOutlay25yr).toBe(27_000);
    // year-1 net unchanged (escalation only affects year 2+)
    expect(lease.year1NetCashFlow).toBe(680);
  });

  it("a higher lease escalation increases total outlay and lowers NPV", () => {
    const low = computeSolarFinancing({ ...REF, leaseEscalationPct: 0 });
    const high = computeSolarFinancing({ ...REF, leaseEscalationPct: 5 });
    const leaseLow = low.options.find((o) => o.option === "Lease / PPA")!;
    const leaseHigh = high.options.find((o) => o.option === "Lease / PPA")!;
    expect(leaseHigh.totalOutlay25yr).toBeGreaterThan(leaseLow.totalOutlay25yr);
    expect(leaseHigh.npv).toBeLessThan(leaseLow.npv);
  });
});

describe("computeSolarFinancing — defaults", () => {
  it("omitting optional rates uses the documented defaults", () => {
    const explicit = computeSolarFinancing({
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      utilityEscalationPct: 2.8,
      degradationPct: 0.5,
      discountRatePct: 7,
      projectionYears: 25,
      loanRatePct: 6.5,
      loanTermYears: 15,
      loanDownPayment: 0,
      leaseMonthlyPayment: 90,
      leaseEscalationPct: 2.9,
    });
    const withDefaults = computeSolarFinancing({
      grossCost: 24_000,
      totalIncentives: 4_000,
      annualProductionKwh: 11_000,
      utilityRatePerKwh: 0.16,
      loanRatePct: 6.5,
      loanTermYears: 15,
      leaseMonthlyPayment: 90,
    });
    expect(withDefaults).toEqual(explicit);
  });
});

describe("computeSolarFinancing — validation", () => {
  it("throws RangeError on a non-positive gross cost", () => {
    expect(() => computeSolarFinancing({ ...REF, grossCost: 0 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, grossCost: -1 })).toThrow(RangeError);
  });

  it("throws RangeError on negative incentives", () => {
    expect(() => computeSolarFinancing({ ...REF, totalIncentives: -100 })).toThrow(RangeError);
  });

  it("throws RangeError on non-positive production or utility rate", () => {
    expect(() => computeSolarFinancing({ ...REF, annualProductionKwh: 0 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, utilityRatePerKwh: 0 })).toThrow(RangeError);
  });

  it("throws RangeError when projectionYears is out of [1, 40] or non-integer", () => {
    expect(() => computeSolarFinancing({ ...REF, projectionYears: 0 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, projectionYears: 41 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, projectionYears: 12.5 })).toThrow(RangeError);
  });

  it("throws RangeError when loan rate or term is out of range", () => {
    expect(() => computeSolarFinancing({ ...REF, loanRatePct: -1 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, loanRatePct: 21 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, loanTermYears: 0 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, loanTermYears: 31 })).toThrow(RangeError);
    expect(() => computeSolarFinancing({ ...REF, loanTermYears: 5.5 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() => computeSolarFinancing({ ...REF, grossCost: Number.NaN })).toThrow(TypeError);
    expect(() =>
      computeSolarFinancing({ ...REF, discountRatePct: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });
});
