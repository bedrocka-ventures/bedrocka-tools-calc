import { describe, expect, it } from "vitest";

import { nextRuns, parseCron } from "./cron-expression";

/**
 * All timestamps are UTC. The engine never reads the wall clock; every test
 * passes a fixed `fromMs` so results are fully reproducible.
 *
 * Primary anchor instant for the scheduling tests:
 *   ANCHOR = 2026-01-01T00:00:00.000Z  →  a Thursday (UTC getUTCDay() === 4)
 *
 * Calendar facts used below, all hand-verified against the proleptic Gregorian
 * calendar (and cross-checked with `new Date(Date.UTC(...))`):
 *   - 2026-01-05 is the first Monday on/after 2026-01-01 (then 01-12, 01-19).
 *   - Sundays in Jan 2026: 01-04, 01-11, 01-18, 01-25.
 *   - 2026-02-01 is itself a Sunday.
 */
const ANCHOR = Date.UTC(2026, 0, 1, 0, 0, 0, 0); // 2026-01-01T00:00:00Z (Thu)

/** Convenience: assert a run-list against ISO-8601 UTC strings. */
function iso(ms: number): string {
  return new Date(ms).toISOString();
}

describe("parseCron — field expansion", () => {
  it("expands a fully-specified expression", () => {
    const r = parseCron("0 9 * * 1");
    expect(r.valid).toBe(true);
    expect(r.fields.minute).toEqual([0]);
    expect(r.fields.hour).toEqual([9]);
    expect(r.fields.dayOfMonth).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(r.fields.month).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(r.fields.dayOfWeek).toEqual([1]); // Monday only
  });

  it("expands a step token */15 to [0,15,30,45]", () => {
    const r = parseCron("*/15 * * * *");
    expect(r.fields.minute).toEqual([0, 15, 30, 45]);
  });

  it("expands a range 9-17 inclusively", () => {
    const r = parseCron("0 9-17 * * 1-5");
    expect(r.fields.hour).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(r.fields.dayOfWeek).toEqual([1, 2, 3, 4, 5]); // Mon–Fri
  });

  it("expands a list with mixed ranges and steps", () => {
    // minute: 0, 30 ; hour 0; every day; months 1,6,12
    const r = parseCron("0,30 0 * 1,6,12 *");
    expect(r.fields.minute).toEqual([0, 30]);
    expect(r.fields.month).toEqual([1, 6, 12]);
  });

  it("expands a stepped range 0-30/10 → [0,10,20,30]", () => {
    const r = parseCron("0-30/10 * * * *");
    expect(r.fields.minute).toEqual([0, 10, 20, 30]);
  });

  it("expands a bare-value step 5/15 in the minute field → [5,20,35,50]", () => {
    // Vixie semantics: a/n means "from a to the field max, stepped by n".
    const r = parseCron("5/15 * * * *");
    expect(r.fields.minute).toEqual([5, 20, 35, 50]);
  });

  it("expands a bare-value step 5/1 in the minute field → [5,6,7,...,59]", () => {
    const r = parseCron("5/1 * * * *");
    expect(r.fields.minute.length).toBe(55); // 5 to 59 inclusive
  });

  it("accepts 7 as Sunday and normalizes it to 0", () => {
    const r = parseCron("0 0 * * 7");
    expect(r.fields.dayOfWeek).toEqual([0]); // 7 → 0 (Sunday)
  });

  it("normalizes a 0,7 list to a single Sunday entry", () => {
    const r = parseCron("0 0 * * 0,7");
    expect(r.fields.dayOfWeek).toEqual([0]);
  });
});

