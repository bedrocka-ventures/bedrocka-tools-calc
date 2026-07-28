# Bedrocka Tools — Calculator Engine

Open-source TypeScript implementations of every financial calculator on the [CitedFigures](https://citedfigures.com) family of sites, starting with [Business Finance Hub at bizmathpro.com](https://bizmathpro.com).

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

**76 calculator modules** — the math behind every calculator across the [CitedFigures](https://citedfigures.com) family of sites.

- **76/76** ship a paired `.test.ts` asserting against worked examples from the primary sources each module cites.
- **74/76** map to a live calculator page. Every URL in the table below was **HTTP-verified (200)** when this file was generated — none are hand-written.

Every module states its primary sources in a header comment (IRS revenue procedures, IRC sections, CFR citations, agency publications). That pairing IS the product claim: you can check the math without taking anyone's word for it.

| Calculator | Source | Tests | Live page |
|---|---|---|---|
| Agent Loop Cost | [`src/agent-loop-cost.ts`](src/agent-loop-cost.ts) | [tests](src/agent-loop-cost.test.ts) | — |
| Amortization | [`src/amortization.ts`](src/amortization.ts) | [tests](src/amortization.test.ts) | [live](https://bizmathpro.com/calculators/business-loan) |
| Auto Coverage Gap | [`src/auto-coverage-gap.ts`](src/auto-coverage-gap.ts) | [tests](src/auto-coverage-gap.test.ts) | [live](https://coveragecalc.pro/calculators/auto-coverage-gap) |
| Auto Loan | [`src/auto-loan.ts`](src/auto-loan.ts) | [tests](src/auto-loan.test.ts) | [live](https://automathpro.com/calculators/auto-loan-amortization) |
| Auto Ownership Cost | [`src/auto-ownership-cost.ts`](src/auto-ownership-cost.ts) | [tests](src/auto-ownership-cost.test.ts) | [live](https://automathpro.com/calculators/true-ownership-cost) |
| Backdoor Roth Pro Rata | [`src/backdoor-roth-pro-rata.ts`](src/backdoor-roth-pro-rata.ts) | [tests](src/backdoor-roth-pro-rata.test.ts) | [live](https://rothmathpro.com/calculators/backdoor-roth-pro-rata) |
| Base Converter | [`src/base-converter.ts`](src/base-converter.ts) | [tests](src/base-converter.test.ts) | [live](https://devutilitiespro.com/calculators/base-converter) |
| Battery Storage ROI | [`src/battery-storage-roi.ts`](src/battery-storage-roi.ts) | [tests](src/battery-storage-roi.test.ts) | [live](https://solarmathpro.com/calculators/battery-storage-roi) |
| Break Even | [`src/break-even.ts`](src/break-even.ts) | [tests](src/break-even.test.ts) | [live](https://bizmathpro.com/calculators/break-even) |
| Breed Cost Comparison | [`src/breed-cost-comparison.ts`](src/breed-cost-comparison.ts) | [tests](src/breed-cost-comparison.test.ts) | [live](https://petmathpro.com/calculators/breed-cost-comparison) |
| BRRRR Deal Modeler | [`src/brrrr-deal-modeler.ts`](src/brrrr-deal-modeler.ts) | [tests](src/brrrr-deal-modeler.test.ts) | [live](https://propertymathpro.com/calculators/brrrr-deal-modeler) |
| Business Loan | [`src/business-loan.ts`](src/business-loan.ts) | [tests](src/business-loan.test.ts) | [live](https://bizmathpro.com/calculators/business-loan) |
| Business Valuation | [`src/business-valuation.ts`](src/business-valuation.ts) | [tests](src/business-valuation.test.ts) | [live](https://bizmathpro.com/calculators/business-valuation) |
| Cap Rate | [`src/cap-rate.ts`](src/cap-rate.ts) | [tests](src/cap-rate.test.ts) | [live](https://propertymathpro.com/calculators/cap-rate) |
| Cap Table | [`src/cap-table.ts`](src/cap-table.ts) | [tests](src/cap-table.test.ts) | [live](https://bizmathpro.com/calculators/cap-table) |
| Car Depreciation | [`src/car-depreciation.ts`](src/car-depreciation.ts) | [tests](src/car-depreciation.test.ts) | [live](https://automathpro.com/calculators/car-depreciation) |
| Car Loan Vs Lease | [`src/car-loan-vs-lease.ts`](src/car-loan-vs-lease.ts) | [tests](src/car-loan-vs-lease.test.ts) | [live](https://automathpro.com/calculators/car-loan-vs-lease) |
| Cash Runway | [`src/cash-runway.ts`](src/cash-runway.ts) | [tests](src/cash-runway.test.ts) | [live](https://bizmathpro.com/calculators/cash-runway) |
| Child Support | [`src/child-support.ts`](src/child-support.ts) | [tests](src/child-support.test.ts) | [live](https://legalmathpro.com/calculators/child-support-estimator) |
| College 529 Growth | [`src/college-529-growth.ts`](src/college-529-growth.ts) | [tests](src/college-529-growth.test.ts) | [live](https://collegemathpro.com/calculators/529-growth-calculator) |
| College SAI Estimator | [`src/college-sai-estimator.ts`](src/college-sai-estimator.ts) | [tests](src/college-sai-estimator.test.ts) | [live](https://collegemathpro.com/calculators/efc-calculator) |
| Contingency Fee | [`src/contingency-fee.ts`](src/contingency-fee.ts) | [tests](src/contingency-fee.test.ts) | [live](https://legalmathpro.com/calculators/contingency-fee-calculator) |
| Cron Expression | [`src/cron-expression.ts`](src/cron-expression.ts) | [tests](src/cron-expression.test.ts) | [live](https://devutilitiespro.com/calculators/cron-expression-builder) |
| Customer Economics | [`src/customer-economics.ts`](src/customer-economics.ts) | [tests](src/customer-economics.test.ts) | [live](https://bizmathpro.com/calculators/customer-economics) |
| Disability Insurance Need | [`src/disability-insurance-need.ts`](src/disability-insurance-need.ts) | [tests](src/disability-insurance-need.test.ts) | [live](https://coveragecalc.pro/calculators/disability-insurance-need) |
| DSCR | [`src/dscr.ts`](src/dscr.ts) | [tests](src/dscr.test.ts) | [live](https://bizmathpro.com/calculators/dscr) |
| DSCR Loan | [`src/dscr-loan.ts`](src/dscr-loan.ts) | [tests](src/dscr-loan.test.ts) | [live](https://propertymathpro.com/calculators/dscr-loan) |
| Equipment Financing | [`src/equipment-financing.ts`](src/equipment-financing.ts) | [tests](src/equipment-financing.test.ts) | [live](https://bizmathpro.com/calculators/equipment-financing) |
| Estate Tax | [`src/estate-tax.ts`](src/estate-tax.ts) | [tests](src/estate-tax.test.ts) | [live](https://estatemathpro.com/calculators/estate-tax-calculator) |
| Fix And Flip ROI | [`src/fix-and-flip-roi.ts`](src/fix-and-flip-roi.ts) | [tests](src/fix-and-flip-roi.test.ts) | [live](https://propertymathpro.com/calculators/fix-and-flip-roi) |
| Grant Cost Share | [`src/grant-cost-share.ts`](src/grant-cost-share.ts) | [tests](src/grant-cost-share.test.ts) | [live](https://grantsmathpro.com/calculators/grant-cost-share-calculator) |
| Gross Margin | [`src/gross-margin.ts`](src/gross-margin.ts) | [tests](src/gross-margin.test.ts) | [live](https://bizmathpro.com/calculators/gross-margin) |
| Homeowners Coverage Gap | [`src/homeowners-coverage-gap.ts`](src/homeowners-coverage-gap.ts) | [tests](src/homeowners-coverage-gap.test.ts) | [live](https://coveragecalc.pro/calculators/homeowners-coverage-gap) |
| Invoice Factoring | [`src/invoice-factoring.ts`](src/invoice-factoring.ts) | [tests](src/invoice-factoring.test.ts) | [live](https://bizmathpro.com/calculators/invoice-factoring) |
| IRMAA Lookback | [`src/irmaa-lookback.ts`](src/irmaa-lookback.ts) | [tests](src/irmaa-lookback.test.ts) | [live](https://rothmathpro.com/calculators/irmaa-lookback) |
| LLC Vs Scorp | [`src/llc-vs-scorp.ts`](src/llc-vs-scorp.ts) | [tests](src/llc-vs-scorp.test.ts) | [live](https://soloopfinance.com/calculators/llc-vs-s-corp) |
| LLM Cost | [`src/llm-cost.ts`](src/llm-cost.ts) | [tests](src/llm-cost.test.ts) | [live](https://llmmathpro.com/calculators/llm-cost-calculator) |
| LLM Provider Comparison | [`src/llm-provider-comparison.ts`](src/llm-provider-comparison.ts) | [tests](src/llm-provider-comparison.test.ts) | [live](https://llmmathpro.com/calculators/llm-provider-comparison) |
| LLM Usage Modeler | [`src/llm-usage-modeler.ts`](src/llm-usage-modeler.ts) | [tests](src/llm-usage-modeler.test.ts) | [live](https://llmmathpro.com/calculators/llm-usage-modeler) |
| LLM Use Case Picker | [`src/llm-use-case-picker.ts`](src/llm-use-case-picker.ts) | [tests](src/llm-use-case-picker.test.ts) | — |
| Lost Wages | [`src/lost-wages.ts`](src/lost-wages.ts) | [tests](src/lost-wages.test.ts) | [live](https://legalmathpro.com/calculators/lost-wages-calculator) |
| Marketplace Health Plan | [`src/marketplace-health-plan.ts`](src/marketplace-health-plan.ts) | [tests](src/marketplace-health-plan.test.ts) | [live](https://coveragecalc.pro/calculators/marketplace-health-plan) |
| Payroll Tax First Hire | [`src/payroll-tax-first-hire.ts`](src/payroll-tax-first-hire.ts) | [tests](src/payroll-tax-first-hire.test.ts) | [live](https://bizmathpro.com/calculators/payroll-tax-first-hire) |
| Personal Umbrella Sizer | [`src/personal-umbrella-sizer.ts`](src/personal-umbrella-sizer.ts) | [tests](src/personal-umbrella-sizer.test.ts) | [live](https://coveragecalc.pro/calculators/personal-umbrella) |
| Pet Emergency Fund | [`src/pet-emergency-fund.ts`](src/pet-emergency-fund.ts) | [tests](src/pet-emergency-fund.test.ts) | [live](https://petmathpro.com/calculators/pet-emergency-fund) |
| Pet Insurance ROI | [`src/pet-insurance-roi.ts`](src/pet-insurance-roi.ts) | [tests](src/pet-insurance-roi.test.ts) | [live](https://petmathpro.com/calculators/pet-insurance-roi) |
| Pet Lifetime Cost | [`src/pet-lifetime-cost.ts`](src/pet-lifetime-cost.ts) | [tests](src/pet-lifetime-cost.test.ts) | [live](https://petmathpro.com/calculators/lifetime-pet-cost) |
| Prompt Caching Savings | [`src/prompt-caching-savings.ts`](src/prompt-caching-savings.ts) | [tests](src/prompt-caching-savings.test.ts) | [live](https://llmmathpro.com/calculators/prompt-caching-savings) |
| QBI Deduction | [`src/qbi-deduction.ts`](src/qbi-deduction.ts) | [tests](src/qbi-deduction.test.ts) | [live](https://soloopfinance.com/calculators/qbi-deduction) |
| Quarterly Tax | [`src/quarterly-tax.ts`](src/quarterly-tax.ts) | [tests](src/quarterly-tax.test.ts) | [live](https://bizmathpro.com/calculators/quarterly-estimated-tax) |
| Rd Tax Credit | [`src/rd-tax-credit.ts`](src/rd-tax-credit.ts) | [tests](src/rd-tax-credit.test.ts) | [live](https://bizmathpro.com/calculators/rd-tax-credit) |
| Renovation Budget | [`src/renovation-budget.ts`](src/renovation-budget.ts) | [tests](src/renovation-budget.test.ts) | [live](https://renovationmathpro.com/calculators/renovation-project-budget) |
| Renovation Financing | [`src/renovation-financing.ts`](src/renovation-financing.ts) | [tests](src/renovation-financing.test.ts) | [live](https://renovationmathpro.com/calculators/home-equity-renovation-financing) |
| Renovation ROI | [`src/renovation-roi.ts`](src/renovation-roi.ts) | [tests](src/renovation-roi.test.ts) | [live](https://renovationmathpro.com/calculators/renovation-roi) |
| Rent Vs Buy | [`src/rent-vs-buy.ts`](src/rent-vs-buy.ts) | [tests](src/rent-vs-buy.test.ts) | [live](https://propertymathpro.com/calculators/rent-vs-buy) |
| Rental Cash Flow | [`src/rental-cash-flow.ts`](src/rental-cash-flow.ts) | [tests](src/rental-cash-flow.test.ts) | [live](https://propertymathpro.com/calculators/rental-cash-flow) |
| Renters Insurance Coverage | [`src/renters-insurance-coverage.ts`](src/renters-insurance-coverage.ts) | [tests](src/renters-insurance-coverage.test.ts) | [live](https://coveragecalc.pro/calculators/renters-insurance-coverage) |
| Resale Value Uplift | [`src/resale-value-uplift.ts`](src/resale-value-uplift.ts) | [tests](src/resale-value-uplift.test.ts) | [live](https://renovationmathpro.com/calculators/resale-value-uplift) |
| Retainer Hourly Rate | [`src/retainer-hourly-rate.ts`](src/retainer-hourly-rate.ts) | [tests](src/retainer-hourly-rate.test.ts) | [live](https://bizmathpro.com/calculators/retainer-hourly-rate) |
| Roth Conversion Tax | [`src/roth-conversion-tax.ts`](src/roth-conversion-tax.ts) | [tests](src/roth-conversion-tax.test.ts) | [live](https://rothmathpro.com/calculators/roth-conversion-tax) |
| SBA Fees | [`src/sba-fees.ts`](src/sba-fees.ts) | [tests](src/sba-fees.test.ts) | [live](https://bizmathpro.com/calculators/sba-7a) |
| SBA Size Standard | [`src/sba-size-standard.ts`](src/sba-size-standard.ts) | [tests](src/sba-size-standard.test.ts) | [live](https://grantsmathpro.com/calculators/sba-grant-size-standard) |
| SBIR Eligibility | [`src/sbir-eligibility.ts`](src/sbir-eligibility.ts) | [tests](src/sbir-eligibility.test.ts) | [live](https://grantsmathpro.com/calculators/sbir-eligibility-checker) |
| Scholarship ROI | [`src/scholarship-roi.ts`](src/scholarship-roi.ts) | [tests](src/scholarship-roi.test.ts) | [live](https://collegemathpro.com/calculators/scholarship-roi) |
| Self Employment Tax | [`src/self-employment-tax.ts`](src/self-employment-tax.ts) | [tests](src/self-employment-tax.test.ts) | [live](https://bizmathpro.com/calculators/self-employment-tax) |
| Solar Financing | [`src/solar-financing.ts`](src/solar-financing.ts) | [tests](src/solar-financing.test.ts) | [live](https://solarmathpro.com/calculators/solar-financing-comparator) |
| Solar Incentive Stack | [`src/solar-incentive-stack.ts`](src/solar-incentive-stack.ts) | [tests](src/solar-incentive-stack.test.ts) | [live](https://solarmathpro.com/calculators/state-solar-incentive-stacker) |
| Solar Lease Vs Buy | [`src/solar-lease-vs-buy.ts`](src/solar-lease-vs-buy.ts) | [tests](src/solar-lease-vs-buy.test.ts) | [live](https://solarmathpro.com/calculators/solar-lease-vs-buy-roi) |
| Solar Payback NPV | [`src/solar-payback-npv.ts`](src/solar-payback-npv.ts) | [tests](src/solar-payback-npv.test.ts) | [live](https://solarmathpro.com/calculators/solar-payback-npv) |
| Solo 401k Vs Sep | [`src/solo-401k-vs-sep.ts`](src/solo-401k-vs-sep.ts) | [tests](src/solo-401k-vs-sep.test.ts) | [live](https://soloopfinance.com/calculators/solo-401k-vs-sep-ira) |
| State Grant ROI | [`src/state-grant-roi.ts`](src/state-grant-roi.ts) | [tests](src/state-grant-roi.test.ts) | [live](https://grantsmathpro.com/calculators/state-grant-roi) |
| Student Loan Repayment | [`src/student-loan-repayment.ts`](src/student-loan-repayment.ts) | [tests](src/student-loan-repayment.test.ts) | [live](https://collegemathpro.com/calculators/student-loan-payoff) |
| Term Life Coverage Need | [`src/term-life-coverage-need.ts`](src/term-life-coverage-need.ts) | [tests](src/term-life-coverage-need.test.ts) | [live](https://coveragecalc.pro/calculators/term-life-coverage-need) |
| Unix Timestamp | [`src/unix-timestamp.ts`](src/unix-timestamp.ts) | [tests](src/unix-timestamp.test.ts) | [live](https://devutilitiespro.com/calculators/unix-timestamp-converter) |
| Whole Life Vs Term | [`src/whole-life-vs-term.ts`](src/whole-life-vs-term.ts) | [tests](src/whole-life-vs-term.test.ts) | [live](https://coveragecalc.pro/calculators/whole-life-vs-term) |
| Working Capital | [`src/working-capital.ts`](src/working-capital.ts) | [tests](src/working-capital.test.ts) | [live](https://bizmathpro.com/calculators/working-capital) |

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

Spotted a math error? Found a citation that doesn't trace cleanly? Email [info@bedrockaventures.com](mailto:info@bedrockaventures.com) or open an issue. Errors get acknowledged, fixed, and logged on the [public corrections page](https://bizmathpro.com/corrections).

For security disclosures, see [SECURITY.md](SECURITY.md).

## About Bedrocka Tools

[CitedFigures](https://citedfigures.com) is operated by [Bedrocka Tools LLC](https://citedfigures.com) (Wyoming), a wholly-owned operating venture of Bedrocka Ventures Inc. Editorial direction by [Byron Malone](https://bizmathpro.com/authors/byron-malone), Founder & Editor.

The brand promise: *"The calculator that shows its work."* This repository is the proof.
