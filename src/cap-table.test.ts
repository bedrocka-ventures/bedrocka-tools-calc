import { describe, it, expect } from "vitest";
import { computeCapTable } from "./cap-table";

describe("computeCapTable — founders only", () => {
  it("two founders 50/50 split, no pool, no SAFE, no priced → each 50% (founders sum 100%)", () => {
    // The calc takes the AGGREGATE founder share count; per-founder split is
    // a UI cosmetic concern. With 10M shares, no pool, no SAFE, no priced
    // round, founders own 100%.
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 0,
      safeAmount: 0,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 0,
      pricedRoundPreMoneyValuation: 0,
    });
    expect(r.preSafe.foundersPercent).toBeCloseTo(100, 2);
    expect(r.preSafe.optionPoolPercent).toBeCloseTo(0, 2);
    expect(r.preSafe.totalShares).toBe(10_000_000);
    expect(r.founderOwnershipInitial).toBeCloseTo(100, 2);
    expect(r.founderOwnershipPostPricedRound).toBeCloseTo(100, 2);
    expect(r.founderDilutionTotal).toBeCloseTo(0, 2);
  });

  it("founders + 10% post-money option pool only → founders 90%, pool 10%", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 0,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 0,
      pricedRoundPreMoneyValuation: 0,
    });
    // With 10% pool and 10M founders: pool = 10M × 0.1/0.9 = 1,111,111.
    // Total = 11,111,111. Founders' share = 10M / 11.111M = 90%.
    expect(r.preSafe.foundersPercent).toBeCloseTo(90, 2);
    expect(r.preSafe.optionPoolPercent).toBeCloseTo(10, 2);
    expect(r.preSafe.optionPool).toBeCloseTo(1_111_111.11, 0);
    expect(r.founderOwnershipInitial).toBeCloseTo(90, 2);
  });
});

describe("computeCapTable — SAFE conversion mechanics", () => {
  it("$1M SAFE @ $10M cap on a 10M-founder + 10% pool base → cap-price wins, ~10% pre-priced", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 0,
      safeMfn: false,
      // Need a priced round to trigger conversion
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // cap-price = 10M / 11,111,111 = $0.90/share
    expect(r.safeConversionPricePerShare).toBeCloseTo(0.9, 2);
    // SAFE shares = $1M / $0.90 ≈ 1,111,111
    expect(r.safeConvertedShares).toBeCloseTo(1_111_111.11, 0);
  });

  it("standard YC-default scenario: full waterfall, founders dilute as expected", () => {
    // 10M founder shares, 10% pool, $1M SAFE @ $10M cap, 20% discount,
    // $5M raise at $20M pre-money.
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 20,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // Pre-SAFE: 10M founders + 1.111M pool = 11.111M total
    expect(r.preSafe.totalShares).toBeCloseTo(11_111_111.11, 0);
    // cap-price = 10M / 11.111M = $0.90 (lower than discount-price of $1.44)
    expect(r.safeConversionPricePerShare).toBeCloseTo(0.9, 2);
    // SAFE shares = $1M / $0.90 = 1,111,111
    expect(r.safeConvertedShares).toBeCloseTo(1_111_111.11, 0);
    // Post-SAFE total = 12,222,222
    expect(r.postSafe.totalShares).toBeCloseTo(12_222_222.22, 0);
    // Priced-round price = $20M / 12.222M ≈ $1.6364
    expect(r.pricedRoundPricePerShare).toBeCloseTo(1.6364, 3);
    // Priced shares = $5M / $1.6364 ≈ 3,055,556
    expect(r.postPricedRound.pricedRoundShares).toBeCloseTo(3_055_555.56, 0);
    // Post-priced total ≈ 15,277,778
    expect(r.postPricedRound.totalShares).toBeCloseTo(15_277_777.78, 0);
    // Founder ownership: 10M / 15.278M ≈ 65.45%
    expect(r.founderOwnershipPostPricedRound).toBeCloseTo(65.45, 1);
    // Founder dilution from initial (90%) to post-priced (65.45%) ≈ 24.55pp
    expect(r.founderDilutionTotal).toBeCloseTo(24.55, 1);
    // Post-money valuation
    expect(r.pricedRoundPostMoneyValuation).toBeCloseTo(25_000_000, 0);
  });

  it("SAFE cap LOWER than priced round (no discount) → cap-price wins", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 5_000_000, // very low cap
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // cap-price = 5M / 11.111M = $0.45/share
    // discount-price = priced-price = 20M / 11.111M = $1.80
    // min = $0.45 (cap wins big)
    expect(r.safeConversionPricePerShare).toBeCloseTo(0.45, 2);
    // SAFE shares = $1M / $0.45 ≈ 2,222,222 — a much bigger stake
    expect(r.safeConvertedShares).toBeCloseTo(2_222_222.22, 0);
  });

  it("SAFE cap HIGHER than priced round → discount-price wins", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 100_000_000, // way above priced pre-money
      safeDiscountPct: 20,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // cap-price = 100M / 11.111M = $9.00 (very high)
    // discount-price = priced-price × 0.8 = $1.80 × 0.8 = $1.44
    // min = $1.44 — discount wins
    expect(r.safeConversionPricePerShare).toBeCloseTo(1.44, 2);
  });

  it("SAFE cap == priced pre-money + no discount → SAFE converts at the priced price", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 0, // no pool to keep numbers crisp
      safeAmount: 1_000_000,
      safeValuationCap: 20_000_000,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // pre-SAFE total = 10M (no pool)
    // cap-price = 20M / 10M = $2.00
    // discount-price = priced-price = 20M / 10M = $2.00
    // SAFE converts at exactly $2.00 (no benefit, no penalty)
    expect(r.safeConversionPricePerShare).toBeCloseTo(2.0, 2);
    // After SAFE converts (500k shares at $2), priced price recomputes:
    // pre-priced = 10M + 500k = 10.5M; priced-price = 20M / 10.5M ≈ $1.905
    // The SAFE got the "old" $2 conversion which was based on pre-SAFE — this
    // is the standard non-iterative post-money convention.
  });

  it("SAFE with no cap (Infinity) + 20% discount → discount-price wins", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 0,
      safeAmount: 1_000_000,
      safeValuationCap: Infinity, // uncapped
      safeDiscountPct: 20,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // discount-price = $2.00 × 0.8 = $1.60
    expect(r.safeConversionPricePerShare).toBeCloseTo(1.6, 2);
    // SAFE shares = $1M / $1.60 = 625,000
    expect(r.safeConvertedShares).toBeCloseTo(625_000, 0);
  });
});

