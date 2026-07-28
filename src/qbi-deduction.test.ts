import { describe, expect, it } from "vitest";

import {
  QBI_PHASEOUT_MFJ,
  QBI_PHASEOUT_SINGLE,
  QBI_RATE,
  QBI_THRESHOLD_2025_MFJ,
  QBI_THRESHOLD_2025_SINGLE,
  QBI_THRESHOLD_2026_SINGLE,
  QBI_THRESHOLD_2026_MFJ,
  QBI_PHASEIN_2026_SINGLE,
  QBI_PHASEIN_2026_MFJ,
  computeQbiDeduction,
} from "./qbi-deduction";

/**
 * Hand-verified reference scenarios (2025 thresholds: single $197,300 /
 * MFJ $394,600; phase-out range single $50,000 / MFJ $100,000).
 *
 *   incomeLimitBase  = max(0, taxableIncomeBeforeQbi − netCapitalGains)
 *   tentative        = 0.20 × min(qbi, incomeLimitBase)
 *   wageLimit        = max(0.50 × w2, 0.25 × w2 + 0.025 × ubia)
 *   excess           = taxableIncomeBeforeQbi − thresholdStart
 */

describe("computeQbiDeduction — below threshold (full 20%)", () => {
  it("qbi $100k, income $150k single → $20,000 (no limit)", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 150_000,
      filingStatus: "single",
    });
    expect(r.tentativeDeduction).toBe(20_000); // 0.20 × min(100k, 150k)
    expect(r.incomeLimitBase).toBe(150_000);
    expect(r.qbiDeduction).toBe(20_000);
    expect(r.appliedLimitation).toBe("none");
    expect(r.effectiveQbiRatePct).toBe(20);
  });

  it("SSTB below the threshold still qualifies fully", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 150_000,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 0,
    });
    // No wage limit and SSTB allowed below the threshold.
    expect(r.qbiDeduction).toBe(20_000);
    expect(r.appliedLimitation).toBe("none");
  });
});

describe("computeQbiDeduction — overall income limit (20% of taxable − capgains)", () => {
  it("qbi $100k but incomeLimitBase $80k → $16,000", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 80_000,
      filingStatus: "single",
    });
    expect(r.incomeLimitBase).toBe(80_000);
    expect(r.tentativeDeduction).toBe(16_000); // 0.20 × min(100k, 80k)
    expect(r.qbiDeduction).toBe(16_000);
    expect(r.appliedLimitation).toBe("none");
  });

  it("netCapitalGains reduces the income-limit base", () => {
    // base = 150k − 80k = 70k; tentative = 0.20 × min(100k, 70k) = 14,000.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 150_000,
      netCapitalGains: 80_000,
      filingStatus: "single",
    });
    expect(r.incomeLimitBase).toBe(70_000);
    expect(r.tentativeDeduction).toBe(14_000);
    expect(r.qbiDeduction).toBe(14_000);
  });
});

describe("computeQbiDeduction — fully above threshold, non-SSTB (wage limit)", () => {
  it("high income, low W-2 wages → limited to 50% of W-2", () => {
    // income 300k single (excess 102,700 >= 50k → full-limit).
    // tentative = 0.20 × 100k = 20,000; wageLimit = max(10k, 5k) = 10,000.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 20_000,
    });
    expect(r.tentativeDeduction).toBe(20_000);
    expect(r.wageAndPropertyLimit).toBe(10_000);
    expect(r.qbiDeduction).toBe(10_000); // min(20k, 10k) = 50% W-2
    expect(r.appliedLimitation).toBe("full-limit");
  });

  it("above threshold with no wages: the computed amount is 0, but §199A(i) floors it at $400", () => {
    // Pre-2026 this returned $0. Pub. L. 119-21 §70105(b)(1) added a $400
    // minimum for an applicable taxpayer (active QBI >= $1,000), so an operator
    // whose wage limit wipes out the deduction still deducts $400.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 0,
      ubia: 0,
    });
    expect(r.wageAndPropertyLimit).toBe(0);
    expect(r.qbiDeduction).toBe(400);
    expect(r.minimumApplied).toBe(true);
    expect(r.appliedLimitation).toBe("section-199a-i-minimum");
  });

  it("passive QBI is NOT an applicable taxpayer — no $400 floor", () => {
    // §199A(i)(2)(A) limits the minimum to ACTIVE qualified trades/businesses.
    // Handing a passive taxpayer $400 would be a deduction they cannot take.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 0,
      ubia: 0,
      activeQbi: false,
    });
    expect(r.qbiDeduction).toBe(0);
    expect(r.minimumApplied).toBe(false);
    expect(r.appliedLimitation).toBe("full-limit");
  });

  it("QBI below the $1,000 active floor gets no minimum either", () => {
    const r = computeQbiDeduction({
      qbi: 900,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 0,
    });
    expect(r.qbiDeduction).toBe(0);
    expect(r.minimumApplied).toBe(false);
  });
});

