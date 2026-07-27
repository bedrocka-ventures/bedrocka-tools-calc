/**
 * Contingency fee calculator — net-to-client settlement take-home.
 *
 * Models what a plaintiff actually keeps from a settlement or award after the
 * attorney's contingency fee, case costs, and third-party liens are subtracted.
 * This is a PURE-MATH ESTIMATOR — it arithmetic-walks the user's own numbers; it
 * is NOT legal advice, NOT a quote, and NOT a prediction of what any case will
 * settle for. Every dollar figure and the fee percentage are USER INPUTS.
 *
 * The math, in one line:
 *
 *   net to client = gross recovery − attorney fee − case costs − liens
 *
 * Detail:
 *
 *   1. The fee BASE depends on the retainer's cost-handling. Two conventions:
 *
 *        - Fee on GROSS (costsBeforeFee = false, the common default):
 *            feeBase = grossRecovery
 *          The percentage is taken off the top of the whole recovery, then case
 *          costs are reimbursed separately. This is LESS client-favorable.
 *
 *        - Fee on NET-OF-COSTS (costsBeforeFee = true):
 *            feeBase = grossRecovery − caseCosts
 *          Case costs are removed first, then the percentage is applied to what
 *          remains. This shrinks the base the fee is computed on, so the attorney
 *          fee is lower and the client keeps more. This is MORE client-favorable.
 *
 *      The retainer agreement controls which applies. The same gross recovery,
 *      same percentage, and same costs produce different take-home depending on
 *      this single clause — which is exactly why it is surfaced as a toggle.
 *
 *   2. attorneyFee = feeBase × contingencyPct / 100
 *
 *   3. netToClient = grossRecovery − attorneyFee − caseCosts − liens
 *      Liens (Medicare conditional payments, Medicaid recovery, ERISA-plan
 *      reimbursement, hospital liens, workers'-comp offset) are claims third
 *      parties have on the proceeds. They are NOT floored at zero here: if fee +
 *      costs + liens exceed the recovery the result is negative on purpose, so
 *      the user SEES the shortfall instead of having it silently hidden behind a
 *      reassuring $0. A negative net-to-client is a real and important signal —
 *      it usually means lien negotiation is required before the deal can close.
 *
 *   4. Reporting ratios (both relative to the gross recovery, so they are
 *      directly comparable):
 *        netToClientPct  = netToClient  / grossRecovery × 100
 *        effectiveFeePct = attorneyFee  / grossRecovery × 100
 *      When costs are taken before the fee, the effective fee percentage is
 *      LOWER than the nominal contingency percentage, because the base was
 *      smaller than the gross.
 *
 * On the fee percentage: market contingency rates in personal injury run roughly
 * 33⅓% pre-litigation, 40% post-filing, and 45% post-appeal — but these are
 * market practice, not law. ABA Model Rule 1.5 governs fee REASONABLENESS across
 * jurisdictions and requires a written contingency agreement (Rule 1.5(c)).
 * Several states statutorily CAP the percentage, especially in medical
 * malpractice — e.g. Florida Bar Rule 4-1.5(f)(4)(B) and California Bus. & Prof.
 * Code §6146's sliding schedule. This estimator does NOT enforce any state cap;
 * the contingencyPct is whatever the user enters (bounded 0–50 as a sanity
 * range). Check the relevant state bar's current rules.
 *
 * On taxes (context, not advice): under IRC §104(a)(2), compensation for
 * personal PHYSICAL injuries or physical sickness is generally excluded from
 * gross income — i.e. the recovery is generally tax-free at the federal level.
 * Punitive damages, interest, and non-physical emotional-distress claims are
 * generally taxable. Allocation in the settlement agreement matters. This
 * calculator computes take-home BEFORE any tax analysis and offers no tax
 * advice; consult a CPA or tax attorney on settlement-agreement allocation.
 *
 * Sources (used as dated context, not as legal advice):
 *   - ABA Model Rule 1.5 — Fees (reasonableness + written-agreement requirement):
 *       https://www.americanbar.org/groups/professional_responsibility/publications/model_rules_of_professional_conduct/rule_1_5_fees/
 *   - Rule Regulating the Florida Bar 4-1.5(f)(4)(B) — contingency cap:
 *       https://www-media.floridabar.org/uploads/2023/01/Chapter-4-Rules-of-Professional-Conduct.pdf
 *   - Cal. Bus. & Prof. Code §6146 — California med-mal contingency schedule:
 *       https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=BPC&sectionNum=6146
 *   - IRC §104 — personal-injury settlement tax treatment:
 *       https://www.law.cornell.edu/uscode/text/26/104
 *
 * Disclaimer: this calculator is an educational estimate of settlement take-home
 * after fee, costs, and liens. It is NOT legal advice and does not account for
 * state fee caps, lien-negotiation outcomes, or tax. For advice on a specific
 * matter, consult a licensed attorney in the relevant jurisdiction.
 */

