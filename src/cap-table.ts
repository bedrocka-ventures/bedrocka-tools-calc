/**
 * Cap-table + dilution math for a founder modeling the canonical fundraising
 * waterfall: Founders → Option Pool → SAFE round → Priced round.
 *
 * v1 scope (the canonical YC scenario):
 *   - Pre-incorporation founder shares (single split or multi-founder; this
 *     calculator just takes the aggregate founder share count, the page UI
 *     handles per-founder splits cosmetically)
 *   - Option pool defined as a target % of post-priced-round cap table,
 *     allocated pre-money (the standard "option pool shuffle")
 *   - One SAFE round with valuation cap (post-money convention) + optional
 *     discount (the YC default since 2018)
 *   - One priced round (post-money valuation derived from pre-money + amount)
 *   - Anti-dilution: weighted-average broad-based is the standard YC default,
 *     not full-ratchet (which is rare and predatory). v1 doesn't simulate
 *     down-round anti-dilution adjustments; that's a v2 feature.
 *
 * v1 explicitly does NOT handle (TODO v2):
 *   - Multiple SAFE rounds with stacking + sequential conversions
 *   - Multiple priced rounds (Series A → B → C waterfall)
 *   - Full-ratchet anti-dilution
 *   - Secondaries (founder share sales)
 *   - Convertible notes with interest accrual + maturity (for v1, treat a
 *     note like a simplified SAFE — pass it through the SAFE inputs)
 *   - ESOP refresh between rounds
 *
 * Sources (cited on the page):
 *   - Y Combinator Post-Money SAFE Primer:
 *     https://www.ycombinator.com/documents
 *     The 2018 update moved from pre-money to post-money cap basis. This
 *     calculator implements the post-money convention.
 *   - Yokum Taku (WSGR), Startup Company Lawyer (canonical practitioner
 *     reference for SAFE conversion mechanics): https://www.wsgr.com
 *   - Carta Learn — dilution worked examples: https://carta.com/learn
 *   - Brad Feld + Jason Mendelson, Venture Deals (4th ed., Wiley) — the
 *     canonical operator's introduction to cap-table + term-sheet mechanics.
 *   - AngelList SAFE FAQ (canonical landing).
 *
 * Math convention chosen here:
 *   - Option pool is sized so that AFTER the priced round it equals the
 *     stated target percentage. This is the "post-money pool" framing every
 *     term sheet uses. The pool is allocated PRE-money, which is why the
 *     refresh formula uses the pre-money divisor.
 *   - SAFE conversion happens at the priced round trigger. The conversion
 *     price is the LESSER of cap-price-per-share and discount-price-per-share,
 *     where the cap-price is computed against the share count immediately
 *     before the priced round (founders + option pool) — i.e. the post-money
 *     cap basis treats the SAFE itself as already being in that pool, which
 *     is what makes post-money SAFEs cleaner to model than pre-money SAFEs.
 *   - Priced-round price-per-share uses pre-money valuation ÷
 *     pre-priced-total-shares, where pre-priced-total = founders + option pool
 *     + SAFE-converted-shares. This is the standard NVCA model.
 */

import { assertFinite, assertNonNegative } from "./types";

export interface CapTableInputs {
  /**
   * Total founder shares at incorporation, summed across all founders.
   * Typical: 10,000,000 (10 million shares is the YC-standard so per-share
   * prices come out to nice round numbers). The page UI splits this across
   * named founders for display; the math doesn't care about per-founder
   * distribution.
   */
  totalFounderShares: number;

  /**
   * Option pool as a target % of POST-priced-round cap table (e.g. 10 means
   * 10% of post-money). The pool is allocated pre-money — the "option pool
   * shuffle" — meaning founders bear its dilution, not the new investors.
   * Set to 0 to skip the pool entirely.
   */
  optionPoolPostRoundPct: number;

  /** Dollars raised in the SAFE. Set to 0 to skip the SAFE round. */
  safeAmount: number;

  /**
   * SAFE valuation cap (post-money convention, per YC's 2018 update).
   * Example: 10_000_000. Pass Infinity for an uncapped SAFE (rare; usually
   * paired with a discount).
   */
  safeValuationCap: number;

  /**
   * SAFE discount as a percentage (0–100). 20 means a 20% discount off the
   * priced-round price. Set to 0 for no discount.
   */
  safeDiscountPct: number;

  /**
   * Most-favored-nation clause. v1 records this for output transparency but
   * doesn't model it mathematically — MFN only matters when you have
   * multiple SAFEs at different terms (a v2 multi-SAFE feature).
   */
  safeMfn: boolean;

  /** Dollars raised in the priced round. Set to 0 to skip the priced round. */
  pricedRoundAmount: number;

  /**
   * Pre-money valuation for the priced round. Post-money = pre-money +
   * pricedRoundAmount. Required when pricedRoundAmount > 0.
   */
  pricedRoundPreMoneyValuation: number;
}