describe("parseCron — descriptions", () => {
  it("describes a single clock time on Monday", () => {
    expect(parseCron("0 9 * * 1").description).toBe("At 09:00, on Monday");
  });

  it("describes every-N-minutes", () => {
    expect(parseCron("*/15 * * * *").description).toBe("Every 15 minutes");
  });

  it("describes first-of-month midnight", () => {
    expect(parseCron("0 0 1 * *").description).toBe("At 00:00, on day-of-month 1");
  });

  it("makes the DOM/DOW OR rule explicit in the description", () => {
    expect(parseCron("0 0 1 * 0").description).toBe("At 00:00, on day-of-month 1 or Sunday");
  });
});

describe("parseCron — invalid input throws", () => {
  it("throws RangeError on minute 60 (out of range)", () => {
    expect(() => parseCron("60 * * * *")).toThrow(RangeError);
  });

  it("throws RangeError on month 13 (out of range)", () => {
    expect(() => parseCron("0 0 1 13 *")).toThrow(RangeError);
  });

  it("throws RangeError on a non-numeric token", () => {
    expect(() => parseCron("abc * * * *")).toThrow(RangeError);
  });

  it("throws RangeError on the wrong field count (4 fields)", () => {
    expect(() => parseCron("0 9 * *")).toThrow(RangeError);
  });

  it("throws RangeError on the wrong field count (6 fields — Quartz not supported)", () => {
    expect(() => parseCron("0 0 9 * * 1")).toThrow(RangeError);
  });

  it("throws RangeError on an inverted range 17-9", () => {
    expect(() => parseCron("0 17-9 * * *")).toThrow(RangeError);
  });

  it("throws RangeError on a zero step */0", () => {
    expect(() => parseCron("*/0 * * * *")).toThrow(RangeError);
  });

  it("throws RangeError on day-of-week 8 (above the 0-7 alias range)", () => {
    expect(() => parseCron("0 0 * * 8")).toThrow(RangeError);
  });

  it("throws TypeError on non-string input", () => {
    // @ts-expect-error — deliberately passing a wrong type to test the guard.
    expect(() => parseCron(42)).toThrow(TypeError);
  });
});

describe("nextRuns — 0 9 * * 1 (09:00 on Mondays)", () => {
  // From ANCHOR (Thu 2026-01-01T00:00Z) the next three Monday-09:00 runs are
  // 2026-01-05, 2026-01-12, 2026-01-19 — all at 09:00:00Z.
  const runs = nextRuns("0 9 * * 1", ANCHOR, 3);

  it("returns the next three Monday 09:00 UTC runs", () => {
    expect(runs.map(iso)).toEqual([
      "2026-01-05T09:00:00.000Z",
      "2026-01-12T09:00:00.000Z",
      "2026-01-19T09:00:00.000Z",
    ]);
  });

  it("every run is strictly after fromMs", () => {
    expect(runs.every((t) => t > ANCHOR)).toBe(true);
  });
});

describe("nextRuns — */15 * * * * (every 15 minutes)", () => {
  it("returns the next quarter-hour boundaries after 00:07", () => {
    // From 2026-01-01T00:07:00Z the next three are :15, :30, :45.
    const from = Date.UTC(2026, 0, 1, 0, 7, 0);
    const runs = nextRuns("*/15 * * * *", from, 3);
    expect(runs.map(iso)).toEqual([
      "2026-01-01T00:15:00.000Z",
      "2026-01-01T00:30:00.000Z",
      "2026-01-01T00:45:00.000Z",
    ]);
  });

  it("a fromMs exactly on a boundary returns the NEXT boundary (strictly after)", () => {
    // 00:15:00 → next is 00:30:00, never 00:15:00 again.
    const from = Date.UTC(2026, 0, 1, 0, 15, 0);
    const runs = nextRuns("*/15 * * * *", from, 1);
    expect(iso(runs[0]!)).toBe("2026-01-01T00:30:00.000Z");
  });
});