describe("computeQbiDeduction — fully above threshold, SSTB", () => {
  it("SSTB above the upper threshold → $0", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 50_000, // wages do not save an SSTB above the band
    });
    // NO $400 floor: above the band an SSTB is not a qualified trade or
    // business (§199A(d)(3)), so its income is not QBI and the taxpayer fails
    // the §199A(i)(2)(A) "$1,000 of active QUALIFIED business income" test.
    // Testing the raw input instead would hand $400 to exactly the taxpayer
    // Congress excluded.
    expect(r.qbiDeduction).toBe(0);
    expect(r.minimumApplied).toBe(false);
    expect(r.appliedLimitation).toBe("sstb-phaseout-full");
  });

  it("SSTB above the band with passive QBI stays at $0", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 50_000,
      activeQbi: false,
    });
    expect(r.qbiDeduction).toBe(0);
    expect(r.appliedLimitation).toBe("sstb-phaseout-full");
    expect(r.effectiveQbiRatePct).toBe(0);
  });
});

describe("computeQbiDeduction — phase-in band, non-SSTB", () => {
  it("at the 50% point the wage limit phases in halfway", () => {
    // income 239,250 single → excess 37,500 of the 2026 $75,000 band → pct 0.5.
    // tentative 20k; wageLimit 10k; reduction = (20k − 10k) × 0.5 = 5k.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 239_250,
      filingStatus: "single",
      w2Wages: 20_000,
    });
    expect(r.appliedLimitation).toBe("phase-in");
    expect(r.tentativeDeduction).toBe(20_000);
    expect(r.wageAndPropertyLimit).toBe(10_000);
    expect(r.qbiDeduction).toBe(15_000); // 20k − 5k
  });

  it("phase-in with ample wages leaves the deduction unreduced", () => {
    // income 239,250 → pct 0.5 of the 2026 band; wageLimit huge so fullyLimited = tentative.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 239_250,
      filingStatus: "single",
      w2Wages: 200_000, // 50% = 100k >> tentative 20k
    });
    expect(r.appliedLimitation).toBe("phase-in");
    expect(r.qbiDeduction).toBe(20_000); // no reduction
  });
});

describe("computeQbiDeduction — phase-in band, SSTB (applicable-% simplification)", () => {
  it("at the 50% point applies applicable% 0.5 to qbi/wages/ubia", () => {
    // income 222,300 → pct 0.5 → applicablePct 0.5.
    // reducedQbi 50k; reducedW2 20k; reducedTentative 0.20×50k = 10k;
    // reducedWageLimit max(10k, 5k) = 10k; deduction = min(10k, 10k) = 10k.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 239_250,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 40_000,
    });
    expect(r.appliedLimitation).toBe("phase-in");
    expect(r.qbiDeduction).toBe(10_000);
  });

  it("SSTB inside the band keeps its APPLICABLE% qualified, so the floor can apply", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 239_250,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 0,
    });
    expect(r.qbiDeduction).toBe(400);
    expect(r.minimumApplied).toBe(true);
  });

  it("SSTB phase-in with no wages, PASSIVE → still zero, still labelled phase-in", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 239_250,
      filingStatus: "single",
      isSSTB: true,
      w2Wages: 0,
      activeQbi: false,
    });
    expect(r.appliedLimitation).toBe("phase-in");
    expect(r.qbiDeduction).toBe(0);
  });
});

describe("computeQbiDeduction — MFJ vs single thresholds", () => {
  it("income $300k is BELOW the MFJ threshold → full 20%", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "mfj",
    });
    expect(r.appliedLimitation).toBe("none"); // 300k < the 2026 MFJ threshold 403,500
    expect(r.qbiDeduction).toBe(20_000);
  });

  it("the SAME income $300k is ABOVE the single threshold → limited", () => {
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 0,
    });
    // 300k > the 2026 single band top (201,750 + 75,000 = 276,750), so the wage
    // limit applies in full → computed 0 → then floored at $400 by §199A(i).
    expect(r.appliedLimitation).toBe("section-199a-i-minimum");
    expect(r.qbiDeduction).toBe(400);
  });

  it("the DEFAULTS are the enacted 2026 figures, not the 2025 ones", () => {
    // Pub. L. 119-21 §70105(a) widened the band; Rev. Proc. 2025-32 §3.26
    // publishes the 2026 thresholds. The published phase-in TOPS confirm both:
    //   MFJ    553,500 − 403,500 = 150,000
    //   Single 276,750 − 201,750 =  75,000
    expect(QBI_RATE).toBe(0.2);
    expect(QBI_THRESHOLD_2026_SINGLE).toBe(201_750);
    expect(QBI_THRESHOLD_2026_MFJ).toBe(403_500);
    expect(QBI_PHASEIN_2026_SINGLE).toBe(75_000);
    expect(QBI_PHASEIN_2026_MFJ).toBe(150_000);
    expect(QBI_THRESHOLD_2026_SINGLE + QBI_PHASEIN_2026_SINGLE).toBe(276_750);
    expect(QBI_THRESHOLD_2026_MFJ + QBI_PHASEIN_2026_MFJ).toBe(553_500);
  });

  it("keeps the 2025 figures available, year-stamped, for prior-year modelling", () => {
    expect(QBI_THRESHOLD_2025_SINGLE).toBe(197_300);
    expect(QBI_THRESHOLD_2025_MFJ).toBe(394_600);
    expect(QBI_PHASEOUT_SINGLE).toBe(50_000);
    expect(QBI_PHASEOUT_MFJ).toBe(100_000);
  });

  it("§199A did not sunset — a 2026 taxpayer still gets a deduction", () => {
    // The guard on the whole point of this change: before Pub. L. 119-21
    // §70105(b)(1), §199A(i) read "This section shall not apply to taxable
    // years beginning after December 31, 2025."
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 150_000,
      filingStatus: "single",
    });
    expect(r.qbiDeduction).toBe(20_000);
  });

  it("honors user-overridable thresholdStart / phaseOutRange", () => {
    // Override so income 250k single is BELOW a custom $300k threshold.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 250_000,
      filingStatus: "single",
      thresholdStart: 300_000,
      phaseOutRange: 75_000,
    });
    expect(r.appliedLimitation).toBe("none");
    expect(r.qbiDeduction).toBe(20_000);
  });
});