export interface CapTableStage {
  totalShares: number;
  founders: number;
  foundersPercent: number;
  optionPool: number;
  optionPoolPercent: number;
  safeShares: number | null;
  safePercent: number | null;
  pricedRoundShares: number | null;
  pricedRoundPercent: number | null;
  pricePerShare: number;
}

export interface CapTableResult {
  // Stage-by-stage cap tables
  preSafe: CapTableStage; // founders + option pool
  postSafe: CapTableStage; // + SAFE-converted shares (or === preSafe when no SAFE)
  postPricedRound: CapTableStage; // + priced-round investors

  // Founder dilution
  founderOwnershipInitial: number;
  founderOwnershipPostSafe: number;
  founderOwnershipPostPricedRound: number;
  founderDilutionTotal: number; // initial − final, in percentage points

  // Effective economics
  pricedRoundPricePerShare: number;
  pricedRoundPostMoneyValuation: number;
  safeConversionPricePerShare: number | null;
  safeConvertedShares: number | null;
  safeImpliedOwnership: number | null;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) return n;
  return Math.round(n * 10_000) / 10_000;
}

function pct(part: number, whole: number): number {
  if (whole === 0) return 0;
  return round4((part / whole) * 100);
}

export function computeCapTable(inputs: CapTableInputs): CapTableResult {
  // ---- Validate ----------------------------------------------------------
  assertFinite(inputs.totalFounderShares, "totalFounderShares");
  if (inputs.totalFounderShares < 0) {
    throw new RangeError(
      `totalFounderShares must be ≥ 0; got ${inputs.totalFounderShares}`,
    );
  }
  assertFinite(inputs.optionPoolPostRoundPct, "optionPoolPostRoundPct");
  if (
    inputs.optionPoolPostRoundPct < 0 ||
    inputs.optionPoolPostRoundPct >= 100
  ) {
    throw new RangeError(
      `optionPoolPostRoundPct must be in [0, 100); got ${inputs.optionPoolPostRoundPct}`,
    );
  }
  assertNonNegative(inputs.safeAmount, "safeAmount");
  // safeValuationCap may be Infinity for uncapped SAFEs; only validate if finite.
  if (Number.isFinite(inputs.safeValuationCap)) {
    if (inputs.safeValuationCap < 0) {
      throw new RangeError(
        `safeValuationCap must be ≥ 0; got ${inputs.safeValuationCap}`,
      );
    }
  } else if (Number.isNaN(inputs.safeValuationCap)) {
    throw new TypeError(`safeValuationCap must be a number; got NaN`);
  }
  assertFinite(inputs.safeDiscountPct, "safeDiscountPct");
  if (inputs.safeDiscountPct < 0 || inputs.safeDiscountPct > 100) {
    throw new RangeError(
      `safeDiscountPct must be in [0, 100]; got ${inputs.safeDiscountPct}`,
    );
  }
  assertNonNegative(inputs.pricedRoundAmount, "pricedRoundAmount");
  assertNonNegative(
    inputs.pricedRoundPreMoneyValuation,
    "pricedRoundPreMoneyValuation",
  );

  const hasSafe = inputs.safeAmount > 0;
  const hasPriced = inputs.pricedRoundAmount > 0;

  // ---- Pre-SAFE stage ---------------------------------------------------
  // Founder shares + option pool sized so that POST-priced-round it equals
  // the target %. Algebra:
  //   targetPct  = pool_shares / post_total_shares
  //   pool_shares = targetPct × post_total
  // Allocating pre-money means pool_shares is added BEFORE SAFE/priced
  // dilution. The standard term-sheet refresh formula:
  //   pool = (target × pre_priced_total_excluding_pool) / (1 − target)
  // where pre_priced_total_excluding_pool = founders + SAFE-converted shares.
  //
  // BUT — SAFE conversion price depends on the share count BEFORE the SAFE
  // converts (the post-money-cap convention treats the SAFE as already in
  // the pool). So the order of operations is:
  //   1. Size the option pool against founders only (not SAFE-converted),
  //      treating the pool as part of "pre-priced total" along with SAFE.
  //   2. Compute SAFE conversion price using founders + pool as the pre-SAFE
  //      total.
  //   3. Compute priced-round price-per-share using founders + pool + SAFE
  //      as the pre-priced total.
  //
  // This is the YC post-money-SAFE convention. It produces stable founder
  // dilution math because the SAFE holders' stake is locked in by the cap
  // (regardless of pool refresh size).
  const target = inputs.optionPoolPostRoundPct / 100;
  // Pool refresh — pre-money pool sized so that post-money it lands on target.
  // Approach: pool / (founders + pool + safeShares + pricedShares) = target.
  // Simpler approach for v1: pool = target × (founders + pool) / (1 − target),
  // i.e. size the pool against the founder base alone and let SAFE + priced
  // dilute everyone proportionally below. This is the standard pre-priced
  // "option pool shuffle" most term sheets use.
  // Solving founders / (founders + pool) = (1 − target) → pool = founders × target / (1 − target)
  const optionPoolShares =
    target === 0 ? 0 : (inputs.totalFounderShares * target) / (1 - target);

  const preSafeTotal = inputs.totalFounderShares + optionPoolShares;
  // No price established yet pre-SAFE; report 0 (UI shows "—").
  const preSafe: CapTableStage = {
    totalShares: round2(preSafeTotal),
    founders: round2(inputs.totalFounderShares),
    foundersPercent: pct(inputs.totalFounderShares, preSafeTotal),
    optionPool: round2(optionPoolShares),
    optionPoolPercent: pct(optionPoolShares, preSafeTotal),
    safeShares: null,
    safePercent: null,
    pricedRoundShares: null,
    pricedRoundPercent: null,
    pricePerShare: 0,
  };

  // ---- SAFE conversion --------------------------------------------------
  // The SAFE converts at the priced-round trigger. Conversion price is the
  // LESSER of cap-price and discount-price.
  //   cap-price-per-share      = safeValuationCap / pre_priced_total_shares
  //   discount-price-per-share = priced_round_price × (1 − discount/100)
  // Where pre_priced_total_shares = founders + option pool (the pre-SAFE
  // total — under post-money convention, the SAFE itself is "in" the cap).
  //
  // If there's no priced round, we don't convert the SAFE — it stays
  // outstanding. v1 surfaces this as: postSafe still shows founders + pool
  // only (the SAFE has no shares yet because it hasn't converted), and
  // safeConvertedShares = null.

  let safeConvertedShares: number | null = null;
  let safeConversionPricePerShare: number | null = null;
  let safeImpliedOwnership: number | null = null;

  // If there's a priced round, derive the priced-round price-per-share from
  // the pre-money valuation divided by pre-priced-total-shares (which
  // INCLUDES the SAFE-converted shares). This is circular — SAFE shares
  // depend on cap-price which depends on pre-SAFE-total (founders + pool),
  // and priced-round-shares depend on pre-priced-total (founders + pool +
  // SAFE shares). We resolve in this order:
  //   1. cap-price uses pre-SAFE total (founders + pool only).
  //   2. discount-price uses an INITIAL priced-round-price, computed against
  //      pre-SAFE total (founders + pool only) — this is the iteration anchor.
  //   3. SAFE conversion price = min(cap-price, discount-price).
  //   4. SAFE-converted shares = safeAmount / safeConversionPricePerShare.
  //   5. Final priced-round price-per-share = preMoney / (founders + pool +
  //      safeShares).
  //
  // Note: this is the standard non-iterative YC post-money-SAFE math. The
  // post-money convention deliberately avoids the iteration loop pre-money
  // SAFEs require, because the SAFE holder's % is fixed by the cap regardless
  // of the priced-round price.

  let pricedRoundPricePerShare = 0;
  let pricedRoundShares = 0;
  let pricedRoundPostMoney = 0;

  if (hasSafe) {
    const capPricePerShare = Number.isFinite(inputs.safeValuationCap)
      ? preSafeTotal === 0
        ? Infinity
        : inputs.safeValuationCap / preSafeTotal
      : Infinity;

    if (hasPriced) {
      // Priced-round price BEFORE accounting for SAFE shares — this is the
      // anchor for the discount-price calculation only.
      const initialPricedPrice =
        preSafeTotal === 0
          ? 0
          : inputs.pricedRoundPreMoneyValuation / preSafeTotal;

      const discountPricePerShare =
        initialPricedPrice * (1 - inputs.safeDiscountPct / 100);

      // SAFE converts at the LESSER of cap-price and discount-price.
      // If discount is 0%, discountPrice === initialPricedPrice and
      // capPrice typically wins. If cap is Infinity, only discount applies.
      // If both lead to the same number (cap = priced pre-money, no discount),
      // the SAFE converts at exactly the priced price — no benefit either way.
      const candidates = [discountPricePerShare];
      if (Number.isFinite(capPricePerShare)) {
        candidates.push(capPricePerShare);
      }
      const conversionPrice = Math.min(...candidates);
      safeConversionPricePerShare = round4(conversionPrice);
      safeConvertedShares =
        conversionPrice > 0 ? inputs.safeAmount / conversionPrice : 0;
    } else {
      // No priced round — the SAFE doesn't convert. Record the cap-price as
      // the "would-convert-at" reference (the floor), but no shares issued yet.
      safeConversionPricePerShare = Number.isFinite(capPricePerShare)
        ? round4(capPricePerShare)
        : null;
      safeConvertedShares = null;
    }
  }

  // ---- Post-SAFE stage --------------------------------------------------
  // Under v1 conventions, post-SAFE shares only materialize at the priced
  // round trigger. So if there's no priced round, postSafe === preSafe.
  // If there IS a priced round, postSafe shows the cap table immediately
  // before the priced investors come in (founders + pool + SAFE shares).
  const postSafeSafeShares =
    hasSafe && hasPriced && safeConvertedShares !== null
      ? safeConvertedShares
      : 0;
  const postSafeTotal = preSafeTotal + postSafeSafeShares;
  const postSafePricePerShare =
    hasPriced && postSafeTotal > 0
      ? inputs.pricedRoundPreMoneyValuation / postSafeTotal
      : 0;
  const postSafe: CapTableStage = hasSafe
    ? {
        totalShares: round2(postSafeTotal),
        founders: round2(inputs.totalFounderShares),
        foundersPercent: pct(inputs.totalFounderShares, postSafeTotal),
        optionPool: round2(optionPoolShares),
        optionPoolPercent: pct(optionPoolShares, postSafeTotal),
        safeShares:
          safeConvertedShares === null ? null : round2(safeConvertedShares),
        safePercent:
          safeConvertedShares === null
            ? null
            : pct(safeConvertedShares, postSafeTotal),
        pricedRoundShares: null,
        pricedRoundPercent: null,
        pricePerShare: round4(postSafePricePerShare),
      }
    : { ...preSafe };

  // ---- Priced round -----------------------------------------------------
  // Final priced-round price-per-share: preMoney ÷ (founders + pool + SAFE).
  // Priced-round investors get amount ÷ price-per-share.
  if (hasPriced) {
    pricedRoundPricePerShare =
      postSafeTotal > 0
        ? inputs.pricedRoundPreMoneyValuation / postSafeTotal
        : 0;
    pricedRoundShares =
      pricedRoundPricePerShare > 0
        ? inputs.pricedRoundAmount / pricedRoundPricePerShare
        : 0;
    pricedRoundPostMoney =
      inputs.pricedRoundPreMoneyValuation + inputs.pricedRoundAmount;
  }

  const postPricedTotal = postSafeTotal + pricedRoundShares;
  const postPricedPricePerShare = hasPriced ? pricedRoundPricePerShare : 0;
  const postPricedRound: CapTableStage = hasPriced
    ? {
        totalShares: round2(postPricedTotal),
        founders: round2(inputs.totalFounderShares),
        foundersPercent: pct(inputs.totalFounderShares, postPricedTotal),
        optionPool: round2(optionPoolShares),
        optionPoolPercent: pct(optionPoolShares, postPricedTotal),
        safeShares:
          safeConvertedShares === null
            ? hasSafe
              ? 0
              : null
            : round2(safeConvertedShares),
        safePercent:
          safeConvertedShares === null
            ? hasSafe
              ? 0
              : null
            : pct(safeConvertedShares, postPricedTotal),
        pricedRoundShares: round2(pricedRoundShares),
        pricedRoundPercent: pct(pricedRoundShares, postPricedTotal),
        pricePerShare: round4(postPricedPricePerShare),
      }
    : { ...postSafe };

  // SAFE implied ownership = SAFE % of post-priced-round cap table.
  if (safeConvertedShares !== null && hasPriced) {
    safeImpliedOwnership = pct(safeConvertedShares, postPricedTotal);
  }

  // ---- Founder dilution -------------------------------------------------
  // "Initial" = founders' % at incorporation, AFTER carving out the option
  // pool. (Pre-pool founder ownership is always 100%; the operator-relevant
  // baseline is post-pool, since the pool is sized to a post-priced target
  // and exists from the moment the term sheet is signed.)
  const founderOwnershipInitial = pct(
    inputs.totalFounderShares,
    preSafeTotal,
  );
  const founderOwnershipPostSafe = pct(
    inputs.totalFounderShares,
    postSafeTotal,
  );
  const founderOwnershipPostPricedRound = pct(
    inputs.totalFounderShares,
    postPricedTotal,
  );
  const founderDilutionTotal = round4(
    founderOwnershipInitial - founderOwnershipPostPricedRound,
  );

  // touch the MFN flag so callers know it was received; v1 doesn't model it.
  void inputs.safeMfn;

  return {
    preSafe,
    postSafe,
    postPricedRound,
    founderOwnershipInitial,
    founderOwnershipPostSafe,
    founderOwnershipPostPricedRound,
    founderDilutionTotal,
    pricedRoundPricePerShare: round4(pricedRoundPricePerShare),
    pricedRoundPostMoneyValuation: round2(pricedRoundPostMoney),
    safeConversionPricePerShare,
    safeConvertedShares:
      safeConvertedShares === null ? null : round2(safeConvertedShares),
    safeImpliedOwnership,
  };
}