import { assertFinite, assertNonNegative, assertPositive } from "./types";

export interface ContingencyFeeInputs {
  /** Total settlement or award before any deductions. Must be > 0. */
  grossRecovery: number;
  /**
   * Attorney contingency percentage (e.g. 33.33 for one-third). Bounded to
   * 0–50 as a sanity range — not an enforcement of any state cap.
   */
  contingencyPct: number;
  /**
   * Case costs / litigation expenses (filing fees, deposition transcripts,
   * expert witnesses, exhibits, etc.). Reimbursed separately from the fee.
   * Must be >= 0.
   */
  caseCosts: number;
  /**
   * Third-party liens against the proceeds (Medicare conditional payments,
   * Medicaid recovery, ERISA-plan reimbursement, hospital liens, workers'-comp
   * offset, etc.). Must be >= 0.
   */
  liens: number;
  /**
   * How the retainer handles costs relative to the fee. Optional; defaults to
   * false (fee computed on the gross recovery). When true, case costs are
   * removed first and the fee is computed on (grossRecovery − caseCosts) — the
   * more client-favorable convention.
   */
  costsBeforeFee?: boolean;
}

export interface ContingencyFeeResult {
  /** The amount the contingency percentage is applied to. */
  feeBase: number;
  /** Attorney fee = feeBase × contingencyPct / 100. */
  attorneyFee: number;
  /** Case costs (echoed back, rounded). */
  caseCosts: number;
  /** Liens (echoed back, rounded). */
  liens: number;
  /**
   * What the client keeps: grossRecovery − attorneyFee − caseCosts − liens.
   * NOT floored — a negative value is surfaced to flag a shortfall.
   */
  netToClient: number;
  /** netToClient / grossRecovery × 100 (can be negative). */
  netToClientPct: number;
  /** attorneyFee / grossRecovery × 100 (the realized share of the gross). */
  effectiveFeePct: number;
}

const MAX_CONTINGENCY_PCT = 50;

export function computeContingencyFee(inputs: ContingencyFeeInputs): ContingencyFeeResult {
  const { grossRecovery, contingencyPct, caseCosts, liens, costsBeforeFee = false } = inputs;

  // --- Validation --------------------------------------------------------
  assertPositive(grossRecovery, "grossRecovery");

  assertFinite(contingencyPct, "contingencyPct");
  if (contingencyPct < 0 || contingencyPct > MAX_CONTINGENCY_PCT) {
    throw new RangeError(
      `contingencyPct must be between 0 and ${MAX_CONTINGENCY_PCT}; got ${contingencyPct}`,
    );
  }

  assertNonNegative(caseCosts, "caseCosts");
  assertNonNegative(liens, "liens");

  // --- Fee base (the gross-vs-net-of-costs distinction) ------------------
  const feeBase = costsBeforeFee ? grossRecovery - caseCosts : grossRecovery;

  // --- Fee + take-home ---------------------------------------------------
  const attorneyFee = feeBase * (contingencyPct / 100);
  // Deliberately NOT floored at 0: if fee + costs + liens exceed the recovery,
  // the negative net is the signal the user needs to see.
  const netToClient = grossRecovery - attorneyFee - caseCosts - liens;

  const netToClientPct = (netToClient / grossRecovery) * 100;
  const effectiveFeePct = (attorneyFee / grossRecovery) * 100;

  return {
    feeBase: round2(feeBase),
    attorneyFee: round2(attorneyFee),
    caseCosts: round2(caseCosts),
    liens: round2(liens),
    netToClient: round2(netToClient),
    netToClientPct: round2(netToClientPct),
    effectiveFeePct: round2(effectiveFeePct),
  };
}

// ---------- helpers -----------------------------------------------------

/** Round to cents / two decimal places. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
