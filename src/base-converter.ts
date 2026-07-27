/**
 * Number-base converter + Base64 codec — a pure-math developer utility.
 *
 * This is a DEVELOPER UTILITY (NOT YMYL): deterministic radix conversion and
 * RFC 4648 Base64 encoding/decoding. Accuracy still matters — a wrong byte in a
 * memory address or a corrupted Base64 payload is a real bug — so every input is
 * validated and every illegal state throws a typed error rather than producing a
 * silently-wrong value.
 *
 * The two pieces:
 *
 *   1. convertBase — parse a string in any base 2–36 into a non-negative
 *      integer, then render that integer in binary (2), octal (8), decimal (10),
 *      and lowercase hexadecimal (16). Parsing uses positional notation
 *      (Horner's method: value = Σ digit_i × base^i); rendering uses
 *      Number.prototype.toString(radix). Inputs are limited to
 *      Number.MAX_SAFE_INTEGER (2^53 − 1 = 9_007_199_254_740_991) because beyond
 *      that the IEEE-754 double underlying a JS `number` can no longer represent
 *      consecutive integers exactly — so we throw rather than return an
 *      off-by-one result.
 *
 *   2. encodeBase64 / decodeBase64 — RFC 4648 standard alphabet, UTF-8 text in
 *      and out. Implemented over TextEncoder / TextDecoder + a manual 3-byte →
 *      4-char transform, so the same code runs in both the browser and Node
 *      without Buffer or btoa/atob (which mishandle non-Latin1 bytes anyway).
 *
 * Sources:
 *   - ECMA-262 — Number.prototype.toString(radix) (radix 2–36, lowercase digits):
 *       https://tc39.es/ecma262/#sec-number.prototype.tostring
 *   - RFC 4648 — The Base16, Base32, and Base64 Data Encodings (§4 Base64,
 *     standard alphabet, `=` padding):
 *       https://datatracker.ietf.org/doc/html/rfc4648
 *   - MDN — Number.prototype.toString() radix semantics:
 *       https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/toString
 *   - Donald Knuth, TAOCP Vol. 2 §4.4 — Radix Conversion (Horner's method /
 *     repeated division):
 *       https://www.informit.com/store/art-of-computer-programming-volume-2-seminumerical-9780201896848
 */

/** Largest integer value `convertBase` will parse. Beyond this an IEEE-754 double
 *  can no longer represent consecutive integers exactly, so we refuse to guess. */
export const MAX_SAFE_VALUE = Number.MAX_SAFE_INTEGER; // 9_007_199_254_740_991

/** The four canonical bases this tool always renders. */
const RENDER_BASES = [2, 8, 10, 16] as const;

const BASE_LABEL: Record<number, string> = {
  2: "Binary",
  8: "Octal",
  10: "Decimal",
  16: "Hexadecimal",
};

export interface BaseConvertInputs {
  /** The value to convert, as a string. Optional 0x / 0b / 0o prefix and
   *  upper/lower case are accepted. Underscores and surrounding whitespace are
   *  ignored. */
  value: string;
  /** The base the input is written in. Must be an integer in [2, 36]. */
  fromBase: number;
}

export interface BaseConvertResult {
  /** The parsed value as a JS number (safe-integer range). */
  decimal: number;
  /** Value rendered in base 2. */
  binary: string;
  /** Value rendered in base 8. */
  octal: string;
  /** Value rendered in base 10 (string form, for symmetry with the others). */
  decimalStr: string;
  /** Value rendered in base 16, lowercase. */
  hex: string;
  /** Per-base rows for the canonical render bases [2, 8, 10, 16]. */
  representations: { base: number; label: string; value: string }[];
}

/**
 * Parse `inputs.value` (written in `inputs.fromBase`) and render it in bases
 * 2/8/10/16.
 *
 * @throws {TypeError}  if `value` is not a string or `fromBase` is not finite.
 * @throws {RangeError} if `fromBase` is not an integer in [2, 36], if the value
 *   is empty / negative / contains an illegal digit for the base, or if the
 *   parsed magnitude exceeds {@link MAX_SAFE_VALUE}.
 */
