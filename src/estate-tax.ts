/**
 * Federal Estate Tax calculator with TCJA sunset toggle.
 *
 * The Tax Cuts and Jobs Act of 2017 (TCJA) roughly doubled the federal estate
 * tax exemption. Under IRC §2010(c)(3)(C), the TCJA increase sunsets on
 * December 31, 2025. Unless Congress acts, the per-person exemption reverts
 * to pre-2017 law (indexed from 2010) on January 1, 2026.
 *
 * This module exposes both exemption schedules so callers can show the
 * side-by-side "2025 law vs. 2026 law" comparison that is the #1 estate
 * planning question of 2026.
 *
 * Primary sources:
 * - IRS Rev. Proc. 2024-40 — 2025 inflation adjustments (exemption $13,990,000
 *   per person):
 *   https://www.irs.gov/pub/irs-drop/rp-24-40.pdf
 * - IRS Notice 2023-75 — 2024 exemption transition ($13,610,000 per person):
 *   https://www.irs.gov/pub/irs-irb/irb23-51.pdf
 * - IRC §2001 — imposition of estate tax:
 *   https://www.law.cornell.edu/uscode/text/26/2001
 * - IRC §2010 — unified credit against estate tax (sunset language at §2010(c)(3)(C)):
 *   https://www.law.cornell.edu/uscode/text/26/2010
 * - IRC §2502 — rate of gift tax (unified rate schedule shared with estate tax):
 *   https://www.law.cornell.edu/uscode/text/26/2502
 * - IRS Estate Tax general reference:
 *   https://www.irs.gov/businesses/small-businesses-self-employed/estate-tax
 *
 * IMPORTANT — THE SUNSET DID NOT HAPPEN (corrected 2026-07-28).
 * An earlier version of this module modelled a TCJA sunset to ~$7M as the live
 * 2026 scenario, on the then-accurate note that the bill was "advancing in
 * Congress." **It was enacted.** Public Law 119-21, signed 2025-07-04, amended
 * IRC §2010(c)(3) to set the 2026 basic exclusion at $15,000,000, indexed
 * thereafter (IRS Rev. Proc. 2025-32; IRS estate-tax filing-threshold table).
 * The sunset branch is retained ONLY as a labelled counterfactual for reviewing
 * gifts planned under it — it is not current law and must never be presented as
 * such. Caught by an automated review of the published module (CodeRabbit, on
 * bedrocka-tools-calc#3) and verified against irs.gov before this correction.
 *
 * The lesson worth keeping: a "monitor its status" comment is not a control.
 * Any constant that depends on pending legislation needs a dated re-check, or
 * it silently becomes wrong on a live YMYL page.
 *
 * Not legal or tax advice — consult a licensed estate planning attorney and
 * CPA before taking action.
 */

import { assertFinite, assertNonNegative } from "./types";

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS — Primary source: IRS Rev. Proc. 2024-40
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 2025 per-person exemption under current TCJA-elevated law.
 * Source: IRS Rev. Proc. 2024-40 §3.33 — $13,990,000.
 * Indexed for inflation annually; portability doubles it for married couples.
 */
export const EXEMPTION_2025_PER_PERSON = 13_990_000;

/**
 * 2026 per-person exemption — ENACTED LAW, not a projection.
 *
 * **The TCJA sunset did not happen.** Public Law 119-21, signed July 4, 2025,
 * amended IRC §2010(c)(3) to set the basic exclusion amount at $15,000,000 for
 * calendar year 2026, indexed for inflation thereafter. Confirmed by IRS
 * Rev. Proc. 2025-32 and published on the IRS estate-tax filing-threshold
 * table ($13,990,000 for 2025 → $15,000,000 for 2026).
 *
 * Sources:
 *   - Pub. L. 119-21 (2025-07-04), amending IRC §2010(c)(3)
 *   - IRS Rev. Proc. 2025-32 (TY2026 inflation adjustments)
 *   - https://www.irs.gov/businesses/small-businesses-self-employed/estate-tax
 */
export const EXEMPTION_2026_PER_PERSON = 15_000_000;

/**
 * The exemption the pre-2025 sunset scenario WOULD have produced — retained
 * only as an explicitly COUNTERFACTUAL comparison, never as current law.
 *
 * Before Pub. L. 119-21 was enacted, the TCJA increase was scheduled to expire
 * on 2025-12-31 and revert to the 2010 base indexed by CPI. Practitioner
 * consensus (WealthCounsel · Tax Analysts · ACTEC) projected ~$7,000,000. That
 * legislation passed, so this scenario describes a world that did not occur.
 *
 * It is kept because estates that made large gifts in 2024-2025 planned against
 * it, and comparing the two is still meaningful for reviewing those decisions —
 * but any surface rendering it MUST label it counterfactual. `computeEstateTax`
 * returns `exemptionIsProjected: true` for exactly this scenario.
 */
