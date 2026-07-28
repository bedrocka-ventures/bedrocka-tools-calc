/**
 * Standard 5-field cron expression parser, validator, and next-run scheduler.
 *
 * This is a DEVELOPER UTILITY (not YMYL): it parses, validates, and schedules
 * standard POSIX/Vixie-cron expressions. The math is deterministic calendar
 * arithmetic — given the same expression and the same `fromMs`, the output is
 * always identical.
 *
 * Field grammar (5 fields, space-separated), all interpreted in UTC:
 *
 *     ┌───────────── minute        (0 - 59)
 *     │ ┌─────────── hour          (0 - 23)
 *     │ │ ┌───────── day-of-month  (1 - 31)
 *     │ │ │ ┌─────── month         (1 - 12)
 *     │ │ │ │ ┌───── day-of-week   (0 - 6, 0 = Sunday; 7 also accepted as Sunday)
 *     │ │ │ │ │
 *     * * * * *
 *
 * Supported tokens per field:
 *   - `*`         every value in the field's range
 *   - `a`         a single value
 *   - `a,b,c`     a list of values (and/or ranges/steps)
 *   - `a-b`       an inclusive range
 *   - `a-b/n`     a range stepped by n
 *   - `*​/n`       the whole range stepped by n  (every n-th value from the range start)
 *   - `a/n`       from a to the field maximum, stepped by n
 *
 * Day-of-month / day-of-week OR rule (the standard Vixie-cron behavior):
 *   When BOTH day-of-month and day-of-week are restricted (i.e. neither is `*`),
 *   a timestamp matches if it satisfies the day-of-month constraint OR the
 *   day-of-week constraint. When exactly one of the two is `*`, only the other
 *   (restricted) field constrains the day. This is documented in `man 5 crontab`:
 *   "if both fields are restricted (i.e., aren't *), the command will be run when
 *   EITHER field matches the current time."
 *
 * Validation choice (documented): this engine THROWS on any malformed or
 * out-of-range input. `parseCron` always returns a result with `valid: true`
 * when it returns at all; on bad input it throws `RangeError` (wrong field
 * count, empty fields, out-of-range values, bad step/range bounds) or
 * `TypeError` (non-string input). The `CronParseResult.valid` field is therefore
 * always `true` on a successful return and the `error` field is never populated
 * by `parseCron` itself — the field exists so callers can build their own
 * `{ valid: false, error }` result objects in a try/catch wrapper (the page does
 * exactly this) without inventing a parallel type. Throwing keeps the engine's
 * contract unambiguous: a returned result is, by construction, a valid schedule.
 *
 * Sources:
 *   - POSIX crontab specification (IEEE Std 1003.1 / The Open Group):
 *       https://pubs.opengroup.org/onlinepubs/9699919799/utilities/crontab.html
 *   - man 5 crontab (Vixie cron, Paul Vixie, 1988) — defines the DOM/DOW OR rule:
 *       https://man7.org/linux/man-pages/man5/crontab.5.html
 *   - cron(8) — the cron daemon:
 *       https://man7.org/linux/man-pages/man8/cron.8.html
 *
 * Scope note: this engine implements the STANDARD 5-field cron only — not the
 * 6/7-field Quartz dialect (no seconds, no year), and not Quartz/EventBridge
 * special characters (`?`, `L`, `W`, `#`). It also does not expand the
 * `@yearly`/`@monthly`/`@daily`/`@reboot` macros. Those are out of scope by
 * design; the page documents this in its Assumptions block.
 */

export interface CronFields {
  /** Sorted, de-duplicated allowed minute values (0-59). */
  minute: number[];
  /** Sorted, de-duplicated allowed hour values (0-23). */
  hour: number[];
  /** Sorted, de-duplicated allowed day-of-month values (1-31). */
  dayOfMonth: number[];
  /** Sorted, de-duplicated allowed month values (1-12). */
  month: number[];
  /** Sorted, de-duplicated allowed day-of-week values (0-6; 7→0 normalized to Sunday). */
  dayOfWeek: number[];
}

