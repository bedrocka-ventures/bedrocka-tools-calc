import { describe, expect, it } from "vitest";

import {
  MODEL_TIERS,
  estimateMonthlyCost,
  pickLLMForUseCase,
  type UseCasePickerInputs,
} from "./llm-use-case-picker";

const base: UseCasePickerInputs = {
  taskType: "chat-support",
  monthlyTokens: 10_000_000,
  budgetSensitivity: "balanced",
  latencyNeed: "interactive",
  contextNeed: "medium",
};

describe("estimateMonthlyCost", () => {
  it("prices input + output tokens by band and returns a midpoint", () => {
    const tier = MODEL_TIERS.find((t) => t.id === "frontier-mid")!;
    // 10M tokens, 25% output → 7.5M in, 2.5M out
    // low  = 7.5 * 2.5  + 2.5 * 10 = 18.75 + 25 = 43.75
    // high = 7.5 * 5.0  + 2.5 * 20 = 37.5  + 50 = 87.5
    const c = estimateMonthlyCost(tier, 10_000_000, 0.25);
    expect(c.low).toBeCloseTo(43.75, 2);
    expect(c.high).toBeCloseTo(87.5, 2);
    expect(c.mid).toBeCloseTo((43.75 + 87.5) / 2, 2);
  });

  it("is zero at zero volume", () => {
    const tier = MODEL_TIERS[0]!;
    expect(estimateMonthlyCost(tier, 0, 0.25)).toEqual({ low: 0, high: 0, mid: 0 });
  });

  it("higher output share costs more (output is priced higher)", () => {
    const tier = MODEL_TIERS.find((t) => t.id === "frontier-large")!;
    const lowOut = estimateMonthlyCost(tier, 5_000_000, 0.1).mid;
    const highOut = estimateMonthlyCost(tier, 5_000_000, 0.9).mid;
    expect(highOut).toBeGreaterThan(lowOut);
  });
});

describe("pickLLMForUseCase — ranking shape", () => {
  it("returns all tiers ranked, with recommendation === ranked[0]", () => {
    const r = pickLLMForUseCase(base);
    expect(r.ranked).toHaveLength(MODEL_TIERS.length);
    expect(r.recommendation).toBe(r.ranked[0]);
  });

  it("ranks by descending score", () => {
    const r = pickLLMForUseCase(base);
    for (let i = 1; i < r.ranked.length; i++) {
      expect(r.ranked[i - 1]!.score).toBeGreaterThanOrEqual(r.ranked[i]!.score);
    }
  });

  it("is deterministic — same inputs, same ranking", () => {
    const a = pickLLMForUseCase(base).ranked.map((t) => t.tier.id);
    const b = pickLLMForUseCase(base).ranked.map((t) => t.tier.id);
    expect(a).toEqual(b);
  });

  it("every recommendation carries reasons and a cost estimate", () => {
    const r = pickLLMForUseCase(base);
    for (const t of r.ranked) {
      expect(t.reasons.length).toBeGreaterThan(0);
      expect(t.estMonthlyCostUsd).toBeGreaterThanOrEqual(0);
      expect(t.estMonthlyCostBandUsd[0]).toBeLessThanOrEqual(
        t.estMonthlyCostBandUsd[1],
      );
    }
  });
});

describe("pickLLMForUseCase — economic intuition", () => {
  it("cost-first surfaces a cheap tier on a high-volume, simple task", () => {
    const r = pickLLMForUseCase({
      ...base,
      taskType: "classification",
      monthlyTokens: 500_000_000,
      budgetSensitivity: "cost-first",
      latencyNeed: "batch",
      contextNeed: "small",
    });
    expect(["frontier-small", "open-weight"]).toContain(r.recommendation.tier.id);
  });

  it("quality-first on a reasoning-heavy task favors a stronger tier", () => {
    const r = pickLLMForUseCase({
      ...base,
      taskType: "reasoning",
      budgetSensitivity: "quality-first",
      needsReasoning: true,
      monthlyTokens: 2_000_000,
    });
    expect(["frontier-mid", "frontier-large"]).toContain(
      r.recommendation.tier.id,
    );
  });

  it("a reasoning-heavy flag penalizes weak-reasoning tiers", () => {
    const withReason = pickLLMForUseCase({
      ...base,
      taskType: "reasoning",
      needsReasoning: true,
    });
    const small = withReason.ranked.find((t) => t.tier.id === "frontier-small")!;
    const large = withReason.ranked.find((t) => t.tier.id === "frontier-large")!;
    // The reasoning fit gate should pull the small tier's score below the large
    // tier's on a reasoning task that needs reasoning.
    expect(large.score).toBeGreaterThan(small.score);
  });

  it("realtime latency penalizes the slowest tier vs an interactive baseline", () => {
    const realtime = pickLLMForUseCase({ ...base, latencyNeed: "realtime" });
    const batch = pickLLMForUseCase({ ...base, latencyNeed: "batch" });
    const slowRealtime = realtime.ranked.find((t) => t.tier.id === "frontier-large")!;
    const slowBatch = batch.ranked.find((t) => t.tier.id === "frontier-large")!;
    expect(slowRealtime.score).toBeLessThan(slowBatch.score);
  });

  it("summary names the recommended tier and the verified-on date", () => {
    const r = pickLLMForUseCase(base);
    expect(r.summary).toContain(r.recommendation.tier.name);
    expect(r.summary).toContain(r.lastVerified);
  });
});

describe("pickLLMForUseCase — input validation", () => {
  it("throws on negative monthly tokens", () => {
    expect(() => pickLLMForUseCase({ ...base, monthlyTokens: -1 })).toThrow(
      RangeError,
    );
  });

  it("throws on out-of-range output share", () => {
    expect(() => pickLLMForUseCase({ ...base, outputShare: 1.5 })).toThrow(
      RangeError,
    );
    expect(() => pickLLMForUseCase({ ...base, outputShare: -0.1 })).toThrow(
      RangeError,
    );
  });

  it("throws on NaN output share", () => {
    expect(() => pickLLMForUseCase({ ...base, outputShare: NaN })).toThrow(
      TypeError,
    );
  });
});