describe("computeCapTable — priced round mechanics", () => {
  it("$50M pre + $10M raise → $60M post-money, investors get 16.67%", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 0,
      safeAmount: 0,
      safeValuationCap: 0,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 10_000_000,
      pricedRoundPreMoneyValuation: 50_000_000,
    });
    expect(r.pricedRoundPostMoneyValuation).toBeCloseTo(60_000_000, 0);
    // priced-round investors own amount/post-money = 10/60 = 16.67%
    expect(r.postPricedRound.pricedRoundPercent).toBeCloseTo(16.67, 1);
  });

  it("founder dilution math: $1M SAFE + $10M raise compounds dilution", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 10_000_000,
      pricedRoundPreMoneyValuation: 30_000_000,
    });
    // Founder dilution from initial (90% post-pool) to post-priced should be
    // somewhere in the 25-40% range — material but not catastrophic.
    expect(r.founderDilutionTotal).toBeGreaterThan(20);
    expect(r.founderDilutionTotal).toBeLessThan(45);
    expect(r.founderOwnershipPostPricedRound).toBeLessThan(
      r.founderOwnershipInitial,
    );
  });
});

describe("computeCapTable — option pool refresh", () => {
  it("10% post-money pool target on 10M founder shares → derived pool ≈ 1.111M", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 0,
      safeValuationCap: 0,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 0,
      pricedRoundPreMoneyValuation: 0,
    });
    // pool = founders × target / (1 − target) = 10M × 0.1 / 0.9 ≈ 1.111M
    expect(r.preSafe.optionPool).toBeCloseTo(1_111_111.11, 0);
    expect(r.preSafe.totalShares).toBeCloseTo(11_111_111.11, 0);
  });

  it("multi-founder aggregate: 4 founders 25% each → still treated as 100% founders pre-pool", () => {
    // The math takes aggregate founder shares; UI handles per-founder splits.
    // With 0 pool: 4 founders sharing 10M means each owns 25% — but the calc
    // sees founders as a single block. Verify the block math still reads as
    // 100% pre-investment.
    const r = computeCapTable({
      totalFounderShares: 10_000_000, // 2.5M each in UI
      optionPoolPostRoundPct: 0,
      safeAmount: 0,
      safeValuationCap: 0,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    // Without pool/SAFE, 10M founders + (5/20.833M priced shares) →
    // priced-price = $20M / 10M = $2.00; priced shares = 2.5M.
    // Founders post-priced: 10M / 12.5M = 80% (each founder = 20%).
    expect(r.founderOwnershipPostPricedRound).toBeCloseTo(80, 1);
  });
});