export interface CronParseResult {
  /** Always true on a successful return (this engine throws on invalid input). */
  valid: boolean;
  /** Expanded allowed-value sets for each of the five fields. */
  fields: CronFields;
  /** Plain-English description, e.g. "At 09:00, only on Monday". */
  description: string;
  /** Reserved for caller-built failure objects; never set by parseCron itself. */
  error?: string;
}

interface FieldSpec {
  /** Inclusive minimum legal value for the field. */
  readonly min: number;
  /** Inclusive maximum legal value for the field. */
  readonly max: number;
  /** Human label for error messages. */
  readonly label: string;
}

const MINUTE: FieldSpec = { min: 0, max: 59, label: "minute" };
const HOUR: FieldSpec = { min: 0, max: 23, label: "hour" };
const DAY_OF_MONTH: FieldSpec = { min: 1, max: 31, label: "day-of-month" };
const MONTH: FieldSpec = { min: 1, max: 12, label: "month" };
// Day-of-week accepts 0-7; 7 is normalized to 0 (Sunday) after parsing.
const DAY_OF_WEEK: FieldSpec = { min: 0, max: 7, label: "day-of-week" };

const MS_PER_MINUTE = 60_000;
/**
 * Forward-search cap so a never-matching expression can't loop forever, sized
 * generously (~50 years) so that low-frequency-but-valid expressions can still
 * satisfy a reasonable requested count — e.g. `0 0 1 1 *` (once a year) returns
 * dozens of runs. Genuinely impossible expressions (e.g. `0 0 30 2 *`, February
 * 30) still terminate by exhausting this horizon and throwing. A minute-granular
 * scan over 50 years is ~26M iterations worst-case — sub-second, and only the
 * impossible case ever pays that cost.
 */
const SEARCH_HORIZON_YEARS = 50;
const SEARCH_HORIZON_MS = SEARCH_HORIZON_YEARS * 366 * 24 * 60 * MS_PER_MINUTE;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const DOW_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * Parse a standard 5-field cron expression into expanded allowed-value sets plus
 * a plain-English description. Throws `TypeError` for non-string input and
 * `RangeError` for any structural or semantic violation (see the file header for
 * the validation-style rationale).
 */
export function parseCron(expr: string): CronParseResult {
  if (typeof expr !== "string") {
    throw new TypeError(`cron expression must be a string; got ${typeof expr}`);
  }

  const trimmed = expr.trim();
  if (trimmed.length === 0) {
    throw new RangeError("cron expression is empty");
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length !== 5) {
    throw new RangeError(
      `cron expression must have exactly 5 fields (minute hour day-of-month month day-of-week); got ${tokens.length}: "${trimmed}"`,
    );
  }

  // Non-null assertions are safe: we just verified tokens.length === 5.
  const minuteRaw = tokens[0]!;
  const hourRaw = tokens[1]!;
  const domRaw = tokens[2]!;
  const monthRaw = tokens[3]!;
  const dowRaw = tokens[4]!;

  const minute = expandField(minuteRaw, MINUTE);
  const hour = expandField(hourRaw, HOUR);
  const dayOfMonth = expandField(domRaw, DAY_OF_MONTH);
  const month = expandField(monthRaw, MONTH);
  // 7 is a legal alias for Sunday; normalize it to 0 before de-duplicating.
  const dayOfWeek = normalizeDow(expandField(dowRaw, DAY_OF_WEEK));

  const fields: CronFields = { minute, hour, dayOfMonth, month, dayOfWeek };

  const description = describe(fields, {
    minuteRaw,
    hourRaw,
    domRaw,
    monthRaw,
    dowRaw,
  });

  return { valid: true, fields, description };
}

/**
 * Expand a single field token into its sorted, de-duplicated allowed-value set.
 * Handles `*`, single values, lists, ranges, and steps. Throws `RangeError` on
 * any malformed sub-token or out-of-range value.
 */
function expandField(token: string, spec: FieldSpec): number[] {
  if (token.length === 0) {
    throw new RangeError(`${spec.label} field is empty`);
  }

  const out = new Set<number>();

  // A field is a comma-separated list of items; each item may itself be a
  // range/step/star/value.
  for (const item of token.split(",")) {
    if (item.length === 0) {
      throw new RangeError(`${spec.label} field has an empty list element in "${token}"`);
    }
    expandItem(item, spec, out);
  }

  return [...out].sort((a, b) => a - b);
}

