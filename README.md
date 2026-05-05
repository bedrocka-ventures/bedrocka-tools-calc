# Bedrocka Tools — Calculator Engine

Open-source TypeScript implementations of every financial calculator on the [Bedrocka Tools](https://bedrockatools.com) family of sites, starting with [Business Finance Hub at bizmathpro.com](https://bizmathpro.com).

> **The math behind "the calculator that shows its work."**

## What this is

This repository contains the pure financial calculation logic powering Bedrocka Tools' calculator pages. Every formula, every constant, every edge case — all in TypeScript with full Vitest test coverage against worked examples from primary sources (IRS publications, SBA SOPs, federal regulations, peer-reviewed research).

The brand commits to three pillars:

1. **Open-source math** (this repository).
2. **Primary-source citations** — every formula traces to an authoritative source; full citation chain visible in the live calculator pages.
3. **Named-author editorial accountability** — Byron Malone, Founder & Editor of Bedrocka Tools, reviews every calculator before publication.

## What this is NOT

- This is not the full Bedrocka Tools application. UI, content, AI drafting infrastructure, deployment, affiliate registry, brand-coherence enforcement — all stay proprietary in the private monorepo.
- This is not financial, tax, investment, or legal advice. Calculators are educational utilities. See the [disclaimer](https://bizmathpro.com/disclaimer) on the live site.

## What's included

17 calculators powering the live site at [bizmathpro.com](https://bizmathpro.com):

| Calculator | File | Live page |
|---|---|---|
| Cash Runway | [`src/cash-runway.ts`](src/cash-runway.ts) | [bizmathpro.com/calculators/cash-runway](https://bizmathpro.com/calculators/cash-runway) |
| Business Loan | [`src/amortization.ts`](src/amortization.ts) | [bizmathpro.com/calculators/business-loan](https://bizmathpro.com/calculators/business-loan) |
| SBA 7(a) Fees | [`src/sba-fees.ts`](src/sba-fees.ts) | [bizmathpro.com/calculators/sba-7a](https://bizmathpro.com/calculators/sba-7a) |
| Business Valuation | [`src/business-valuation.ts`](src/business-valuation.ts) | [bizmathpro.com/calculators/business-valuation](https://bizmathpro.com/calculators/business-valuation) |
| Customer Economics (CAC/LTV/Payback) | [`src/customer-economics.ts`](src/customer-economics.ts) | [bizmathpro.com/calculators/customer-economics](https://bizmathpro.com/calculators/customer-economics) |
| DSCR | [`src/dscr.ts`](src/dscr.ts) | [bizmathpro.com/calculators/dscr](https://bizmathpro.com/calculators/dscr) |
| Working Capital | [`src/working-capital.ts`](src/working-capital.ts) | [bizmathpro.com/calculators/working-capital](https://bizmathpro.com/calculators/working-capital) |
| Break-Even | [`src/break-even.ts`](src/break-even.ts) | [bizmathpro.com/calculators/break-even](https://bizmathpro.com/calculators/break-even) |
| Gross Margin (vs Markup) | [`src/gross-margin.ts`](src/gross-margin.ts) | [bizmathpro.com/calculators/gross-margin](https://bizmathpro.com/calculators/gross-margin) |
| Cap Table (SAFE dilution) | [`src/cap-table.ts`](src/cap-table.ts) | [bizmathpro.com/calculators/cap-table](https://bizmathpro.com/calculators/cap-table) |
| Self-Employment Tax | [`src/self-employment-tax.ts`](src/self-employment-tax.ts) | [bizmathpro.com/calculators/self-employment-tax](https://bizmathpro.com/calculators/self-employment-tax) |
| Quarterly Estimated Tax | [`src/quarterly-tax.ts`](src/quarterly-tax.ts) | [bizmathpro.com/calculators/quarterly-estimated-tax](https://bizmathpro.com/calculators/quarterly-estimated-tax) |
| R&D Tax Credit | [`src/rd-tax-credit.ts`](src/rd-tax-credit.ts) | [bizmathpro.com/calculators/rd-tax-credit](https://bizmathpro.com/calculators/rd-tax-credit) |
| Equipment Financing | [`src/equipment-financing.ts`](src/equipment-financing.ts) | [bizmathpro.com/calculators/equipment-financing](https://bizmathpro.com/calculators/equipment-financing) |
| Invoice Factoring | [`src/invoice-factoring.ts`](src/invoice-factoring.ts) | [bizmathpro.com/calculators/invoice-factoring](https://bizmathpro.com/calculators/invoice-factoring) |
| Payroll Tax (First Hire) | [`src/payroll-tax-first-hire.ts`](src/payroll-tax-first-hire.ts) | [bizmathpro.com/calculators/payroll-tax-first-hire](https://bizmathpro.com/calculators/payroll-tax-first-hire) |
| Retainer / Hourly Rate | [`src/retainer-hourly-rate.ts`](src/retainer-hourly-rate.ts) | [bizmathpro.com/calculators/retainer-hourly-rate](https://bizmathpro.com/calculators/retainer-hourly-rate) |

Each calculator file is paired with a `.test.ts` file containing test cases against worked examples from primary sources. Run tests with `pnpm test` (or `npm test` if you don't have pnpm).

`src/result-formatter.ts` is the shared utility that produces Markdown-formatted result summaries for the [plain-text result endpoints](https://bizmathpro.com/calculators/cash-runway/result) on the live site (AI-engine-friendly fetch surfaces).

## Installation

```bash
git clone https://github.com/bedrocka-ventures/bedrocka-tools-calc.git
cd bedrocka-tools-calc
pnpm install   # or: npm install
pnpm test      # run all tests
pnpm typecheck # verify types
```

## License

MIT — see [LICENSE](LICENSE).

## Reporting issues

Spotted a math error? Found a citation that doesn't trace cleanly? Email [info@bedrockatools.com](mailto:info@bedrockatools.com) or open an issue. Errors get acknowledged, fixed, and logged on the [public corrections page](https://bizmathpro.com/corrections).

For security disclosures, see [SECURITY.md](SECURITY.md).

## About Bedrocka Tools

[Bedrocka Tools](https://bedrockatools.com) is operated by [Bedrocka Tools LLC](https://bedrockatools.com/about) (Wyoming), a wholly-owned operating venture of Bedrocka Ventures LLC. Editorial direction by [Byron Malone](https://bizmathpro.com/authors/byron-malone), Founder & Editor.

The brand promise: *"The calculator that shows its work."* This repository is the proof.
