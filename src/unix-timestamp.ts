/**
 * Unix timestamp ⇄ ISO 8601 / RFC 3339 conversion engine.
 *
 * Pure, deterministic date math. Given an epoch value (in seconds or
 * milliseconds), it produces the ISO 8601 (UTC, …Z) representation, a
 * human-readable UTC string, the epoch in both units, the UTC day-of-week,
 * and — only when the caller supplies `nowMs` — a relative phrase
 * ("3 days ago" / "in 2 hours"). The reverse direction parses an
 * ISO 8601 / RFC 3339 string back to epoch seconds + millis.
 *
 * DETERMINISM RULE: this module never calls `Date.now()`. Any "relative to
 * now" output is computed against the `nowMs` argument the caller passes.
 * That keeps every function pure and unit-testable — the component layer is
 * responsible for injecting `Date.now()` at the edge.
 *
 * The conversions, in one line each:
 *
 *   epochMillis  = unit === "ms" ? value : value * 1000
 *   epochSeconds = epochMillis / 1000          (POSIX "Seconds Since the Epoch")
 *   iso8601      = new Date(epochMillis).toISOString()   (always UTC, …Z)
 *
 * Standards this implements:
 *   - POSIX time / Unix epoch: time is "Seconds Since the Epoch" measured
 *     from 1970-01-01T00:00:00Z, excluding leap seconds. POSIX.1-2017 §4.16.
 *       https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap04.html#tag_04_16
 *   - ISO 8601: the international date-and-time interchange format
 *     (YYYY-MM-DDTHH:mm:ss.sssZ for UTC).
 *       https://www.iso.org/standard/40874.html
 *   - RFC 3339: the strict internet-protocol profile of ISO 8601 used by
 *     HTTP, Atom, OpenAPI, etc. — requires the `T` separator and a
 *     time-offset (here always `Z` for UTC).
 *       https://datatracker.ietf.org/doc/html/rfc3339
 *   - ECMAScript Date / Date.prototype.toISOString — the runtime primitive
 *     this engine builds on (always emits a UTC ISO 8601 string).
 *       https://tc39.es/ecma262/#sec-date.prototype.toisostring
 *
 * Authoritative time-standard references (NIST / time.gov / U. Delaware NTP):
 *   - NIST Time and Frequency Division: https://www.nist.gov/pml/time-and-frequency-division
 *   - Official U.S. time (NIST + USNO): https://www.time.gov/
 *   - NIST leap-seconds explainer:
 *       https://www.nist.gov/pml/time-and-frequency-division/time-realization/leap-seconds
 */

/** Inputs for {@link convertTimestamp}. */
export interface TimestampConvertInputs {
  /** The epoch value to convert. Must be a finite number. */
  value: number;
  /** Whether `value` is in seconds ("s") or milliseconds ("ms"). */
  unit: "s" | "ms";
  /**
   * Optional "now" reference, in epoch milliseconds, used to compute the
   * `relative` phrase. When omitted, `relative` is null. The engine NEVER
   * reads the real clock — the caller injects `Date.now()` here.
   */
  nowMs?: number;
}

/** Result of {@link convertTimestamp}. */
export interface TimestampConvertResult {
  /** Epoch in seconds (POSIX "Seconds Since the Epoch"). */
  epochSeconds: number;
  /** Epoch in milliseconds. */
  epochMillis: number;
  /** ISO 8601 / RFC 3339 string in UTC, e.g. "2023-11-14T22:13:20.000Z". */
  iso8601: string;
  /** Human-readable UTC string, e.g. "Tue, 14 Nov 2023 22:13:20 UTC". */
  utcString: string;
  /** UTC day of week, e.g. "Thursday". */
  dayOfWeek: string;
  /**
   * Relative phrase versus `nowMs` ("3 days ago" / "in 2 hours" / "just now"),
   * or null when `nowMs` was not provided.
   */
  relative: string | null;
}

/** Result of {@link parseToTimestamp}. */
export interface TimestampParseResult {
  /** Epoch in seconds. */
  epochSeconds: number;
  /** Epoch in milliseconds. */
  epochMillis: number;
}

/**
 * The ECMAScript Date type clamps to ±8.64e15 ms from the epoch
 * (≈ ±273,790 years, year range ±275760). Anything beyond that is an
 * invalid Date. We guard the input range against this hard limit so the
 * engine throws a clear RangeError instead of silently producing
 * "Invalid Date".
 *
 * @see https://tc39.es/ecma262/#sec-time-values-and-time-range
 */
const MAX_ECMASCRIPT_TIME_MS = 8_640_000_000_000_000;

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * Convert a Unix epoch value (seconds or milliseconds) to its ISO 8601 /
 * RFC 3339, human-UTC, day-of-week, and (optionally) relative-to-now forms.
 *
 * @throws {TypeError}  if `value` is not a finite number, or `unit` is invalid.
 * @throws {RangeError} if the resulting instant falls outside the
 *                      representable ECMAScript Date range.
 */