/** Expand one comma-list item (handles the optional `/step` suffix). */
function expandItem(item: string, spec: FieldSpec, out: Set<number>): void {
  const slashIdx = item.indexOf("/");

  if (slashIdx === -1) {
    // No step: either `*`, a single value, or a range `a-b`.
    addRangeOrValue(item, spec, 1, false, out);
    return;
  }

  const base = item.slice(0, slashIdx);
  const stepStr = item.slice(slashIdx + 1);

  if (base.length === 0) {
    throw new RangeError(`${spec.label}: step "${item}" is missing a base before "/"`);
  }
  if (!/^\d+$/.test(stepStr)) {
    throw new RangeError(
      `${spec.label}: step value "${stepStr}" in "${item}" must be a positive integer`,
    );
  }
  const step = Number(stepStr);
  if (step <= 0) {
    throw new RangeError(`${spec.label}: step value must be >= 1; got ${step} in "${item}"`);
  }

  addRangeOrValue(base, spec, step, true, out);
}

/**
 * Add the values for a base sub-token (`*`, a single value, or a range `a-b`)
 * to `out`, applying `step`. With a step, the iteration starts at the range's
 * low bound and advances by `step`:
 *   - `*​/n`  → from spec.min to spec.max, every n-th
 *   - `a/n`  → from a to spec.max, every n-th   (Vixie semantics)
 *   - `a-b/n`→ from a to b, every n-th
 */
function addRangeOrValue(
  base: string,
  spec: FieldSpec,
  step: number,
  hasStep: boolean,
  out: Set<number>,
): void {
  let low: number;
  let high: number;

  if (base === "*") {
    low = spec.min;
    high = spec.max;
  } else if (base.includes("-")) {
    const dashIdx = base.indexOf("-");
    const lowStr = base.slice(0, dashIdx);
    const highStr = base.slice(dashIdx + 1);
    low = parseValue(lowStr, spec);
    high = parseValue(highStr, spec);
    if (low > high) {
      throw new RangeError(`${spec.label}: range "${base}" is inverted (${low} > ${high})`);
    }
  } else {
    // A bare single value. With a step (`a/n`), it means "from a to the field
    // maximum, stepped by n" per Vixie cron. Without a step it's just `a`.
    low = parseValue(base, spec);
    high = hasStep ? spec.max : low;
  }

  for (let v = low; v <= high; v += step) {
    out.add(v);
  }
}

/** Parse and range-check a single numeric value for a field. */
function parseValue(str: string, spec: FieldSpec): number {
  if (!/^\d+$/.test(str)) {
    throw new RangeError(`${spec.label}: "${str}" is not a valid integer value`);
  }
  const v = Number(str);
  if (v < spec.min || v > spec.max) {
    throw new RangeError(`${spec.label}: value ${v} is out of range (${spec.min}-${spec.max})`);
  }
  return v;
}