describe("computeCapTable — validation", () => {
  it("negative founder shares throws RangeError", () => {
    expect(() =>
      computeCapTable({
        totalFounderShares: -100,
        optionPoolPostRoundPct: 0,
        safeAmount: 0,
        safeValuationCap: 0,
        safeDiscountPct: 0,
        safeMfn: false,
        pricedRoundAmount: 0,
        pricedRoundPreMoneyValuation: 0,
      }),
    ).toThrow(RangeError);
  });

  it("option pool % > 100 throws RangeError", () => {
    expect(() =>
      computeCapTable({
        totalFounderShares: 10_000_000,
        optionPoolPostRoundPct: 150,
        safeAmount: 0,
        safeValuationCap: 0,
        safeDiscountPct: 0,
        safeMfn: false,
        pricedRoundAmount: 0,
        pricedRoundPreMoneyValuation: 0,
      }),
    ).toThrow(RangeError);
  });

  it("NaN founder shares throws TypeError", () => {
    expect(() =>
      computeCapTable({
        totalFounderShares: Number.NaN,
        optionPoolPostRoundPct: 0,
        safeAmount: 0,
        safeValuationCap: 0,
        safeDiscountPct: 0,
        safeMfn: false,
        pricedRoundAmount: 0,
        pricedRoundPreMoneyValuation: 0,
      }),
    ).toThrow(TypeError);
  });

  it("SAFE discount > 100% throws RangeError", () => {
    expect(() =>
      computeCapTable({
        totalFounderShares: 10_000_000,
        optionPoolPostRoundPct: 0,
        safeAmount: 1_000_000,
        safeValuationCap: 10_000_000,
        safeDiscountPct: 150,
        safeMfn: false,
        pricedRoundAmount: 0,
        pricedRoundPreMoneyValuation: 0,
      }),
    ).toThrow(RangeError);
  });
});

describe("computeCapTable — edge cases", () => {
  it("SAFE amount > pre-money valuation still computes (rare but valid)", () => {
    // E.g. someone takes a $5M SAFE on a $10M cap before doing a $3M priced
    // at $8M pre. The calculator should not throw — the math just produces
    // an unusual cap table.
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 5_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 20,
      safeMfn: false,
      pricedRoundAmount: 3_000_000,
      pricedRoundPreMoneyValuation: 8_000_000,
    });
    // Should succeed with a defined post-priced cap table
    expect(r.postPricedRound.totalShares).toBeGreaterThan(0);
    expect(Number.isFinite(r.founderOwnershipPostPricedRound)).toBe(true);
    // Founders should be heavily diluted in this scenario
    expect(r.founderOwnershipPostPricedRound).toBeLessThan(50);
  });

  it("no SAFE → postSafe equals preSafe", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 0,
      safeValuationCap: 0,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    expect(r.postSafe.totalShares).toBe(r.preSafe.totalShares);
    expect(r.safeConvertedShares).toBeNull();
  });

  it("no priced round → postPricedRound equals postSafe", () => {
    const r = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 0,
      safeValuationCap: 0,
      safeDiscountPct: 0,
      safeMfn: false,
      pricedRoundAmount: 0,
      pricedRoundPreMoneyValuation: 0,
    });
    expect(r.postPricedRound.totalShares).toBe(r.postSafe.totalShares);
    expect(r.postPricedRound.pricedRoundShares).toBeNull();
  });

  it("MFN flag is accepted but doesn't affect math (v1 records only)", () => {
    const a = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 20,
      safeMfn: false,
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    const b = computeCapTable({
      totalFounderShares: 10_000_000,
      optionPoolPostRoundPct: 10,
      safeAmount: 1_000_000,
      safeValuationCap: 10_000_000,
      safeDiscountPct: 20,
      safeMfn: true, // only diff
      pricedRoundAmount: 5_000_000,
      pricedRoundPreMoneyValuation: 20_000_000,
    });
    expect(a.founderOwnershipPostPricedRound).toBeCloseTo(
      b.founderOwnershipPostPricedRound,
      6,
    );
  });
});