describe("computeQbiDeduction — wageAndPropertyLimit both branches", () => {
  it("50%-of-W-2 prong wins when there is no property", () => {
    // full-limit; tentative 0.20×300k = 60k; wageLimit max(50k, 25k) = 50k.
    const r = computeQbiDeduction({
      qbi: 300_000,
      taxableIncomeBeforeQbi: 400_000,
      filingStatus: "single",
      w2Wages: 100_000,
      ubia: 0,
    });
    expect(r.wageAndPropertyLimit).toBe(50_000); // 50% × 100k
    expect(r.qbiDeduction).toBe(50_000); // min(60k, 50k)
    expect(r.appliedLimitation).toBe("full-limit");
  });

  it("25%-W-2 + 2.5%-UBIA prong wins with heavy property and light wages", () => {
    // wageLimit = max(5k, 2.5k + 25k = 27.5k) = 27,500.
    const r = computeQbiDeduction({
      qbi: 300_000,
      taxableIncomeBeforeQbi: 400_000,
      filingStatus: "single",
      w2Wages: 10_000,
      ubia: 1_000_000,
    });
    expect(r.wageAndPropertyLimit).toBe(27_500);
    expect(r.qbiDeduction).toBe(27_500); // min(60k, 27.5k)
    expect(r.appliedLimitation).toBe("full-limit");
  });
});

describe("computeQbiDeduction — effective rate + zero QBI", () => {
  it("effectiveQbiRatePct is deduction / qbi × 100", () => {
    // wage-limited to 10k on 100k qbi → 10%.
    const r = computeQbiDeduction({
      qbi: 100_000,
      taxableIncomeBeforeQbi: 300_000,
      filingStatus: "single",
      w2Wages: 20_000,
    });
    expect(r.effectiveQbiRatePct).toBe(10);
  });

  it("zero QBI → zero deduction and 0% effective rate (no divide-by-zero)", () => {
    const r = computeQbiDeduction({
      qbi: 0,
      taxableIncomeBeforeQbi: 50_000,
      filingStatus: "single",
    });
    expect(r.qbiDeduction).toBe(0);
    expect(r.effectiveQbiRatePct).toBe(0);
  });
});

describe("computeQbiDeduction — validation", () => {
  it("throws RangeError on negative money inputs", () => {
    expect(() =>
      computeQbiDeduction({ qbi: -1, taxableIncomeBeforeQbi: 100_000, filingStatus: "single" }),
    ).toThrow(RangeError);
    expect(() =>
      computeQbiDeduction({
        qbi: 100_000,
        taxableIncomeBeforeQbi: 100_000,
        netCapitalGains: -5,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
    expect(() =>
      computeQbiDeduction({
        qbi: 100_000,
        taxableIncomeBeforeQbi: 100_000,
        w2Wages: -1,
        filingStatus: "single",
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a non-positive phaseOutRange", () => {
    expect(() =>
      computeQbiDeduction({
        qbi: 100_000,
        taxableIncomeBeforeQbi: 250_000,
        filingStatus: "single",
        phaseOutRange: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite input", () => {
    expect(() =>
      computeQbiDeduction({
        qbi: Number.NaN,
        taxableIncomeBeforeQbi: 100_000,
        filingStatus: "single",
      }),
    ).toThrow(TypeError);
    expect(() =>
      computeQbiDeduction({
        qbi: 100_000,
        taxableIncomeBeforeQbi: Number.POSITIVE_INFINITY,
        filingStatus: "single",
      }),
    ).toThrow(TypeError);
  });
});
