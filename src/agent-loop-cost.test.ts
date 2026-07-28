import { describe, it, expect } from "vitest";

import {
  computeAgentLoopCost,
  findTierById,
  CACHE_READ_MULTIPLIER,
  type AgentLoopCostInputs,
} from "./agent-loop-cost";

const BASE: AgentLoopCostInputs = {
  tierId: "open-weight",
  tasksPerMonth: 1,
  stepsPerTask: 3,
  basePromptTokens: 100_000,
  outputTokensPerStep: 10_000,
  toolResultTokensPerStep: 10_000,
  retryRate: 0,
  promptCaching: false,
};

describe("computeAgentLoopCost — token accounting", () => {
  it("sums the growing per-step context into raw input tokens", () => {
    // growth = 20k/step. Step contexts: 100k, 120k, 140k → 360k input; 30k output.
    const r = computeAgentLoopCost(BASE);
    expect(r.tokensPerTask.input).toBe(360_000);
    expect(r.tokensPerTask.output).toBe(30_000);
    expect(r.tokensPerTask.total).toBe(390_000);
  });

  it("prices the no-cache case against the open-weight band midpoint", () => {
    // billedInput=360k, output=30k. low=0.021, high=0.36 → mid 0.19.
    const r = computeAgentLoopCost(BASE);
    expect(r.perTask.low).toBeCloseTo(0.02, 2);
    expect(r.perTask.high).toBeCloseTo(0.36, 2);
    expect(r.monthly.mid).toBeCloseTo(0.19, 2);
  });

  it("raw input tokens are caching-independent (caching changes billing, not work)", () => {
    const off = computeAgentLoopCost({ ...BASE, promptCaching: false });
    const on = computeAgentLoopCost({ ...BASE, promptCaching: true });
    expect(on.tokensPerTask.input).toBe(off.tokensPerTask.input);
  });
});

describe("computeAgentLoopCost — context-growth tax", () => {
  it("cost grows super-linearly in steps (the quadratic tax)", () => {
    const two = computeAgentLoopCost({ ...BASE, stepsPerTask: 2 });
    const four = computeAgentLoopCost({ ...BASE, stepsPerTask: 4 });
    // Doubling steps MORE than doubles cost because context accumulates.
    expect(four.monthly.mid).toBeGreaterThan(2 * two.monthly.mid);
  });

  it("reports a positive context-growth tax when there are multiple steps", () => {
    const r = computeAgentLoopCost(BASE);
    expect(r.contextGrowthTaxUsd).toBeGreaterThan(0);
    expect(r.monthly.mid).toBeGreaterThan(r.naiveMonthlyMidUsd);
  });

  it("single-step agents have no growth tax", () => {
    const r = computeAgentLoopCost({ ...BASE, stepsPerTask: 1 });
    expect(r.contextGrowthTaxUsd).toBe(0);
  });
});

describe("computeAgentLoopCost — prompt caching", () => {
  it("caching lowers monthly cost when the base prompt is large", () => {
    const off = computeAgentLoopCost({ ...BASE, promptCaching: false });
    const on = computeAgentLoopCost({ ...BASE, promptCaching: true });
    expect(on.monthly.mid).toBeLessThan(off.monthly.mid);
  });

  it("reports caching savings regardless of the toggle", () => {
    const off = computeAgentLoopCost({ ...BASE, promptCaching: false });
    const on = computeAgentLoopCost({ ...BASE, promptCaching: true });
    // Same savings figure surfaced whether or not caching is selected.
    expect(off.cachingSavingsUsd).toBeCloseTo(on.cachingSavingsUsd, 2);
    expect(off.cachingSavingsUsd).toBeGreaterThan(0);
  });

  it("exposes the cache-read multiplier as a representative constant", () => {
    expect(CACHE_READ_MULTIPLIER).toBeGreaterThan(0);
    expect(CACHE_READ_MULTIPLIER).toBeLessThan(1);
  });
});

describe("computeAgentLoopCost — retries + volume", () => {
  it("retry rate scales monthly cost by (1 + retryRate)", () => {
    const none = computeAgentLoopCost({ ...BASE, retryRate: 0 });
    const half = computeAgentLoopCost({ ...BASE, retryRate: 0.5 });
    expect(half.monthly.mid).toBeCloseTo(none.monthly.mid * 1.5, 2);
    expect(half.effectiveSteps).toBeCloseTo(BASE.stepsPerTask * 1.5, 2);
  });

  it("monthly scales linearly with tasks per month", () => {
    const one = computeAgentLoopCost({ ...BASE, tasksPerMonth: 1 });
    const thousand = computeAgentLoopCost({ ...BASE, tasksPerMonth: 1000 });
    expect(thousand.monthly.mid).toBeCloseTo(one.monthly.mid * 1000, 1);
  });
});

describe("computeAgentLoopCost — validation", () => {
  it("throws on an unknown tier", () => {
    expect(() => computeAgentLoopCost({ ...BASE, tierId: "nope" })).toThrow(RangeError);
  });

  it("throws on a non-integer step count", () => {
    expect(() => computeAgentLoopCost({ ...BASE, stepsPerTask: 2.5 })).toThrow(RangeError);
  });

  it("throws on a retry rate above 1", () => {
    expect(() => computeAgentLoopCost({ ...BASE, retryRate: 1.5 })).toThrow(RangeError);
  });

  it("throws on negative volume", () => {
    expect(() => computeAgentLoopCost({ ...BASE, tasksPerMonth: -1 })).toThrow(RangeError);
  });
});

describe("findTierById", () => {
  it("resolves a known tier and returns undefined otherwise", () => {
    expect(findTierById("frontier-mid")?.id).toBe("frontier-mid");
    expect(findTierById("ghost")).toBeUndefined();
  });
});