export function convertBase(inputs: BaseConvertInputs): BaseConvertResult {
  const { value, fromBase } = inputs;

  // --- Validation: fromBase ----------------------------------------------
  if (typeof fromBase !== "number" || Number.isNaN(fromBase) || !Number.isFinite(fromBase)) {
    throw new TypeError(`fromBase must be a finite number; got ${String(fromBase)}`);
  }
  if (!Number.isInteger(fromBase) || fromBase < 2 || fromBase > 36) {
    throw new RangeError(`fromBase must be an integer between 2 and 36; got ${fromBase}`);
  }

  // --- Validation: value -------------------------------------------------
  if (typeof value !== "string") {
    throw new TypeError(`value must be a string; got ${String(value)}`);
  }

  // Normalize: trim, drop digit-group underscores, uppercase, strip a leading
  // base prefix when it matches the declared fromBase (0x→16, 0b→2, 0o→8).
  let normalized = value.trim().replace(/_/g, "").toUpperCase();
  if (normalized.length === 0) {
    throw new RangeError("value is empty — enter a number to convert");
  }
  normalized = stripBasePrefix(normalized, fromBase);
  if (normalized.length === 0) {
    throw new RangeError("value contains only a base prefix with no digits");
  }
  if (normalized.startsWith("-")) {
    throw new RangeError("value must be a non-negative integer; negatives are not supported");
  }

  // --- Validation: every digit is legal for fromBase, then parse ----------
  // Horner's method (Knuth TAOCP §4.4): acc = acc*base + digit, left→right.
  let acc = 0;
  for (const ch of normalized) {
    const digit = digitValue(ch);
    if (digit < 0 || digit >= fromBase) {
      throw new RangeError(
        `illegal digit "${ch}" for base ${fromBase} ` +
          `(valid digits: ${legalDigitRange(fromBase)})`,
      );
    }
    acc = acc * fromBase + digit;
    if (acc > MAX_SAFE_VALUE) {
      throw new RangeError(
        `value exceeds the maximum safe integer (${MAX_SAFE_VALUE}); ` +
          `larger values can't be represented exactly by a JavaScript number`,
      );
    }
  }

  // --- Render in the canonical bases -------------------------------------
  const representations = RENDER_BASES.map((base) => ({
    base,
    label: BASE_LABEL[base] ?? `Base ${base}`,
    value: acc.toString(base),
  }));

  return {
    decimal: acc,
    binary: acc.toString(2),
    octal: acc.toString(8),
    decimalStr: acc.toString(10),
    hex: acc.toString(16),
    representations,
  };
}

// ---------- Base64 (RFC 4648 §4, standard alphabet) ----------------------

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Reverse lookup: char → 6-bit value (−1 for non-alphabet chars). */
const B64_LOOKUP: Record<string, number> = (() => {
  const m: Record<string, number> = {};
  for (let i = 0; i < B64_ALPHABET.length; i++) {
    const ch = B64_ALPHABET[i];
    if (ch !== undefined) m[ch] = i;
  }
  return m;
})();

/**
 * Encode UTF-8 text to standard Base64 (RFC 4648 §4), with `=` padding.
 * Works in browser + Node via TextEncoder (no Buffer, no btoa).
 *
 * @throws {TypeError} if `text` is not a string.
 */
export function encodeBase64(text: string): string {
  if (typeof text !== "string") {
    throw new TypeError(`text must be a string; got ${String(text)}`);
  }
  const bytes = new TextEncoder().encode(text);
  let out = "";

  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const remaining = bytes.length - i; // 1, 2, or ≥3

    const triple = (b0 << 16) | (b1 << 8) | b2;
    const c0 = B64_ALPHABET[(triple >> 18) & 0x3f];
    const c1 = B64_ALPHABET[(triple >> 12) & 0x3f];
    const c2 = B64_ALPHABET[(triple >> 6) & 0x3f];
    const c3 = B64_ALPHABET[triple & 0x3f];

    if (remaining === 1) {
      out += `${c0}${c1}==`;
    } else if (remaining === 2) {
      out += `${c0}${c1}${c2}=`;
    } else {
      out += `${c0}${c1}${c2}${c3}`;
    }
  }

  return out;
}

