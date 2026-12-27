import { describe, expect, it } from "vitest";
import { generateDelivery, isInningsOver, type Rng } from "./outcome.js";

/** Deterministic LCG so statistical assertions are reproducible. */
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ctx = {
  legalBalls: 12,
  wickets: 2,
  totalRuns: 45,
  target: null as number | null,
  batter: "S. Gill",
  bowler: "P. Cummins",
};

describe("generateDelivery", () => {
  it("always produces a valid, described delivery", () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 5000; i++) {
      const outcome = generateDelivery(ctx, rng);
      expect(outcome.runs).toBeGreaterThanOrEqual(0);
      expect(outcome.runs).toBeLessThanOrEqual(6);
      expect(outcome.extraRuns).toBeGreaterThanOrEqual(0);
      expect(outcome.description).toContain("P. Cummins to S. Gill");
      if (outcome.extraType === "WIDE" || outcome.extraType === "NO_BALL") {
        expect(outcome.legal).toBe(false);
        expect(outcome.extraRuns).toBeGreaterThanOrEqual(1);
      } else {
        expect(outcome.legal).toBe(true);
        expect(outcome.extraType).toBeNull();
      }
      if (outcome.isWicket) {
        expect(outcome.wicketKind).toBeTruthy();
        expect(outcome.description).toContain("OUT");
      } else {
        expect(outcome.wicketKind).toBeNull();
      }
    }
  });

  it("matches the designed outcome distribution within tolerance", () => {
    const rng = mulberry32(7);
    const n = 20000;
    let wide = 0;
    let noBall = 0;
    let wicket = 0;
    let four = 0;
    let six = 0;
    for (let i = 0; i < n; i++) {
      const outcome = generateDelivery(ctx, rng);
      if (outcome.extraType === "WIDE") wide++;
      if (outcome.extraType === "NO_BALL") noBall++;
      if (outcome.isWicket) wicket++;
      if (outcome.runs === 4) four++;
      if (outcome.runs === 6) six++;
    }
    expect(wide / n).toBeCloseTo(0.03, 1); // ~3%
    expect(noBall / n).toBeCloseTo(0.02, 1); // ~2%
    expect(wicket / n).toBeCloseTo(0.05, 1); // ~5%
    expect(four / n).toBeCloseTo(0.12, 1); // ~12%
    expect(six / n).toBeCloseTo(0.08, 1); // ~8%
  });
});

describe("isInningsOver", () => {
  const base = { legalBalls: 0, wickets: 0, totalRuns: 0, target: null as number | null };

  it("is false for a fresh innings", () => {
    expect(isInningsOver(base)).toBe(false);
  });

  it("is true at 20 overs (120 legal balls)", () => {
    expect(isInningsOver({ ...base, legalBalls: 120 })).toBe(true);
    expect(isInningsOver({ ...base, legalBalls: 119 })).toBe(false);
  });

  it("is true when 10 wickets fall", () => {
    expect(isInningsOver({ ...base, wickets: 10 })).toBe(true);
    expect(isInningsOver({ ...base, wickets: 9 })).toBe(false);
  });

  it("is true when the chase target is reached", () => {
    expect(isInningsOver({ ...base, totalRuns: 99, target: 99 })).toBe(true);
    expect(isInningsOver({ ...base, totalRuns: 98, target: 99 })).toBe(false);
  });
});
