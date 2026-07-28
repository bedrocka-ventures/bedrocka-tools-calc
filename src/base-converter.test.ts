import { describe, expect, it } from "vitest";

import {
  MAX_SAFE_VALUE,
  convertBase,
  decodeBase64,
  encodeBase64,
  type BaseConvertResult,
} from "./base-converter";

/**
 * Hand-verified reference values:
 *   255  → hex ff · bin 11111111 · oct 377
 *   3735928559 (0xDEADBEEF) → bin 11011110101011011011111011101111 · oct 33653337357
 *   base-36 "Z" = 35 → dec 35 · hex 23
 *   base-36 "10" = 36 → dec 36 · hex 24
 */

describe("convertBase — decimal → all bases (hand-verified)", () => {
  const r: BaseConvertResult = convertBase({ value: "255", fromBase: 10 });

  it("255 renders correctly in every canonical base", () => {
    expect(r.decimal).toBe(255);
    expect(r.hex).toBe("ff");
    expect(r.binary).toBe("11111111");
    expect(r.octal).toBe("377");
    expect(r.decimalStr).toBe("255");
  });

  it("representations array covers bases 2, 8, 10, 16 with labels", () => {
    expect(r.representations.map((x) => x.base)).toEqual([2, 8, 10, 16]);
    expect(r.representations.map((x) => x.value)).toEqual(["11111111", "377", "255", "ff"]);
    expect(r.representations[3]?.label).toBe("Hexadecimal");
  });

  it("0xDEADBEEF (hex, prefixed) → decimal 3735928559 and matching bin/oct", () => {
    const d = convertBase({ value: "0xDEADBEEF", fromBase: 16 });
    expect(d.decimal).toBe(3_735_928_559);
    expect(d.hex).toBe("deadbeef");
    expect(d.binary).toBe("11011110101011011011111011101111");
    expect(d.octal).toBe("33653337357");
  });
});

describe("convertBase — prefixes, case, underscores, whitespace", () => {
  it("hex with 0x prefix and uppercase digits parses", () => {
    expect(convertBase({ value: "0xFF", fromBase: 16 }).decimal).toBe(255);
    expect(convertBase({ value: "FF", fromBase: 16 }).decimal).toBe(255);
  });

  it("binary 0b prefix parses", () => {
    expect(convertBase({ value: "0b1010", fromBase: 2 }).decimal).toBe(10);
  });

  it("octal 0o prefix parses", () => {
    expect(convertBase({ value: "0o17", fromBase: 8 }).decimal).toBe(15);
  });

  it("surrounding whitespace and digit-group underscores are ignored", () => {
    expect(convertBase({ value: "  1111_1111 ", fromBase: 2 }).decimal).toBe(255);
  });
});

describe("convertBase — base 36", () => {
  it("'Z' in base 36 is 35", () => {
    const r = convertBase({ value: "Z", fromBase: 36 });
    expect(r.decimal).toBe(35);
    expect(r.hex).toBe("23");
  });

  it("'10' in base 36 is 36 (lowercase round-trips back via toString)", () => {
    const r = convertBase({ value: "10", fromBase: 36 });
    expect(r.decimal).toBe(36);
    expect(r.hex).toBe("24");
    // sanity: 36 rendered back in base 36 is "10"
    expect((36).toString(36)).toBe("10");
  });
});

describe("convertBase — validation", () => {
  it("throws RangeError on an illegal digit for the base", () => {
    // '2' is illegal in binary; '8' is illegal in octal; 'G' is illegal in hex.
    expect(() => convertBase({ value: "102", fromBase: 2 })).toThrow(RangeError);
    expect(() => convertBase({ value: "8", fromBase: 8 })).toThrow(RangeError);
    expect(() => convertBase({ value: "1G", fromBase: 16 })).toThrow(RangeError);
  });

  it("throws RangeError on an out-of-range base (<2 or >36)", () => {
    expect(() => convertBase({ value: "10", fromBase: 1 })).toThrow(RangeError);
    expect(() => convertBase({ value: "10", fromBase: 37 })).toThrow(RangeError);
    expect(() => convertBase({ value: "10", fromBase: 10.5 })).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite base", () => {
    expect(() => convertBase({ value: "10", fromBase: NaN })).toThrow(TypeError);
  });

  it("throws RangeError on empty input or negative values", () => {
    expect(() => convertBase({ value: "   ", fromBase: 10 })).toThrow(RangeError);
    expect(() => convertBase({ value: "-5", fromBase: 10 })).toThrow(RangeError);
  });

  it("throws RangeError when the parsed value exceeds MAX_SAFE_VALUE", () => {
    // MAX_SAFE_VALUE in decimal is 9007199254740991; one more digit overflows.
    const tooBig = String(MAX_SAFE_VALUE) + "0"; // ×10, well past the limit
    expect(() => convertBase({ value: tooBig, fromBase: 10 })).toThrow(RangeError);
    // Exactly MAX_SAFE_VALUE is still allowed.
    expect(convertBase({ value: String(MAX_SAFE_VALUE), fromBase: 10 }).decimal).toBe(
      MAX_SAFE_VALUE,
    );
  });

  it("handles zero", () => {
    const r = convertBase({ value: "0", fromBase: 10 });
    expect(r.decimal).toBe(0);
    expect(r.binary).toBe("0");
    expect(r.hex).toBe("0");
  });
});

describe("encodeBase64 / decodeBase64 — RFC 4648 round-trips", () => {
  it("encodes the canonical 'Man' → 'TWFu' (no padding, 3 bytes)", () => {
    expect(encodeBase64("Man")).toBe("TWFu");
  });

  it("pads correctly for 1- and 2-byte remainders", () => {
    expect(encodeBase64("M")).toBe("TQ=="); // 1 byte → 2 pad
    expect(encodeBase64("Ma")).toBe("TWE="); // 2 bytes → 1 pad
  });

  it("round-trips ASCII text", () => {
    const text = "Hello, World!";
    expect(decodeBase64(encodeBase64(text))).toBe(text);
  });

  it("round-trips a multibyte Unicode string via UTF-8", () => {
    const text = "héllo · 世界 · 🚀";
    const encoded = encodeBase64(text);
    expect(decodeBase64(encoded)).toBe(text);
  });

  it("decodes a known fixture", () => {
    expect(decodeBase64("SGVsbG8=")).toBe("Hello");
  });

  it("ignores whitespace inside the encoded payload", () => {
    expect(decodeBase64("SGVs\nbG8=")).toBe("Hello");
  });

  it("empty string round-trips to empty", () => {
    expect(encodeBase64("")).toBe("");
    expect(decodeBase64("")).toBe("");
  });
});

describe("decodeBase64 — validation", () => {
  it("throws RangeError on an illegal character", () => {
    expect(() => decodeBase64("****")).toThrow(RangeError);
  });

  it("throws RangeError on a length that is not a multiple of 4", () => {
    expect(() => decodeBase64("SGVsbG")).toThrow(RangeError);
  });

  it("throws RangeError on misplaced padding", () => {
    expect(() => decodeBase64("SG=sbG8=")).toThrow(RangeError);
    expect(() => decodeBase64("SGVsbG===")).toThrow(RangeError);
  });

  it("throws TypeError on non-string input", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => decodeBase64(123 as any)).toThrow(TypeError);
  });
});
