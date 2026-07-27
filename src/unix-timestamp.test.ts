import { describe, expect, it } from "vitest";

import { convertTimestamp, parseToTimestamp } from "./unix-timestamp";

/**
 * Hand-verified fixtures (all UTC):
 *
 *   epoch 0 s         → 1970-01-01T00:00:00.000Z   (Thursday)
 *   epoch 1700000000s → 2023-11-14T22:13:20.000Z   (Tuesday)
 *     check: 1700000000 / 86400 = 19675.925… days after the epoch.
 *     1970-01-01 was a Thursday (day 4); 19675 mod 7 = 4 ⇒ +4 from Thursday
 *     wraps to Tuesday. ✓
 *
 *   epoch 1700000000000 ms is the SAME instant as 1700000000 s.
 *   epoch -1 s        → 1969-12-31T23:59:59.000Z   (Wednesday)
 */

describe("convertTimestamp — the Unix epoch (0)", () => {
  const r = convertTimestamp({ value: 0, unit: "s" });

  it("epoch 0 seconds is 1970-01-01T00:00:00.000Z", () => {
    expect(r.iso8601).toBe("1970-01-01T00:00:00.000Z");
  });

  it("epoch 0 is a Thursday (UTC)", () => {
    expect(r.dayOfWeek).toBe("Thursday");
  });

  it("epoch 0 normalizes to 0 s and 0 ms", () => {
    expect(r.epochSeconds).toBe(0);
    expect(r.epochMillis).toBe(0);
  });

  it("epoch 0 human UTC string is well-formed", () => {
    expect(r.utcString).toBe("Thu, 01 Jan 1970 00:00:00 UTC");
  });

  it("relative is null when nowMs is not provided", () => {
    expect(r.relative).toBeNull();
  });
});

describe("convertTimestamp — known epoch 1700000000", () => {
  const r = convertTimestamp({ value: 1_700_000_000, unit: "s" });

  it("converts to 2023-11-14T22:13:20.000Z", () => {
    expect(r.iso8601).toBe("2023-11-14T22:13:20.000Z");
  });

  it("is a Tuesday (UTC)", () => {
    expect(r.dayOfWeek).toBe("Tuesday");
  });

  it("reports epoch in both seconds and milliseconds", () => {
    expect(r.epochSeconds).toBe(1_700_000_000);
    expect(r.epochMillis).toBe(1_700_000_000_000);
  });
});

describe("convertTimestamp — seconds vs milliseconds unit", () => {
  it("the same instant is produced from s and ms inputs", () => {
    const fromSeconds = convertTimestamp({ value: 1_700_000_000, unit: "s" });
    const fromMillis = convertTimestamp({ value: 1_700_000_000_000, unit: "ms" });
    expect(fromMillis.iso8601).toBe(fromSeconds.iso8601);
    expect(fromMillis.epochSeconds).toBe(fromSeconds.epochSeconds);
    expect(fromMillis.epochMillis).toBe(fromSeconds.epochMillis);
  });

  it("ms-unit input keeps sub-second precision in the ISO string", () => {
    // 1700000000123 ms → .123 fractional seconds.
    const r = convertTimestamp({ value: 1_700_000_000_123, unit: "ms" });
    expect(r.iso8601).toBe("2023-11-14T22:13:20.123Z");
    expect(r.epochMillis).toBe(1_700_000_000_123);
  });
});

describe("convertTimestamp — pre-1970 (negative) timestamps", () => {
  const r = convertTimestamp({ value: -1, unit: "s" });

  it("epoch -1 s is 1969-12-31T23:59:59.000Z", () => {
    expect(r.iso8601).toBe("1969-12-31T23:59:59.000Z");
  });

  it("epoch -1 s is a Wednesday (UTC)", () => {
    expect(r.dayOfWeek).toBe("Wednesday");
  });
});

describe("convertTimestamp — relative phrasing vs injected nowMs", () => {
  // Reference "now": 2023-11-14T22:13:20Z == 1_700_000_000_000 ms.
  const NOW = 1_700_000_000_000;

  it("computes a past phrase (days ago)", () => {
    // 3 days earlier.
    const r = convertTimestamp({
      value: 1_700_000_000 - 3 * 86_400,
      unit: "s",
      nowMs: NOW,
    });
    expect(r.relative).toBe("3 days ago");
  });

  it("computes a future phrase (in hours)", () => {
    // 2 hours later.
    const r = convertTimestamp({
      value: 1_700_000_000 + 2 * 3_600,
      unit: "s",
      nowMs: NOW,
    });
    expect(r.relative).toBe("in 2 hours");
  });

  it("singularizes a one-unit phrase", () => {
    const r = convertTimestamp({
      value: 1_700_000_000 - 86_400,
      unit: "s",
      nowMs: NOW,
    });
    expect(r.relative).toBe("1 day ago");
  });

  it("reports 'just now' for sub-second deltas", () => {
    const r = convertTimestamp({ value: 1_700_000_000, unit: "s", nowMs: NOW });
    expect(r.relative).toBe("just now");
  });
});

describe("convertTimestamp — input validation", () => {
  it("throws TypeError on NaN value", () => {
    expect(() => convertTimestamp({ value: Number.NaN, unit: "s" })).toThrow(TypeError);
  });

  it("throws TypeError on infinite value", () => {
    expect(() => convertTimestamp({ value: Number.POSITIVE_INFINITY, unit: "s" })).toThrow(
      TypeError,
    );
  });

  it("throws TypeError on an invalid unit", () => {
    expect(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      convertTimestamp({ value: 0, unit: "minutes" as any }),
    ).toThrow(TypeError);
  });

  it("throws RangeError when the instant is out of the representable range", () => {
    // 1e16 seconds → 1e19 ms, far past ±8.64e15 ms.
    expect(() => convertTimestamp({ value: 1e16, unit: "s" })).toThrow(RangeError);
  });

  it("throws TypeError when nowMs is provided but not finite", () => {
    expect(() => convertTimestamp({ value: 0, unit: "s", nowMs: Number.NaN })).toThrow(TypeError);
  });
});

describe("parseToTimestamp — ISO → epoch", () => {
  it("parses the epoch start to 0", () => {
    const r = parseToTimestamp("1970-01-01T00:00:00Z");
    expect(r.epochMillis).toBe(0);
    expect(r.epochSeconds).toBe(0);
  });

  it("parses a known RFC 3339 string to its epoch", () => {
    const r = parseToTimestamp("2023-11-14T22:13:20Z");
    expect(r.epochSeconds).toBe(1_700_000_000);
    expect(r.epochMillis).toBe(1_700_000_000_000);
  });

  it("round-trips convert → parse", () => {
    const converted = convertTimestamp({ value: 1_700_000_000, unit: "s" });
    const parsed = parseToTimestamp(converted.iso8601);
    expect(parsed.epochSeconds).toBe(1_700_000_000);
  });

  it("honors a non-UTC offset (RFC 3339 ±HH:mm)", () => {
    // 17:13:20 at -05:00 is the same instant as 22:13:20Z.
    const r = parseToTimestamp("2023-11-14T17:13:20-05:00");
    expect(r.epochSeconds).toBe(1_700_000_000);
  });

  it("throws TypeError when given a non-string", () => {
    expect(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      parseToTimestamp(12345 as any),
    ).toThrow(TypeError);
  });

  it("throws RangeError on an unparseable string", () => {
    expect(() => parseToTimestamp("not-a-date")).toThrow(RangeError);
  });

  it("throws RangeError on an empty string", () => {
    expect(() => parseToTimestamp("   ")).toThrow(RangeError);
  });
});
