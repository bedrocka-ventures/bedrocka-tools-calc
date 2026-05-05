// Source: SBA SOP 50 10 7.1 (effective Oct 1, 2025 — 2026 FY schedule).
// See https://www.sba.gov/document/sop-50-10-lender-development-company-loan-programs
// for the current version. Tiers apply to the SBA-guaranteed portion of the loan
// unless otherwise specified. Update `SBA_7A_FEE_SCHEDULE_2026` whenever SBA
// publishes a new Notice revising the fee schedule.

import { assertNonNegative, assertPositive } from "./types";

export interface SbaGuaranteeFeeTier {
  minLoanSize: number;
  /** `null` = no upper bound. */
  maxLoanSize: number | null;
  /** Decimal form, e.g. 0.035 for 3.5%. */
  feeRate: number;
  appliesTo: "guaranteed-portion";
  /** `short` = term ≤ 12 months. `any` = applies regardless of term. */
  term: "short" | "long" | "any";
}

export const SBA_7A_FEE_SCHEDULE_2026: readonly SbaGuaranteeFeeTier[] = [
  // Short-term loans (term ≤ 12 months): 0.25% on guaranteed portion, any size up to $1M.
  {
    minLoanSize: 0,
    maxLoanSize: 1_000_000,
    feeRate: 0.0025,
    appliesTo: "guaranteed-portion",
    term: "short",
  },
  // Long-term (> 12 months) tiered schedule.
  {
    minLoanSize: 0,
    maxLoanSize: 1_000_000,
    feeRate: 0.02,
    appliesTo: "guaranteed-portion",
    term: "long",
  },
  {
    minLoanSize: 1_000_001,
    maxLoanSize: 2_000_000,
    feeRate: 0.0305,
    appliesTo: "guaranteed-portion",
    term: "long",
  },
  {
    minLoanSize: 2_000_001,
    maxLoanSize: 5_000_000,
    feeRate: 0.0375,
    appliesTo: "guaranteed-portion",
    term: "long",
  },
] as const;

const SBA_7A_MAX_LOAN = 5_000_000;
const DEFAULT_GUARANTEE_PCT = 0.75;

export interface SbaFeeInputs {
  loanAmount: number;
  termMonths: number;
  /** Fraction, e.g. 0.75 = 75%. Defaults to 0.75 (typical SBA 7(a) guarantee). */
  guaranteePct?: number;
}

export interface SbaFeeResult {
  guaranteedPortion: number;
  guaranteeFee: number;
  effectiveFeeRate: number;
  appliedTier: SbaGuaranteeFeeTier;
}

/**
 * Compute the SBA 7(a) up-front guarantee fee for a loan.
 *
 * Short-term (≤12 months) uses a single flat rate on the guaranteed portion.
 * Long-term uses a tiered schedule on total loan amount: the first $1M slice
 * is billed at 2.00%, the $1M–$2M slice at 3.05%, and the $2M–$5M slice at
 * 3.75%. We return the *last* tier actually applied (highest bracket the loan
 * crossed into) as `appliedTier`, which is the most useful piece of context
 * for UI display ("your loan falls in the $2M–$5M bracket").
 */
export function computeSbaGuaranteeFee(inputs: SbaFeeInputs): SbaFeeResult {
  const { loanAmount, termMonths, guaranteePct = DEFAULT_GUARANTEE_PCT } = inputs;
  assertPositive(loanAmount, "loanAmount");
  assertPositive(termMonths, "termMonths");
  assertNonNegative(guaranteePct, "guaranteePct");
  if (guaranteePct > 1) {
    throw new RangeError(`guaranteePct must be a fraction <= 1; got ${guaranteePct}`);
  }

  if (loanAmount > SBA_7A_MAX_LOAN) {
    throw new RangeError(
      `SBA 7(a) max loan size is $${SBA_7A_MAX_LOAN.toLocaleString()}; got ${loanAmount}`,
    );
  }

  const isShortTerm = termMonths <= 12;
  const guaranteedPortion = loanAmount * guaranteePct;

  if (isShortTerm) {
    const tier = SBA_7A_FEE_SCHEDULE_2026.find((t) => t.term === "short");
    if (!tier) {
      throw new Error("No short-term tier configured in SBA_7A_FEE_SCHEDULE_2026");
    }
    const guaranteeFee = guaranteedPortion * tier.feeRate;
    return {
      guaranteedPortion: round2(guaranteedPortion),
      guaranteeFee: round2(guaranteeFee),
      effectiveFeeRate: tier.feeRate,
      appliedTier: tier,
    };
  }

  // Long-term tiered: slice the *total loan amount* across brackets, billing
  // the guaranteed fraction of each slice at that bracket's rate.
  const longTiers = SBA_7A_FEE_SCHEDULE_2026.filter((t) => t.term === "long");

  let totalFee = 0;
  let lastTierApplied: SbaGuaranteeFeeTier | undefined;

  for (const tier of longTiers) {
    if (loanAmount < tier.minLoanSize) continue;
    // Upper edge for this slice: min(loanAmount, tier.max) — if max is null,
    // that tier has no cap.
    const sliceTop = tier.maxLoanSize === null ? loanAmount : Math.min(loanAmount, tier.maxLoanSize);
    const sliceBottom = tier.minLoanSize === 0 ? 0 : tier.minLoanSize - 1;
    const sliceAmount = Math.max(0, sliceTop - sliceBottom);
    if (sliceAmount <= 0) continue;
    const guaranteedSlice = sliceAmount * guaranteePct;
    totalFee += guaranteedSlice * tier.feeRate;
    lastTierApplied = tier;
  }

  if (!lastTierApplied) {
    throw new Error(
      `No long-term tier matched loanAmount=${loanAmount}. Check SBA_7A_FEE_SCHEDULE_2026.`,
    );
  }

  return {
    guaranteedPortion: round2(guaranteedPortion),
    guaranteeFee: round2(totalFee),
    effectiveFeeRate: round6(totalFee / guaranteedPortion),
    appliedTier: lastTierApplied,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}
