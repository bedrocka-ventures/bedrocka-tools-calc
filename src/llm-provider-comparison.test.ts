import { describe, expect, it } from "vitest";

import { compareLlmProviders, type ProviderComparisonResult } from "./llm-provider-comparison";

/**
 * Hand-verified reference scenario (used by several tests below):
 *   inputTokensPerRequest  = 1,000
 *   outputTokensPerRequest =   500
 *   monthlyRequests        = 10,000
 *
 * Per-request cost = in/1e6 × inPrice + out/1e6 × outPrice
 *
 *   Sonnet  ($3 in / $15 out): 0.003   + 0.0075  = 0.0105   → ×10,000 = $105.00
 *   GPT-mini($0.15 / $0.60)  : 0.00015 + 0.0003  = 0.00045  → ×10,000 =   $4.50
 *   Flash   ($0.075 / $0.30) : 0.000075+ 0.00015 = 0.000225 → ×10,000 =   $2.25
 *
 *   cheapest          = Flash ($2.25)
 *   most expensive    = Sonnet ($105.00)
 *   maxMonthlySavings = 105.00 − 2.25 = $102.75
 */
const THREE_PROVIDERS = {
  providers: [
    { name: "Claude 3.5 Sonnet", inputPricePerM: 3, outputPricePerM: 15 },
    { name: "GPT-4o mini", inputPricePerM: 0.15, outputPricePerM: 0.6 },
    { name: "Gemini Flash", inputPricePerM: 0.075, outputPricePerM: 0.3 },
  ],
  inputTokensPerRequest: 1_000,
  outputTokensPerRequest: 500,
  monthlyRequests: 10_000,
};

describe("compareLlmProviders — hand-verified three-provider scenario", () => {
  const r: ProviderComparisonResult = compareLlmProviders(THREE_PROVIDERS);

  it("ranks rows cheapest → most expensive", () => {
    expect(r.rows.map((x) => x.name)).toEqual(["Gemini Flash", "GPT-4o mini", "Claude 3.5 Sonnet"]);
  });

  it("identifies the cheapest and most expensive providers", () => {
    expect(r.cheapest).toBe("Gemini Flash");
    expect(r.mostExpensive).toBe("Claude 3.5 Sonnet");
  });

  it("computes per-request cost for each provider", () => {
    const byName = Object.fromEntries(r.rows.map((x) => [x.name, x]));
    expect(byName["Gemini Flash"]?.costPerRequest).toBeCloseTo(0.000225, 9);
    expect(byName["GPT-4o mini"]?.costPerRequest).toBeCloseTo(0.00045, 9);
    expect(byName["Claude 3.5 Sonnet"]?.costPerRequest).toBeCloseTo(0.0105, 9);
  });

  it("computes monthly cost for each provider", () => {
    const byName = Object.fromEntries(r.rows.map((x) => [x.name, x]));
    expect(byName["Gemini Flash"]?.monthlyCost).toBe(2.25);
    expect(byName["GPT-4o mini"]?.monthlyCost).toBe(4.5);
    expect(byName["Claude 3.5 Sonnet"]?.monthlyCost).toBe(105);
  });

  it("computes maxMonthlySavings as the spread (most expensive − cheapest)", () => {
    expect(r.maxMonthlySavings).toBe(102.75);
  });

  it("savingsVsMax is the dollar saving vs the most expensive provider", () => {
    const byName = Object.fromEntries(r.rows.map((x) => [x.name, x]));
    // Cheapest saves the full spread; the most expensive saves nothing.
    expect(byName["Gemini Flash"]?.savingsVsMax).toBe(102.75);
    expect(byName["GPT-4o mini"]?.savingsVsMax).toBe(100.5);
    expect(byName["Claude 3.5 Sonnet"]?.savingsVsMax).toBe(0);
  });

  it("pctOfCheapest is each row's cost relative to the cheapest", () => {
    const byName = Object.fromEntries(r.rows.map((x) => [x.name, x]));
    expect(byName["Gemini Flash"]?.pctOfCheapest).toBe(1);
    // 4.5 / 2.25 = 2×
    expect(byName["GPT-4o mini"]?.pctOfCheapest).toBe(2);
    // 105 / 2.25 = 46.6667 (rounded to 4 dp)
    expect(byName["Claude 3.5 Sonnet"]?.pctOfCheapest).toBeCloseTo(46.6667, 4);
  });
});