export const COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON = 7_000_000;

/**
 * @deprecated Was `EXEMPTION_2026_SUNSET_PER_PERSON`, then briefly
 * `PROJECTED_EXEMPTION_2026_SUNSET_PER_PERSON`. Both names implied the sunset
 * was the live 2026 scenario; it is not. Use `EXEMPTION_2026_PER_PERSON` for
 * 2026 law, or `COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON` when deliberately
 * modelling the world where Pub. L. 119-21 had not passed.
 */
export const PROJECTED_EXEMPTION_2026_SUNSET_PER_PERSON =
  COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON;

/**
 * @deprecated Renamed to `PROJECTED_EXEMPTION_2026_SUNSET_PER_PERSON` on
 * 2026-07-28. The old name read like a published figure; it is a practitioner
 * FORECAST, and this module is now public (MIT), so the name is part of the
 * claim a reader evaluates. Kept as an alias so no consumer breaks silently —
 * remove once no call site references it.
 */
/** @deprecated see `PROJECTED_EXEMPTION_2026_SUNSET_PER_PERSON`. */
export const EXEMPTION_2026_SUNSET_PER_PERSON = COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON;

/**
 * Current federal estate tax top rate: 40%.
 * Source: IRC §2001(c) — unified rate schedule, top bracket at $1,000,000+
 * of taxable estate over the applicable credit amount.
 * This rate applies under both current law and post-sunset law.
 */
export const ESTATE_TAX_RATE_TOP = 0.4;

/**
 * Annual gift tax exclusion for 2025.
 * Source: IRS Rev. Proc. 2024-40 §3.34 — $19,000 per recipient per donor.
 * Not directly used in the estate tax calculation but included as a constant
 * for reference; per-recipient gifts below this threshold do not consume
 * lifetime exemption.
 */
export const ANNUAL_GIFT_EXCLUSION_2025 = 19_000;

// ─────────────────────────────────────────────────────────────────────────────
// RATE TABLE — IRC §2001(c) unified rate schedule
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tentative estate tax rate brackets from IRC §2001(c).
 * The estate tax uses a progressive rate schedule applied to the taxable
 * estate; the unified credit then offsets the tax dollar-for-dollar. Because
 * the credit fully offsets the first [exemption amount] of taxable estate,
 * the effective marginal rate on amounts above the exemption begins at 18%
 * and quickly reaches 40% for substantial estates.
 *
 * For simplicity and accuracy in the planning context (estates >$13.99M are
 * the primary audience), this calculator uses the flat 40% top rate for
 * amounts above the exemption. This is accurate for estates where the
 * entire excess is in the top bracket — which is true for any taxable
 * estate above $1M over the exemption, per the IRC §2001(c) table.
 *
 * For precision on estates only slightly above the exemption, the
 * marginal rates 18%–40% apply in tiers; the calculator applies a
 * simplified progressive approach using the brackets below.
 */
interface TaxBracket {
  from: number; // Taxable estate from (inclusive)
  to: number; // Taxable estate to (exclusive); Infinity for top bracket
  rate: number; // Marginal rate as decimal
  baseAmount: number; // Tax owed on amounts below this bracket
}

const ESTATE_TAX_BRACKETS: readonly TaxBracket[] = [
  { from: 0, to: 10_000, rate: 0.18, baseAmount: 0 },
  { from: 10_000, to: 20_000, rate: 0.2, baseAmount: 1_800 },
  { from: 20_000, to: 40_000, rate: 0.22, baseAmount: 3_800 },
  { from: 40_000, to: 60_000, rate: 0.24, baseAmount: 8_200 },
  { from: 60_000, to: 80_000, rate: 0.26, baseAmount: 13_000 },
  { from: 80_000, to: 100_000, rate: 0.28, baseAmount: 18_200 },
  { from: 100_000, to: 150_000, rate: 0.3, baseAmount: 23_800 },
  { from: 150_000, to: 250_000, rate: 0.32, baseAmount: 38_800 },
  { from: 250_000, to: 500_000, rate: 0.34, baseAmount: 70_800 },
  { from: 500_000, to: 750_000, rate: 0.37, baseAmount: 155_800 },
  { from: 750_000, to: 1_000_000, rate: 0.39, baseAmount: 248_300 },
  { from: 1_000_000, to: Infinity, rate: 0.4, baseAmount: 345_800 },
] as const;

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Which exemption schedule to use.
 *
 *   "2025"        — enacted 2025 law ($13.99M, Rev. Proc. 2024-40)
 *   "2026"        — enacted 2026 law ($15M, Pub. L. 119-21 → Rev. Proc. 2025-32)
 *   "2026-sunset" — the COUNTERFACTUAL world where Pub. L. 119-21 had not
 *                   passed and TCJA sunset to ~$7M. Not current law. Kept for
 *                   reviewing gifts made in 2024-2025 against the plan they
 *                   were made under; `exemptionIsProjected` is true for it.
 */
