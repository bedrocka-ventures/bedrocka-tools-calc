/**
 * Backdoor Roth pro-rata calculator — IRC §408(d)(2) aggregation split.
 *
 * Models the taxable vs. non-taxable split of a Roth conversion when you hold
 * any pre-tax IRA money. This is the calculation that makes or breaks a
 * "backdoor Roth": a non-deductible contribution followed by a conversion is
 * only tax-free if your total pre-tax IRA balance is zero. The moment you have
 * a traditional, SEP, or SIMPLE IRA with pre-tax dollars, the pro-rata rule
 * under IRC §408(d)(2) treats EVERY traditional-type IRA dollar — pre-tax and
 * after-tax basis combined — as a single aggregated pool, and any conversion
 * pulls proportionally from that mix. This is a PURE-MATH estimator: it
 * computes the split from the inputs alone. It is not tax advice and not a
 * Form 8606 filing.
 *
 * The math, in one line:
 *
 *   taxable portion = conversionAmount × (1 − afterTaxBasis / totalIraPool)
 *
 * Detail:
 *
 *   1. Aggregate the pool (IRC §408(d)(2) — all traditional + SEP + SIMPLE
 *      IRAs count as one bucket; Roth IRAs and 401(k)s do not):
 *        totalIraPool = preTaxBalance + afterTaxBasis
 *
 *   2. The non-taxable fraction is your after-tax basis as a share of the pool
 *      — this is the only part of a conversion the IRS lets you pull out
 *      tax-free, because you already paid tax on it:
 *        nonTaxableFraction = afterTaxBasis / totalIraPool
 *
 *   3. Apply that fraction to the conversion:
 *        nonTaxablePortion = conversionAmount × nonTaxableFraction
 *        taxablePortion    = conversionAmount − nonTaxablePortion
 *      You owe ordinary income tax on the taxable portion.
 *
 *   4. Basis that wasn't used in this conversion carries forward to next
 *      year's Form 8606 (Line 14 → next year's Line 2):
 *        carryForwardBasis = max(0, afterTaxBasis − nonTaxablePortion)
 *
 *   5. The "taint" comparison shows what the same conversion would cost if you
 *      first rolled all pre-tax IRA money into a 401(k) (the standard
 *      workaround). With the pre-tax balance gone, only the conversion ABOVE
 *      your basis is taxable — for a clean backdoor Roth where the conversion
 *      is ≤ basis, that is ≈ $0:
 *        taxableIfPreTaxRolledOut = max(0, conversionAmount − afterTaxBasis)
 *
 * Relationship to Form 8606: this mirrors Form 8606 Part I/II, simplified. It
 * uses your stated pre-tax balance + after-tax basis as the pro-rata pool. The
 * official form computes the pool from the December 31 value of all
 * traditional/SEP/SIMPLE IRAs PLUS current-year conversions and distributions,
 * and nets out current-year non-deductible contributions through a specific
 * line ordering. For the common backdoor-Roth case the two methods agree; in
 * years with mid-year distributions or recharacterizations the official form
 * is authoritative.
 *
 * On SIMPLE IRAs: a SIMPLE IRA balance is aggregated into the pool only after
 * the account has been open for two years (before that it is in a separate
 * status). Treat its balance as part of `preTaxBalance` only once the two-year
 * clock has run.
 *
 * Sources (used as dated context, not as a filing):
 *   - IRC §408(d)(2) — pro-rata aggregation rule for IRA distributions:
 *       https://www.law.cornell.edu/uscode/text/26/408
 *   - IRC §408A — Roth IRAs:
 *       https://www.law.cornell.edu/uscode/text/26/408A
 *   - IRS Form 8606 Instructions — Nondeductible IRAs:
 *       https://www.irs.gov/instructions/i8606
 *   - IRS Publication 590-A — Contributions to IRAs:
 *       https://www.irs.gov/publications/p590a
 *   - IRS Notice 2014-54 — after-tax amounts in 401(k) distributions:
 *       https://www.irs.gov/pub/irs-drop/n-14-54.pdf
 *
 * Disclaimer: this calculator is an estimator, not tax advice. Consult a CPA
 * or Enrolled Agent before executing any IRA conversion.
 */

