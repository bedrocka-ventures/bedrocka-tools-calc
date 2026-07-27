/**
 * Shared types and error classes used by every calculator in this package.
 *
 * Design rules:
 *   - Calculators throw `RangeError` for domain violations (negative principal,
 *     zero term, etc.) and `TypeError` for NaN / non-finite inputs.
 *   - Stub calculators throw `NotImplementedError` so consumers can detect
 *     "not yet built" vs. "built but errored" cleanly.
 */

/**
 * Tri-state gap status used by every gap-analyzer calculator.
 *   - green:  meets or exceeds operator-grade benchmark
 *   - yellow: within 70-100% of benchmark; flag but no immediate risk
 *   - red:    below 70% of benchmark; material under-coverage
 */
export type GapStatus = "green" | "yellow" | "red";

export class NotImplementedError extends Error {
  public readonly calculator: string;

  constructor(calculator: string) {
    super(
      `Calculator "${calculator}" is not yet implemented. See packages/calc/src/${calculator}.ts and the pipeline in the vault.`,
    );
    this.name = "NotImplementedError";
    this.calculator = calculator;
  }
}

/** Guard: throws TypeError if value is not a finite number. */
export function assertFinite(value: number, label: string): void {
  if (typeof value !== "number" || Number.isNaN(value) || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number; got ${String(value)}`);
  }
}

/** Guard: throws RangeError if value is <= 0. */
export function assertPositive(value: number, label: string): void {
  assertFinite(value, label);
  if (value <= 0) {
    throw new RangeError(`${label} must be > 0; got ${value}`);
  }
}

/** Guard: throws RangeError if value is < 0. */
export function assertNonNegative(value: number, label: string): void {
  assertFinite(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be >= 0; got ${value}`);
  }
}
