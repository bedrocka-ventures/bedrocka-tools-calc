// Barrel for @bedrocka-tools/calc. Keep these alphabetized.

export * from "./agent-loop-cost";
export * from "./amortization";
export * from "./auto-coverage-gap";
export * from "./auto-loan";
export * from "./auto-ownership-cost";
export * from "./backdoor-roth-pro-rata";
export * from "./base-converter";
export {
  computeBatteryStorageROI,
  type BatteryStorageInputs,
  type BatteryYearRow,
  type BatteryStorageResult,
  DEFAULT_BATTERY_DEGRADATION_PCT,
  DEFAULT_BATTERY_WARRANTY_YEARS,
  DEFAULT_ARBITRAGE_ESCALATION_PCT,
} from "./battery-storage-roi";
export * from "./break-even";
export { compareBreedCosts, type BreedComparisonResult, type BreedProfile } from "./breed-cost-comparison";
export * from "./brrrr-deal-modeler";
export * from "./business-loan";
export * from "./business-valuation";
export * from "./cap-rate";
export * from "./cap-table";
export * from "./car-depreciation";
export * from "./car-loan-vs-lease";
export * from "./cash-runway";
export * from "./child-support";
export * from "./college-529-growth";
export * from "./college-sai-estimator";
export * from "./contingency-fee";
export * from "./cron-expression";
export * from "./customer-economics";
export * from "./disability-insurance-need";
export * from "./dscr";
export * from "./dscr-loan";
export * from "./equipment-financing";
export * from "./estate-tax";
export * from "./fix-and-flip-roi";
export * from "./grant-cost-share";
export * from "./gross-margin";
export * from "./homeowners-coverage-gap";
export * from "./invoice-factoring";
export * from "./irmaa-lookback";
export * from "./llc-vs-scorp";
export * from "./llm-cost";
export * from "./llm-provider-comparison";
export * from "./llm-usage-modeler";
export * from "./llm-use-case-picker";
export * from "./lost-wages";
export * from "./marketplace-health-plan";
export * from "./payroll-tax-first-hire";
export * from "./personal-umbrella-sizer";
export * from "./pet-emergency-fund";
export * from "./pet-insurance-roi";
export * from "./pet-lifetime-cost";
export * from "./prompt-caching-savings";
export * from "./qbi-deduction";
export * from "./quarterly-tax";
export * from "./rd-tax-credit";
export * from "./renovation-budget";
export * from "./renovation-financing";
export * from "./renovation-roi";
export * from "./rent-vs-buy";
export * from "./rental-cash-flow";
export * from "./renters-insurance-coverage";
export * from "./resale-value-uplift";
export * from "./result-formatter";
export * from "./retainer-hourly-rate";
export * from "./roth-conversion-tax";
export * from "./sba-fees";
export * from "./sba-size-standard";
export * from "./sbir-eligibility";
export * from "./scholarship-roi";
export * from "./self-employment-tax";
export * from "./solar-financing";
export * from "./solar-incentive-stack";
export {
  computeSolarLeaseVsBuy,
  type SolarLeaseVsBuyInputs,
  type SolarLeaseVsBuyResult,
  type LeaseBuyYearRow,
  DEFAULT_PROJECTION_YEARS,
  DEFAULT_LEASE_ESCALATION_PCT,
} from "./solar-lease-vs-buy";
export * from "./solar-payback-npv";
export * from "./solo-401k-vs-sep";
export * from "./state-grant-roi";
export * from "./student-loan-repayment";
export * from "./term-life-coverage-need";
export * from "./types";
export * from "./unix-timestamp";
export * from "./whole-life-vs-term";
export * from "./working-capital";