describe("compareLlmProviders — two-provider scenario", () => {
  it("ranks and computes savings for two providers", () => {
    const r = compareLlmProviders({
      providers: [
        { name: "Expensive", inputPricePerM: 10, outputPricePerM: 30 },
        { name: "Cheap", inputPricePerM: 1, outputPricePerM: 3 },
      ],
      inputTokensPerRequest: 1_000,
      outputTokensPerRequest: 1_000,
      monthlyRequests: 1_000,
    });
    // Expensive: (1000/1e6×10 + 1000/1e6×30) × 1000 = (0.01 + 0.03) × 1000 = $40
    // Cheap:     (1000/1e6×1  + 1000/1e6×3 ) × 1000 = (0.001 + 0.003)×1000 = $4
    expect(r.cheapest).toBe("Cheap");
    expect(r.mostExpensive).toBe("Expensive");
    expect(r.rows[0]?.monthlyCost).toBe(4);
    expect(r.rows[1]?.monthlyCost).toBe(40);
    expect(r.maxMonthlySavings).toBe(36);
    expect(r.rows[0]?.pctOfCheapest).toBe(1);
    expect(r.rows[1]?.pctOfCheapest).toBe(10); // 40 / 4
  });
});

describe("compareLlmProviders — output-heavy workloads change the ranking", () => {
  it("a low input price loses to a low output price when output dominates", () => {
    // Provider A is cheap on input but pricey on output.
    // Provider B is pricey on input but cheap on output.
    // With an output-heavy workload, B should win.
    const r = compareLlmProviders({
      providers: [
        { name: "CheapInput", inputPricePerM: 0.5, outputPricePerM: 40 },
        { name: "CheapOutput", inputPricePerM: 8, outputPricePerM: 4 },
      ],
      inputTokensPerRequest: 100,
      outputTokensPerRequest: 4_000,
      monthlyRequests: 1_000,
    });
    // CheapInput:  (100/1e6×0.5 + 4000/1e6×40) × 1000 = (0.00005 + 0.16) × 1000 = $160.05
    // CheapOutput: (100/1e6×8   + 4000/1e6×4 ) × 1000 = (0.0008  + 0.016)× 1000 =  $16.80
    expect(r.cheapest).toBe("CheapOutput");
    expect(r.rows[0]?.monthlyCost).toBe(16.8);
    expect(r.rows[1]?.monthlyCost).toBe(160.05);
  });
});

describe("compareLlmProviders — single-provider edge", () => {
  it("a single provider is both cheapest and most expensive with zero savings", () => {
    const r = compareLlmProviders({
      providers: [{ name: "Only", inputPricePerM: 2, outputPricePerM: 6 }],
      inputTokensPerRequest: 1_000,
      outputTokensPerRequest: 1_000,
      monthlyRequests: 1_000,
    });
    expect(r.rows).toHaveLength(1);
    expect(r.cheapest).toBe("Only");
    expect(r.mostExpensive).toBe("Only");
    expect(r.maxMonthlySavings).toBe(0);
    expect(r.rows[0]?.savingsVsMax).toBe(0);
    expect(r.rows[0]?.pctOfCheapest).toBe(1);
    // (1000/1e6×2 + 1000/1e6×6) × 1000 = (0.002 + 0.006) × 1000 = $8
    expect(r.rows[0]?.monthlyCost).toBe(8);
  });
});

describe("compareLlmProviders — free-tier (zero price) edge", () => {
  it("treats a free cheapest as pctOfCheapest 1 and a paid row as Infinity", () => {
    const r = compareLlmProviders({
      providers: [
        { name: "Free", inputPricePerM: 0, outputPricePerM: 0 },
        { name: "Paid", inputPricePerM: 1, outputPricePerM: 1 },
      ],
      inputTokensPerRequest: 1_000,
      outputTokensPerRequest: 1_000,
      monthlyRequests: 1_000,
    });
    expect(r.cheapest).toBe("Free");
    expect(r.rows[0]?.monthlyCost).toBe(0);
    expect(r.rows[0]?.pctOfCheapest).toBe(1);
    expect(r.rows[1]?.pctOfCheapest).toBe(Infinity);
  });
});

describe("compareLlmProviders — validation", () => {
  it("throws RangeError on empty providers array", () => {
    expect(() =>
      compareLlmProviders({
        providers: [],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative input price", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "Bad", inputPricePerM: -1, outputPricePerM: 5 }],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on a negative output price", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "Bad", inputPricePerM: 5, outputPricePerM: -2 }],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError on an empty provider name", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "   ", inputPricePerM: 1, outputPricePerM: 2 }],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(RangeError);
  });

  it("throws RangeError when monthlyRequests is zero or negative", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "A", inputPricePerM: 1, outputPricePerM: 2 }],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 0,
      }),
    ).toThrow(RangeError);
  });

  it("throws TypeError on a non-finite price", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "A", inputPricePerM: NaN, outputPricePerM: 2 }],
        inputTokensPerRequest: 1_000,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(TypeError);
  });

  it("throws RangeError on a negative token count", () => {
    expect(() =>
      compareLlmProviders({
        providers: [{ name: "A", inputPricePerM: 1, outputPricePerM: 2 }],
        inputTokensPerRequest: -1,
        outputTokensPerRequest: 500,
        monthlyRequests: 10_000,
      }),
    ).toThrow(RangeError);
  });
});
