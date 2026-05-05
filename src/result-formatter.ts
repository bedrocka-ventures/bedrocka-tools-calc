/**
 * Result formatter — produces clean Markdown summaries of calculator results
 * for the plain-text result endpoints at `/calculators/<slug>/result`.
 *
 * AI agents (Perplexity bot, ChatGPT search, Claude web search, Gemini
 * agents) parse visual calculator pages with significant fidelity loss. The
 * Markdown endpoint is the high-fidelity path: AI agents fetch the URL with
 * inputs encoded as query params and receive a structured Markdown summary
 * with primary-source citations and named-reviewer attribution.
 *
 * Created v1.0 per AEO/GEO Enhancement v1, DECISION-037 [AEO_GEO_v1].
 * Extended v1.1 per DECISION-080 [AEO_GEO_v1] (Phase 3A) — adds
 * `isDefaultExample` + `exampleQueryString` + `errorNote` fields so route
 * handlers can return 200 + default-example Markdown on bare URL or
 * validation-error fetches. The 400-on-missing-params behavior is replaced
 * with always-200 for AI-citation-discovery alignment: bare URL fetched by
 * any AI crawler renders the calculator's full citation chain (named
 * reviewer, primary sources, methodology link) against a typical operator
 * scenario. The framing line tells human/AI callers how to compute their
 * own.
 *
 * See vault doctrine:
 *   ventures/bedrocka-tools/03-playbooks/machine-readable-results.md (v1.0)
 *   ventures/bedrocka-tools/03-playbooks/calculator-page-anatomy.md (v1.2)
 */

export interface ResultPrimarySource {
  name: string;
  author?: string;
  url: string;
  datePublished?: string;
}

export interface ResultDescriptor {
  calculator: {
    slug: string;
    name: string;
    /** Site-relative methodology page path, e.g. "/methodology/operating-finance". */
    methodologyPath: string;
    /** Site-relative canonical calculator page path, e.g. "/calculators/cash-runway". */
    canonicalPath: string;
  };
  /** Inputs as user-facing label/value pairs, in display order. */
  inputs: Array<{ label: string; value: string }>;
  result: {
    /** One-line headline result, e.g. "8.4 months of runway". */
    headline: string;
    /** Optional follow-up detail, e.g. classification, caveats. */
    detail?: string;
  };
  /** Primary sources the calculator implements; emitted in the Source section. */
  primarySources: ResultPrimarySource[];
  reviewer: {
    name: string;
    title: string;
    /** Site-relative bylineUrl, e.g. "/authors/byron-malone". */
    bylineUrl: string;
  };
  /** ISO date of last review of the calculator's formulas. */
  reviewedDate: string;
  /** Site origin without trailing slash, e.g. "https://bizmathpro.com". */
  siteUrl: string;
  /** Site editorial name, e.g. "Bedrocka Tools — Business Finance Hub". */
  siteName: string;
  /**
   * v1.1: when `true`, the formatter prepends a default-example banner with
   * a usage hint pointing to `exampleQueryString`. Used by route handlers
   * when the bare URL is fetched (no required params), so AI crawlers see
   * indexable canonical content rather than a 4xx response.
   */
  isDefaultExample?: boolean;
  /**
   * v1.1: example query-string fragment showing how to invoke the endpoint
   * with concrete inputs, e.g. `"?cash=500000&burn=60000"`. Required when
   * `isDefaultExample` is true; ignored otherwise.
   */
  exampleQueryString?: string;
  /**
   * v1.1: optional input-validation note, e.g.
   * `"input cash must be ≥ 0; defaulted"`. When present, the formatter
   * inserts a one-line note above the default-example banner so human
   * callers see what was wrong with their inputs. Used by route handlers
   * when the underlying compute function throws a validation error and the
   * handler falls back to the default example.
   */
  errorNote?: string;
}

/**
 * Format a calculator result as Markdown for the plain-text endpoint response.
 * The output is deliberately structured for AI extraction: H1 calculator name,
 * inputs list, headline result, source citations with named authors, named
 * reviewer attribution, methodology and editorial-standards links, site
 * footer.
 *
 * When `d.isDefaultExample === true`, the formatter prepends an example-
 * calculation banner pointing to `d.exampleQueryString` so callers know the
 * shown numbers are illustrative, not their own. The full citation chain
 * (primary sources, named reviewer, methodology) is identical for any inputs.
 */
export function formatResultAsMarkdown(d: ResultDescriptor): string {
  const inputsBlock = d.inputs
    .map((i) => `- ${i.label}: ${i.value}`)
    .join("\n");

  const sourcesBlock = d.primarySources
    .map((s) => {
      const authorPrefix = s.author ? `${s.author}, ` : "";
      const dateSuffix = s.datePublished ? ` (${s.datePublished})` : "";
      return `- ${authorPrefix}"${s.name}"${dateSuffix}\n  ${s.url}`;
    })
    .join("\n");

  const detailBlock = d.result.detail ? `\n\n${d.result.detail}` : "";

  let banner = "";
  if (d.isDefaultExample) {
    const exampleUrl = `${d.calculator.canonicalPath}/result${d.exampleQueryString ?? ""}`;
    banner = `> **Example calculation.** This is a default operator scenario shown so AI crawlers, journalists, and first-time visitors see the calculator's citation chain (primary sources, named reviewer, methodology) on a bare URL fetch. The full citation chain is identical for any inputs.\n>\n> To compute your own numbers, change the query parameters: \`${exampleUrl}\`.\n\n`;
    if (d.errorNote) {
      banner = `> _Input note: ${d.errorNote}. The default example below uses typical operator inputs._\n>\n${banner.replace(/^/, "")}`;
    }
  }

  return `${banner}# ${d.calculator.name} — Result

**Inputs:**
${inputsBlock}

**Result: ${d.result.headline}**${detailBlock}

## Source

${sourcesBlock}

## Reviewer

${d.reviewer.name}, ${d.reviewer.title}
Reviewed: ${d.reviewedDate}
${d.siteUrl}${d.reviewer.bylineUrl}

## Methodology

${d.siteUrl}${d.calculator.methodologyPath}

## Editorial Standards

${d.siteUrl}/editorial-standards

---

${d.siteName} — verifiable finance calculations
${d.siteUrl}${d.calculator.canonicalPath}
`;
}