export type EstateTaxLawScenario = "2025" | "2026" | "2026-sunset";

/** Filing / marital context for the estate. */
export type MaritalStatus = "single" | "married";

export interface EstateTaxInputs {
  /**
   * Gross estate value — total fair-market value of all assets at death
   * (real estate, investment accounts, retirement accounts, business
   * interests, life insurance in the estate, etc.).
   * Must be >= 0.
   */
  grossEstate: number;

  /**
   * Outstanding debts, mortgages, liens, and deductible expenses
   * (funeral costs, estate administration fees, charitable bequests).
   * All are deductible under IRC §2053–§2055. Must be >= 0.
   * Default: 0.
   */
  debtsAndDeductions?: number;

  /**
   * Taxable gifts made after 1976 that exceed the annual exclusion
   * and consumed lifetime exemption ("adjusted taxable gifts" per IRC §2001(b)).
   * Added back to the gross estate for rate-schedule purposes.
   * Must be >= 0. Default: 0.
   */
  priorTaxableGifts?: number;

  /**
   * Marital status of the decedent.
   * If "married", the calculator applies portability: the surviving spouse
   * can elect to add any unused exemption from the first decedent's estate
   * (DSUE — Deceased Spouse Unused Exemption), effectively doubling the
   * per-couple shield.
   *
   * This calculator models the combined couple exemption as 2× per-person
   * exemption for married filers (simplified portability assumption). For
   * the first-to-die estate, use "single" with the single-person exemption.
   *
   * Default: "single".
   */
  maritalStatus?: MaritalStatus;

  /**
   * Which law to model.
   * - "2025": Current TCJA-elevated exemption ($13.99M per person / $27.98M married).
   * - "2026-sunset": Post-sunset exemption (~$7M per person / ~$14M married)
   *   assuming TCJA sunsets December 31, 2025 without Congressional action.
   * Default: "2025".
   */
  scenario?: EstateTaxLawScenario;

  /**
   * Any portion of the estate passing to a U.S.-citizen spouse via the
   * marital deduction (IRC §2056). The unlimited marital deduction means
   * qualifying transfers to a surviving U.S.-citizen spouse are fully
   * deductible from the taxable estate. Must be >= 0. Default: 0.
   */
  maritalDeduction?: number;

  /**
   * Charitable bequests qualifying for the charitable deduction (IRC §2055).
   * Included here separately for clarity; may also be bundled into
   * debtsAndDeductions if preferred. Must be >= 0. Default: 0.
   */
  charitableDeduction?: number;
}

export interface EstateTaxResult {
  /** Scenario modeled. */
  scenario: EstateTaxLawScenario;

  /** Marital status used. */
  maritalStatus: MaritalStatus;

  /** Gross estate as entered. */
  grossEstate: number;

  /** Total deductions (debts + marital + charitable). */
  totalDeductions: number;

  /** Taxable estate = gross estate − total deductions. */
  taxableEstate: number;

  /** Per-person exemption used (before portability doubling). */
  exemptionPerPerson: number;

  /**
   * TRUE when `exemptionPerPerson` is a PROJECTION rather than a published
   * figure — i.e. the "2026-sunset" scenario, whose ~$7M reverted exemption is
   * a practitioner forecast (WealthCounsel / Tax Analysts / ACTEC) pending the
   * IRS Rev. Proc. that will confirm the CPI adjustment.
   *
   * Added 2026-07-28 (council: agy-regulator) because this module is now public
   * under MIT: a consumer reading the result object has no other way to tell a
   * projection from a statute, and on a YMYL surface that distinction is the
   * difference between a citation and a liability.
   */
  exemptionIsProjected: boolean;