/** Normalize day-of-week: collapse 7 → 0 (both are Sunday), re-sort, de-dupe. */
function normalizeDow(values: number[]): number[] {
  const set = new Set<number>();
  for (const v of values) {
    set.add(v === 7 ? 0 : v);
  }
  return [...set].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Description
// ---------------------------------------------------------------------------

interface RawTokens {
  minuteRaw: string;
  hourRaw: string;
  domRaw: string;
  monthRaw: string;
  dowRaw: string;
}

/** Build a plain-English summary of the schedule. */
function describe(fields: CronFields, raw: RawTokens): string {
  const timePart = describeTime(fields, raw);
  const dayPart = describeDay(fields, raw);
  const monthPart = describeMonth(fields, raw);

  let out = timePart;
  if (dayPart) out += `, ${dayPart}`;
  if (monthPart) out += `, ${monthPart}`;
  return out;
}

function describeTime(fields: CronFields, raw: RawTokens): string {
  const everyMinute = raw.minuteRaw === "*";
  const everyHour = raw.hourRaw === "*";

  // "Every minute" cases.
  if (everyMinute && everyHour) {
    return "Every minute";
  }

  // A pure minute step on every hour: "Every N minutes".
  const minuteStep = stepOf(raw.minuteRaw);
  if (minuteStep !== null && everyHour) {
    return `Every ${minuteStep} minutes`;
  }

  if (everyMinute && !everyHour) {
    return `Every minute past ${listHours(fields.hour, raw.hourRaw)}`;
  }

  // A single specific time (one minute, one hour) reads as a clock time.
  if (fields.minute.length === 1 && fields.hour.length === 1) {
    return `At ${hhmm(fields.hour[0]!, fields.minute[0]!)}`;
  }

  // General case: enumerate minutes and hours.
  return `At minute ${listValues(fields.minute, raw.minuteRaw)} past ${listHours(fields.hour, raw.hourRaw)}`;
}

function describeDay(fields: CronFields, raw: RawTokens): string {
  const domRestricted = raw.domRaw !== "*";
  const dowRestricted = raw.dowRaw !== "*";

  if (!domRestricted && !dowRestricted) {
    return ""; // every day
  }

  const domBody = `day-of-month ${listValues(fields.dayOfMonth, raw.domRaw)}`;
  const dowBody = listDow(fields.dayOfWeek);

  if (domRestricted && dowRestricted) {
    // OR semantics — make it explicit so readers don't assume AND.
    return `on ${domBody} or ${dowBody}`;
  }
  return domRestricted ? `on ${domBody}` : `on ${dowBody}`;
}

function describeMonth(fields: CronFields, raw: RawTokens): string {
  if (raw.monthRaw === "*") return "";
  if (fields.month.length === 1) {
    return `in ${MONTH_NAMES[fields.month[0]! - 1]}`;
  }
  return `in ${fields.month.map((m) => MONTH_NAMES[m - 1]).join(", ")}`;
}

/** If a raw token is a pure `*​/n` step, return n; otherwise null. */
function stepOf(rawToken: string): number | null {
  const m = /^\*\/(\d+)$/.exec(rawToken);
  return m ? Number(m[1]) : null;
}

function listValues(values: number[], rawToken: string): string {
  if (rawToken === "*") return "every value";
  if (values.length === 1) return String(values[0]);
  if (values.length <= 6) return values.join(", ");
  return `${values[0]}…${values[values.length - 1]} (${values.length} values)`;
}

function listHours(hours: number[], rawToken: string): string {
  if (rawToken === "*") return "every hour";
  if (hours.length === 1) return `${pad2(hours[0]!)}:00`;
  if (hours.length <= 6) return hours.map((h) => `${pad2(h)}:00`).join(", ");
  return `${pad2(hours[0]!)}:00…${pad2(hours[hours.length - 1]!)}:00`;
}

function listDow(dow: number[]): string {
  // Values are normalized to 0-6, so DOW_NAMES lookups are always defined.
  if (dow.length === 1) return DOW_NAMES[dow[0]!]!;
  return dow.map((d) => DOW_NAMES[d]!).join(", ");
}

function hhmm(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

// ---------------------------------------------------------------------------
// Next-run scheduling
// ---------------------------------------------------------------------------

/**
 * Compute the next `count` run timestamps (epoch ms, UTC) STRICTLY AFTER
 * `fromMs`, honoring the DOM/DOW OR rule.
 *
 * Determinism: the engine never reads the wall clock — the starting instant is
 * the caller-supplied `fromMs`. The page passes `Date.now()`; tests pass a fixed
 * value so results are reproducible.
 *
 * Algorithm: minute-granular forward scan. Cron has 1-minute resolution, so we
 * start at the minute strictly after `fromMs`, zero the seconds/millis, and walk
 * forward one minute at a time, testing each candidate against the field sets.
 * A ~50-year horizon caps the scan.
 *
 * Return contract: up to `count` timestamps. For ordinary expressions this is
 * always exactly `count`. For a valid but very low-frequency expression where
 * fewer than `count` matches exist within the horizon (e.g. `0 0 1 1 *` asked
 * for 100 runs), the partial list of matches found is returned rather than
 * throwing. The function throws ONLY when an expression yields zero matches in
 * the entire horizon — i.e. it can never fire (e.g. `0 0 30 2 *`, February 30).
 *
 * @throws RangeError if `count` is not a positive integer, or if the expression
 *   never fires within the search horizon (zero matches).
 */
export function nextRuns(expr: string, fromMs: number, count: number): number[] {
  if (!Number.isFinite(fromMs)) {
    throw new TypeError(`fromMs must be a finite number; got ${String(fromMs)}`);
  }
  if (!Number.isInteger(count) || count <= 0) {
    throw new RangeError(`count must be a positive integer; got ${String(count)}`);
  }

  const { fields } = parseCron(expr);

  const results: number[] = [];

  // Precompute restricted flags to avoid allocating Set objects in the matches loop
  const domRestricted = !coversAll(fields.dayOfMonth, 1, 31);
  const dowRestricted = !coversAll(fields.dayOfWeek, 0, 6);

  // Start at the next whole minute strictly after fromMs (UTC). Adding one
  // minute then flooring guarantees we are strictly after the input instant
  // even when fromMs already sits exactly on a minute boundary.
  let candidate = floorToMinute(fromMs) + MS_PER_MINUTE;
  const deadline = floorToMinute(fromMs) + SEARCH_HORIZON_MS;

  while (results.length < count) {
    if (candidate > deadline) {
      if (results.length === 0) {
        throw new RangeError(
          `no cron match for "${expr.trim()}" within ${SEARCH_HORIZON_YEARS} years of fromMs — the expression may never fire (e.g. an impossible day-of-month/month pair)`,
        );
      }
      break;
    }

    if (matches(candidate, fields, domRestricted, dowRestricted)) {
      results.push(candidate);
    }
    candidate += MS_PER_MINUTE;
  }

  return results;
}

/** Floor an epoch-ms instant down to the start of its UTC minute. */
function floorToMinute(ms: number): number {
  return Math.floor(ms / MS_PER_MINUTE) * MS_PER_MINUTE;
}

/** True if the UTC instant `ms` satisfies all five cron fields (with OR-day rule). */
function matches(
  ms: number,
  fields: CronFields,
  domRestricted: boolean,
  dowRestricted: boolean,
): boolean {
  const d = new Date(ms);
  const minute = d.getUTCMinutes();
  const hour = d.getUTCHours();
  const dom = d.getUTCDate();
  const month = d.getUTCMonth() + 1; // getUTCMonth is 0-based
  const dow = d.getUTCDay(); // 0 = Sunday

  if (!fields.minute.includes(minute)) return false;
  if (!fields.hour.includes(hour)) return false;
  if (!fields.month.includes(month)) return false;

  return dayMatches(dom, dow, fields, domRestricted, dowRestricted);
}

/**
 * Apply the DOM/DOW OR rule.
 *
 * `fields.dayOfMonth` and `fields.dayOfWeek` are always fully expanded, so we
 * can't tell from the sets alone whether a field was `*` (unrestricted) or an
 * explicit full enumeration. We detect "restricted" by full-coverage: a
 * day-of-month set covering all of 1-31 is treated as unrestricted, and a
 * day-of-week set covering all of 0-6 is treated as unrestricted. This matches
 * how `*` expands and is the practical Vixie behavior.
 */
function dayMatches(
  dom: number,
  dow: number,
  fields: CronFields,
  domRestricted: boolean,
  dowRestricted: boolean,
): boolean {
  const domHit = fields.dayOfMonth.includes(dom);
  const dowHit = fields.dayOfWeek.includes(dow);

  if (domRestricted && dowRestricted) {
    // OR rule: fire if EITHER the day-of-month or the day-of-week matches.
    return domHit || dowHit;
  }
  if (domRestricted) return domHit;
  if (dowRestricted) return dowHit;
  return true; // both unrestricted → every day
}

/** True if `values` includes every integer in [lo, hi]. */
function coversAll(values: number[], lo: number, hi: number): boolean {
  const expectedLength = hi - lo + 1;
  return values.length === expectedLength && values[0] === lo && values[values.length - 1] === hi;
}