describe("nextRuns — 0 0 1 * * (midnight on the 1st of each month)", () => {
  it("skips the already-passed 2026-01-01 and returns Feb, Mar", () => {
    // ANCHOR is exactly 2026-01-01T00:00:00Z, so strictly-after starts at Feb.
    const runs = nextRuns("0 0 1 * *", ANCHOR, 2);
    expect(runs.map(iso)).toEqual(["2026-02-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z"]);
  });
});

describe("nextRuns — 0 9-17 * * 1-5 (top of the hour, 9–17, weekdays)", () => {
  it("first run is 09:00 on the anchor Thursday (a weekday)", () => {
    const runs = nextRuns("0 9-17 * * 1-5", ANCHOR, 1);
    expect(iso(runs[0]!)).toBe("2026-01-01T09:00:00.000Z");
  });

  it("walks through the hourly slots within a weekday", () => {
    const runs = nextRuns("0 9-17 * * 1-5", ANCHOR, 3);
    expect(runs.map(iso)).toEqual([
      "2026-01-01T09:00:00.000Z",
      "2026-01-01T10:00:00.000Z",
      "2026-01-01T11:00:00.000Z",
    ]);
  });
});

describe("nextRuns — DOM/DOW OR rule (0 0 1 * 0)", () => {
  // Both day-of-month (1) and day-of-week (Sunday) are restricted, so a run
  // fires on the 1st of the month OR on any Sunday — whichever comes first.
  // From ANCHOR (Thu 2026-01-01T00:00Z, strictly after) the Sundays in Jan are
  // 01-04, 01-11, 01-18, 01-25; Feb 1 is itself a Sunday too.
  const runs = nextRuns("0 0 1 * 0", ANCHOR, 5);

  it("fires on every Sunday OR the 1st (whichever matches)", () => {
    expect(runs.map(iso)).toEqual([
      "2026-01-04T00:00:00.000Z", // Sunday
      "2026-01-11T00:00:00.000Z", // Sunday
      "2026-01-18T00:00:00.000Z", // Sunday
      "2026-01-25T00:00:00.000Z", // Sunday
      "2026-02-01T00:00:00.000Z", // 1st of month (and also a Sunday here)
    ]);
  });

  it("includes a 1st-of-month that is NOT a Sunday", () => {
    // 2026-03-01 is a Sunday, but 2026-04-01 is a Wednesday — it must still fire
    // because day-of-month=1 matches under the OR rule.
    const apr1 = Date.UTC(2026, 3, 1, 0, 0, 0);
    expect(new Date(apr1).getUTCDay()).not.toBe(0); // confirm it's not Sunday
    const many = nextRuns("0 0 1 * 0", Date.UTC(2026, 2, 2, 0, 0, 0), 40);
    expect(many.map(iso)).toContain("2026-04-01T00:00:00.000Z");
  });
});

describe("nextRuns — guards and impossible schedules", () => {
  it("throws RangeError when count is not a positive integer", () => {
    expect(() => nextRuns("0 9 * * 1", ANCHOR, 0)).toThrow(RangeError);
    expect(() => nextRuns("0 9 * * 1", ANCHOR, -1)).toThrow(RangeError);
    expect(() => nextRuns("0 9 * * 1", ANCHOR, 1.5)).toThrow(RangeError);
  });

  it("throws RangeError for an impossible day/month pair (Feb 30)", () => {
    // Feb 30 never exists, so no match is found within the 5-year horizon.
    expect(() => nextRuns("0 0 30 2 *", ANCHOR, 1)).toThrow(RangeError);
  });

  it("does not throw when finding valid runs for a low-frequency cron (e.g. annual) even if the requested count exceeds the 5-year horizon matches", () => {
    // 0 0 1 1 * fires once a year (on Jan 1st).
    // In a 5-year window, there are at most 5 matches.
    // If we request count = 10, it should return the matches it found (5) or not crash.
    // But currently it throws RangeError.
    const runs = nextRuns("0 0 1 1 *", ANCHOR, 10);
    expect(runs.length).toBeGreaterThanOrEqual(5);
  });
});