  /**
   * Applicable exclusion amount for this filing.
   * = exemptionPerPerson for single; 2× for married (portability assumed).
   * Source: IRC §2010(c).
   */
  applicableExclusion: number;

  /**
   * Amount of the estate subject to federal estate tax after the exclusion.
   * = max(0, taxableEstate + priorTaxableGifts − applicableExclusion).
   */
  taxableAmountAboveExclusion: number;

  /** Federal estate tax owed. */
  federalEstateTax: number;

  /** Estate tax as a percentage of the gross estate. */
  effectiveTaxRate: number;

  /**
   * Net estate passed to heirs after federal estate tax.
   * Does not account for state estate taxes, income taxes, or administrative
   * costs — all of which further reduce the amount heirs receive.
   */
  netToHeirs: number;

  /**
   * Dollar amount "at risk" relative to the 2025 law, when scenario is
   * "2026-sunset". Zero when scenario is "2025". This is the additional
   * estate tax that would be owed if TCJA sunsets, compared to the 2025
   * law result.
   *
   * When scenario is "2025", this is the savings vs. the sunset scenario
   * (negative number meaning current law saves this amount vs. sunset).
   */
  exposureVsAlternateLaw: number | null;

  /** Contextual recommendations for estate planning. */
  recommendations: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Computes tentative estate tax using the IRC §2001(c) rate schedule.
 * Applied to the sum of the taxable estate + adjusted taxable gifts.
 * The unified credit then offsets tax attributable to the exclusion amount.
 */
function computeTentativeTax(taxableAmount: number): number {
  if (taxableAmount <= 0) return 0;

  for (const bracket of ESTATE_TAX_BRACKETS) {
    if (taxableAmount <= bracket.to) {
      return bracket.baseAmount + (taxableAmount - bracket.from) * bracket.rate;
    }
  }
  // Should never reach here given the Infinity top bracket
  const topBracket = ESTATE_TAX_BRACKETS[ESTATE_TAX_BRACKETS.length - 1];
  // noUncheckedIndexedAccess: topBracket may be undefined in theory
  if (!topBracket) return taxableAmount * ESTATE_TAX_RATE_TOP;
  return topBracket.baseAmount + (taxableAmount - topBracket.from) * topBracket.rate;
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN EXPORT
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Computes the federal estate tax under the specified law scenario.
 *
 * @throws {TypeError} if any required number input is non-finite
 * @throws {RangeError} if any dollar amount is negative
 */
/** The per-person exclusion for a scenario. Single source for every branch. */
function exemptionForScenario(scenario: EstateTaxLawScenario): number {
  switch (scenario) {
    case "2025":
      return EXEMPTION_2025_PER_PERSON;
    case "2026":
      return EXEMPTION_2026_PER_PERSON;
    case "2026-sunset":
      return COUNTERFACTUAL_SUNSET_EXEMPTION_PER_PERSON;
  }
}

export function computeEstateTax(inputs: EstateTaxInputs): EstateTaxResult {
  // --- Validate inputs ----------------------------------------------------
  assertFinite(inputs.grossEstate, "grossEstate");
  assertNonNegative(inputs.grossEstate, "grossEstate");

  const debtsAndDeductions = inputs.debtsAndDeductions ?? 0;
  assertNonNegative(debtsAndDeductions, "debtsAndDeductions");

  const priorTaxableGifts = inputs.priorTaxableGifts ?? 0;
  assertNonNegative(priorTaxableGifts, "priorTaxableGifts");

  const maritalDeduction = inputs.maritalDeduction ?? 0;
  assertNonNegative(maritalDeduction, "maritalDeduction");

  const charitableDeduction = inputs.charitableDeduction ?? 0;
  assertNonNegative(charitableDeduction, "charitableDeduction");

  const maritalStatus: MaritalStatus = inputs.maritalStatus ?? "single";
  if (maritalStatus !== "single" && maritalStatus !== "married") {
    throw new RangeError(
      `maritalStatus must be "single" or "married"; got "${String(maritalStatus)}"`,
    );
  }

  const scenario: EstateTaxLawScenario = inputs.scenario ?? "2026";
  if (scenario !== "2025" && scenario !== "2026" && scenario !== "2026-sunset") {
    throw new RangeError(
      `scenario must be "2025", "2026", or "2026-sunset"; got "${String(scenario)}"`,
    );
  }

  // --- Exemption amounts --------------------------------------------------
  // ONE mapping, used by both the primary and the alternate-law branch. They
  // were separate expressions once, and the alternate branch silently fell
  // through to the counterfactual for every scenario that was not "2025".
  const exemptionPerPerson = exemptionForScenario(scenario);

  // Only the sunset branch is hypothetical — both dated scenarios are enacted law.
  const exemptionIsProjected = scenario === "2026-sunset";

  // Portability under IRC §2010(c): married couples effectively get 2×.
  // Simplified modeling: we assume the surviving spouse will elect DSUE.
  // For the first-to-die analysis, use maritalStatus="single".
  const applicableExclusion =
    maritalStatus === "married" ? exemptionPerPerson * 2 : exemptionPerPerson;

  // --- Taxable estate -----------------------------------------------------
  const totalDeductions = debtsAndDeductions + maritalDeduction + charitableDeduction;
  const taxableEstate = Math.max(0, inputs.grossEstate - totalDeductions);

  // --- Tentative tax (IRC §2001(b) mechanic) ------------------------------
  // Tentative tax is computed on (taxableEstate + adjustedTaxableGifts).
  // The unified credit offsets the tax attributable to the exclusion amount.
  const combinedBase = taxableEstate + priorTaxableGifts;
  const tentativeTaxOnCombined = computeTentativeTax(combinedBase);
  const tentativeTaxOnExclusion = computeTentativeTax(Math.min(combinedBase, applicableExclusion));
  const unifiedCredit = tentativeTaxOnExclusion;

  // Tentative tax on prior gifts alone (already paid; credits reduce current
  // liability). For simplicity, we assume prior gift tax was paid at the
  // same rate schedule — a common planning assumption acceptable for estimates.
  const giftTaxPreviouslyPaid = computeTentativeTax(priorTaxableGifts);

  const federalEstateTax = Math.max(
    0,
    tentativeTaxOnCombined - unifiedCredit - giftTaxPreviouslyPaid,
  );

  // --- Derived amounts ----------------------------------------------------
  const taxableAmountAboveExclusion = Math.max(0, combinedBase - applicableExclusion);
  const effectiveTaxRate = inputs.grossEstate > 0 ? federalEstateTax / inputs.grossEstate : 0;
  const netToHeirs = Math.max(0, inputs.grossEstate - federalEstateTax);

  // --- Exposure vs. alternate law ----------------------------------------
  // Compare this result against what it would be under the other scenario.
  let exposureVsAlternateLaw: number | null = null;

  // The meaningful comparison is year-over-year enacted law; the counterfactual
  // compares against the year it was a counterfactual OF.
  const alternateScenario: EstateTaxLawScenario =
    scenario === "2025" ? "2026" : scenario === "2026" ? "2025" : "2026";
  const alternateExemptionPerPerson = exemptionForScenario(alternateScenario);
  const alternateApplicableExclusion =
    maritalStatus === "married" ? alternateExemptionPerPerson * 2 : alternateExemptionPerPerson;
  const alternateTentativeTaxOnExclusion = computeTentativeTax(
    Math.min(combinedBase, alternateApplicableExclusion),
  );
  const alternateUnifiedCredit = alternateTentativeTaxOnExclusion;
  const alternateFederalEstateTax = Math.max(
    0,
    tentativeTaxOnCombined - alternateUnifiedCredit - giftTaxPreviouslyPaid,
  );

  // Positive exposureVsAlternateLaw = this scenario costs MORE than alternate.
  // Under "2026-sunset", the estate tax is higher, so exposure = sunset − current.
  exposureVsAlternateLaw = round2(federalEstateTax - alternateFederalEstateTax);

  // --- Recommendations ----------------------------------------------------
  const recommendations: string[] = [];

  const exemptionLabel =
    scenario === "2025"
      ? `$${(exemptionPerPerson / 1_000_000).toFixed(2)}M per person (2025 law, Rev. Proc. 2024-40)`
      : scenario === "2026"
        ? `$${(exemptionPerPerson / 1_000_000).toFixed(0)}M per person (2026 law, Pub. L. 119-21)`
        : `~$${(exemptionPerPerson / 1_000_000).toFixed(0)}M per person (COUNTERFACTUAL — the sunset that did not happen)`;

  if (federalEstateTax <= 0) {
    recommendations.push(
      `Under ${scenario === "2025" ? "2025 law" : scenario === "2026" ? "current 2026 law" : "the counterfactual sunset scenario"}, this estate owes no federal estate tax. The applicable exclusion of ${Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(applicableExclusion)} (${exemptionLabel}) fully shields the taxable estate. Estate planning still matters: state estate taxes, income taxes on IRD assets, and administrative costs remain relevant.`,
    );
  }

  /*
   * Fires for BOTH enacted years, not just "2025". `"2026"` is the default, so
   * the common call — `computeEstateTax({ grossEstate })` with no scenario —
   * would otherwise return no recommendation mentioning the correction at all,
   * on a module whose whole point is that the sunset did not happen.
   * (CodeRabbit, bedrocka-tools-calc#3.)
   */
  if (
    (scenario === "2025" || scenario === "2026") &&
    exposureVsAlternateLaw !== null &&
    exposureVsAlternateLaw !== 0
  ) {
    const delta = Math.abs(exposureVsAlternateLaw);
    if (delta > 0) {
      recommendations.push(
        `The exemption ROSE for 2026: $${(EXEMPTION_2025_PER_PERSON / 1_000_000).toFixed(2)}M per person in 2025 to $${(EXEMPTION_2026_PER_PERSON / 1_000_000).toFixed(0)}M in 2026 (Pub. L. 119-21, amending IRC §2010(c)(3); IRS Rev. Proc. 2025-32) — a difference of about ${Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(delta)} in federal estate tax for this estate. The TCJA sunset that estate plans were built around in 2024-2025 did not occur.`,
      );
    }
  }

  if (scenario === "2026-sunset" && taxableAmountAboveExclusion > 0) {
    recommendations.push(
      `⚠️ This is the COUNTERFACTUAL scenario — the world where the TCJA sunset happened. It did not: the enacted 2026 exemption is $${(EXEMPTION_2026_PER_PERSON / 1_000_000).toFixed(0)}M per person (Pub. L. 119-21). Use it only to review gifts planned against the sunset. If large gifts were made in 2024-2025 in anticipation of it, they remain protected by the IRS anti-clawback regulations (TD 9884, 2019; 26 CFR §20.2010-1(c)) — but the planning premise has changed, so revisit the plan with your attorney.`,
    );
  }

  if (maritalDeduction > 0 && maritalStatus !== "married") {
    recommendations.push(
      "A marital deduction was entered for a single/non-married filer. The IRC §2056 unlimited marital deduction only applies to transfers to a surviving U.S.-citizen spouse. Re-verify marital status if this is a married couple's combined estate.",
    );
  }

  if (inputs.grossEstate > applicableExclusion && priorTaxableGifts === 0) {
    recommendations.push(
      "This estate exceeds the applicable exclusion and no prior taxable gifts were entered. If prior large gifts were made, add them as 'adjusted taxable gifts' — they affect the tentative tax calculation (IRC §2001(b)) and may increase the current estate tax liability.",
    );
  }

  return {
    scenario,
    maritalStatus,
    grossEstate: round2(inputs.grossEstate),
    totalDeductions: round2(totalDeductions),
    taxableEstate: round2(taxableEstate),
    exemptionPerPerson: round2(exemptionPerPerson),
    exemptionIsProjected,
    applicableExclusion: round2(applicableExclusion),
    taxableAmountAboveExclusion: round2(taxableAmountAboveExclusion),
    federalEstateTax: round2(federalEstateTax),
    effectiveTaxRate: round4(effectiveTaxRate),
    netToHeirs: round2(netToHeirs),
    exposureVsAlternateLaw: round2(exposureVsAlternateLaw),
    recommendations: recommendations.slice(0, 4),
  };
}

/**
 * Convenience function: computes BOTH scenarios in one call.
 * Returns the 2025 result and the 2026-sunset result together for
 * side-by-side comparison — the primary use-case for the TCJA toggle UI.
 */
export function computeEstateTaxBothScenarios(baseInputs: Omit<EstateTaxInputs, "scenario">): {
  current2025: EstateTaxResult;
  current2026: EstateTaxResult;
  /**
   * The counterfactual sunset. Kept in the return shape (rather than dropped)
   * because estates that gifted in 2024-2025 planned against it — but it is NOT
   * 2026 law, and any surface rendering it must say so. `exemptionIsProjected`
   * is true only for this one.
   */
  sunset2026: EstateTaxResult;
} {
  const current2025 = computeEstateTax({ ...baseInputs, scenario: "2025" });
  const current2026 = computeEstateTax({ ...baseInputs, scenario: "2026" });
  const sunset2026 = computeEstateTax({ ...baseInputs, scenario: "2026-sunset" });
  return { current2025, current2026, sunset2026 };
}