export function convertTimestamp(inputs: TimestampConvertInputs): TimestampConvertResult {
  const { value, unit, nowMs } = inputs;

  // --- Validation --------------------------------------------------------
  if (typeof value !== "number" || Number.isNaN(value) || !Number.isFinite(value)) {
    throw new TypeError(`value must be a finite number; got ${String(value)}`);
  }
  if (unit !== "s" && unit !== "ms") {
    throw new TypeError(`unit must be "s" or "ms"; got ${String(unit)}`);
  }
  if (nowMs !== undefined) {
    if (typeof nowMs !== "number" || Number.isNaN(nowMs) || !Number.isFinite(nowMs)) {
      throw new TypeError(`nowMs must be a finite number when provided; got ${String(nowMs)}`);
    }
  }

  // --- Normalize to milliseconds -----------------------------------------
  const epochMillis = unit === "ms" ? value : value * 1000;

  // Reject anything ECMAScript Date cannot represent (≈ ±275760 years).
  if (Math.abs(epochMillis) > MAX_ECMASCRIPT_TIME_MS) {
    throw new RangeError(
      `timestamp is out of range: ${epochMillis} ms exceeds the representable date range ` +
        `(±${MAX_ECMASCRIPT_TIME_MS} ms, roughly the years ±275760)`,
    );
  }

  const date = new Date(epochMillis);
  if (Number.isNaN(date.getTime())) {
    // Defensive: the range guard above should make this unreachable.
    throw new RangeError(`timestamp produced an invalid date: ${epochMillis} ms`);
  }

  // Seconds are derived from the (possibly fractional) millis; floor toward
  // negative infinity is wrong for pre-1970 values, so we keep exact division
  // and only the seconds field is integral when the input was integral.
  const epochSeconds = epochMillis / 1000;

  const iso8601 = date.toISOString();
  const utcString = buildUtcString(date);
  const dayOfWeek = DAY_NAMES[date.getUTCDay()] as string;
  const relative = nowMs === undefined ? null : buildRelative(epochMillis, nowMs);

  return {
    epochSeconds,
    epochMillis,
    iso8601,
    utcString,
    dayOfWeek,
    relative,
  };
}

/**
 * Parse an ISO 8601 / RFC 3339 date-time string (or any string the
 * ECMAScript Date parser accepts) into epoch seconds + milliseconds.
 *
 * `nowMs` is accepted for symmetry with {@link convertTimestamp} but is not
 * required for parsing; it is currently unused by the parse math and kept so
 * callers can pass the same reference object to both functions.
 *
 * @throws {TypeError}  if `isoOrDate` is not a string.
 * @throws {RangeError} if the string cannot be parsed to a valid instant.
 */
export function parseToTimestamp(isoOrDate: string, nowMs?: number): TimestampParseResult {
  void nowMs; // reserved for future relative-parse features; keeps API symmetric.

  if (typeof isoOrDate !== "string") {
    throw new TypeError(`isoOrDate must be a string; got ${typeof isoOrDate}`);
  }

  const trimmed = isoOrDate.trim();
  if (trimmed === "") {
    throw new RangeError("isoOrDate is empty — provide an ISO 8601 / RFC 3339 date-time string");
  }

  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    throw new RangeError(
      `could not parse "${isoOrDate}" as an ISO 8601 / RFC 3339 date-time. ` +
        `Use a form like "2023-11-14T22:13:20Z".`,
    );
  }

  return {
    epochSeconds: ms / 1000,
    epochMillis: ms,
  };
}

// ---------- helpers -----------------------------------------------------

/** Build a human-readable UTC string, e.g. "Tue, 14 Nov 2023 22:13:20 UTC". */
function buildUtcString(date: Date): string {
  const dow = DAY_NAMES[date.getUTCDay()]!.slice(0, 3);
  const day = pad2(date.getUTCDate());
  const mon = MONTH_NAMES[date.getUTCMonth()];
  const year = date.getUTCFullYear();
  const hh = pad2(date.getUTCHours());
  const mm = pad2(date.getUTCMinutes());
  const ss = pad2(date.getUTCSeconds());
  return `${dow}, ${day} ${mon} ${year} ${hh}:${mm}:${ss} UTC`;
}

/**
 * Build a relative phrase comparing `targetMs` to `nowMs`.
 *   past   → "3 days ago"
 *   future → "in 2 hours"
 *   within ~1s → "just now"
 */
function buildRelative(targetMs: number, nowMs: number): string {
  const diffMs = targetMs - nowMs; // > 0 → future, < 0 → past
  const absMs = Math.abs(diffMs);

  if (absMs < 1000) {
    return "just now";
  }

  const { value, label } = largestUnit(absMs);
  const plural = value === 1 ? label : `${label}s`;
  return diffMs > 0 ? `in ${value} ${plural}` : `${value} ${plural} ago`;
}

/** Pick the largest whole time unit that fits the given absolute millis. */
function largestUnit(absMs: number): { value: number; label: string } {
  const SECOND = 1000;
  const MINUTE = 60 * SECOND;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const MONTH = 30 * DAY; // approximate calendar month
  const YEAR = 365 * DAY; // approximate calendar year

  if (absMs >= YEAR) return { value: Math.floor(absMs / YEAR), label: "year" };
  if (absMs >= MONTH) return { value: Math.floor(absMs / MONTH), label: "month" };
  if (absMs >= DAY) return { value: Math.floor(absMs / DAY), label: "day" };
  if (absMs >= HOUR) return { value: Math.floor(absMs / HOUR), label: "hour" };
  if (absMs >= MINUTE) return { value: Math.floor(absMs / MINUTE), label: "minute" };
  return { value: Math.floor(absMs / SECOND), label: "second" };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