/**
 * Decode standard Base64 (RFC 4648 §4) back to UTF-8 text. Validates the
 * alphabet, length, and padding. Whitespace inside the input is ignored
 * (line breaks are common in MIME-wrapped Base64).
 *
 * @throws {TypeError}  if `b64` is not a string.
 * @throws {RangeError} on illegal characters, bad length, or malformed padding.
 */
export function decodeBase64(b64: string): string {
  if (typeof b64 !== "string") {
    throw new TypeError(`b64 must be a string; got ${String(b64)}`);
  }

  // Drop all whitespace (RFC 2045 line wrapping) but keep `=` padding.
  const clean = b64.replace(/\s+/g, "");
  if (clean.length === 0) return "";

  if (clean.length % 4 !== 0) {
    throw new RangeError(
      `invalid Base64 length ${clean.length}: standard Base64 must be a multiple of 4 characters`,
    );
  }

  // Padding may only appear as the final 1 or 2 chars.
  const padMatch = /=*$/.exec(clean);
  const padLen = padMatch ? padMatch[0].length : 0;
  if (padLen > 2) {
    throw new RangeError(`invalid Base64 padding: at most two "=" characters are allowed`);
  }
  const body = clean.slice(0, clean.length - padLen);
  if (body.includes("=")) {
    throw new RangeError(`invalid Base64: "=" padding may only appear at the end`);
  }

  for (const ch of body) {
    if (!(ch in B64_LOOKUP)) {
      throw new RangeError(
        `illegal Base64 character "${ch}" (RFC 4648 standard alphabet expected)`,
      );
    }
  }

  // Decode 4 chars → 3 bytes; trim the bytes the padding accounts for.
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const isLast = i + 4 >= clean.length;
    const n0 = B64_LOOKUP[clean[i] as string] ?? 0;
    const n1 = B64_LOOKUP[clean[i + 1] as string] ?? 0;
    const ch2 = clean[i + 2] as string;
    const ch3 = clean[i + 3] as string;
    const n2 = ch2 === "=" ? 0 : (B64_LOOKUP[ch2] ?? 0);
    const n3 = ch3 === "=" ? 0 : (B64_LOOKUP[ch3] ?? 0);

    const triple = (n0 << 18) | (n1 << 12) | (n2 << 6) | n3;
    out.push((triple >> 16) & 0xff);
    if (!isLast || padLen < 2) out.push((triple >> 8) & 0xff);
    if (!isLast || padLen < 1) out.push(triple & 0xff);
  }

  return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(out));
}

// ---------- helpers -----------------------------------------------------

/** Strip a `0x`/`0b`/`0o` prefix from `s` (already uppercased) only when it
 *  matches the declared base (16/2/8). Other prefixes are left as digits so an
 *  illegal-digit error is raised naturally. */
function stripBasePrefix(s: string, base: number): string {
  if (base === 16 && s.startsWith("0X")) return s.slice(2);
  if (base === 2 && s.startsWith("0B")) return s.slice(2);
  if (base === 8 && s.startsWith("0O")) return s.slice(2);
  return s;
}

/** Map an uppercase digit char to its value: '0'-'9' → 0-9, 'A'-'Z' → 10-35.
 *  Returns −1 for anything else. */
function digitValue(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48; // '0'–'9'
  if (code >= 65 && code <= 90) return code - 65 + 10; // 'A'–'Z'
  return -1;
}

/** Human-readable description of the legal digit set for a base. */
function legalDigitRange(base: number): string {
  if (base <= 10) return `0–${base - 1}`;
  const lastLetter = String.fromCharCode(65 + (base - 11)); // base 11 → 'A', 16 → 'F'
  return `0–9 and A–${lastLetter}`;
}