import { assertNonNegative, assertPositive } from "./types";

export interface BackdoorRothInputs {
  /**
   * Total pre-tax balance across ALL traditional + SEP + SIMPLE IRAs as of
   * December 31. Must be >= 0. (SIMPLE IRA balances count only after the
   * account's two-year clock has run.)
   */
  preTaxBalance: number;
  /**
   * After-tax (non-deductible) basis: Form 8606 Line 14 carry-forward plus
   * this year's non-deductible contribution. Must be >= 0.
   */
  afterTaxBasis: number;
  /** Amount you intend to convert to Roth this year. Must be > 0. */
  conversionAmount: number;
}

export interface BackdoorRothResult {
  /** Aggregated pro-rata pool: preTaxBalance + afterTaxBasis. */
  totalIraPool: number;
  /** Non-taxable share of the pool, as a percent (afterTaxBasis / pool × 100). */
  nonTaxableFractionPct: number;
  /** Dollars of the conversion that come out tax-free. */
  nonTaxablePortion: number;
  /** Dollars of the conversion taxed as ordinary income. */
  taxablePortion: number;
  /** Taxable portion as a percent of the conversion (taxable / conversion × 100). */
  taxablePct: number;
  /** Basis surviving into next year's Form 8606 (max(0, basis − nonTaxablePortion)). */
  carryForwardBasis: number;
  /**
   * "Taint" comparison: taxable dollars if you first rolled all pre-tax IRA
   * money into a 401(k). Only the conversion above basis is taxable; ≈ 0 for a
   * clean backdoor where conversionAmount ≤ afterTaxBasis.
   */
  taxableIfPreTaxRolledOut: number;
}

export function computeBackdoorRothProRata(inputs: BackdoorRothInputs): BackdoorRothResult {
  const { preTaxBalance, afterTaxBasis, conversionAmount } = inputs;

  // --- Validation --------------------------------------------------------
  assertNonNegative(preTaxBalance, "preTaxBalance");
  assertNonNegative(afterTaxBasis, "afterTaxBasis");
  assertPositive(conversionAmount, "conversionAmount");

  const totalIraPool = preTaxBalance + afterTaxBasis;

  if (totalIraPool <= 0) {
    throw new RangeError(
      `totalIraPool (preTaxBalance + afterTaxBasis) must be > 0 to convert; got ${totalIraPool}`,
    );
  }

  if (conversionAmount > totalIraPool) {
    throw new RangeError(
      `conversionAmount (${conversionAmount}) cannot exceed the total IRA pool (${totalIraPool}); ` +
        "you cannot convert more than the aggregated balance.",
    );
  }

  // --- Pro-rata split (IRC §408(d)(2), Form 8606 method) -----------------
  const nonTaxableFraction = afterTaxBasis / totalIraPool;
  const nonTaxablePortion = conversionAmount * nonTaxableFraction;
  const taxablePortion = conversionAmount - nonTaxablePortion;

  const nonTaxableFractionPct = nonTaxableFraction * 100;
  const taxablePct = (taxablePortion / conversionAmount) * 100;

  // Basis not consumed by this conversion carries to next year's Form 8606.
  const carryForwardBasis = Math.max(0, afterTaxBasis - nonTaxablePortion);

  // After rolling all pre-tax to a 401(k), only conversion above basis is taxed.
  const taxableIfPreTaxRolledOut = Math.max(0, conversionAmount - afterTaxBasis);

  return {
    totalIraPool: round2(totalIraPool),
    nonTaxableFractionPct: round2(nonTaxableFractionPct),
    nonTaxablePortion: round2(nonTaxablePortion),
    taxablePortion: round2(taxablePortion),
    taxablePct: round2(taxablePct),
    carryForwardBasis: round2(carryForwardBasis),
    taxableIfPreTaxRolledOut: round2(taxableIfPreTaxRolledOut),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents (2 dp). */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
