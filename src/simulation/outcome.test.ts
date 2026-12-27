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
    // Violations are accumulated instead of asserting per sample: thousands of
    // individual expect() calls made this test time out under CPU load.
    const rng = mulberry32(42);
    const violations: string[] = [];
    for (let i = 0; i < 5000; i++) {
      const outcome = generateDelivery(ctx, rng);
      if (outcome.runs < 0 || outcome.runs > 6) {
        violations.push(`#${i} runs=${outcome.runs}`);
      }
      if (outcome.extraRuns < 0) {
        violations.push(`#${i} extraRuns=${outcome.extraRuns}`);
      }
      if (!outcome.description.includes("P. Cummins to S. Gill")) {
        violations.push(`#${i} description=${outcome.description}`);
      }
      const isExtra = outcome.extraType === "WIDE" || outcome.extraType === "NO_BALL";
      if (isExtra && (outcome.legal || outcome.extraRuns < 1)) {
        violations.push(`#${i} illegal extra not marked: ${JSON.stringify(outcome)}`);
      }
      if (!isExtra && (outcome.legal !== true || outcome.extraType !== null)) {
        violations.push(`#${i} clean ball misclassified: ${JSON.stringify(outcome)}`);
      }
      if (outcome.isWicket && !(outcome.wicketKind && outcome.description.includes("OUT"))) {
        violations.push(`#${i} wicket without kind/OUT: ${JSON.stringify(outcome)}`);
      }
      if (!outcome.isWicket && outcome.wicketKind !== null) {
        violations.push(`#${i} wicketKind without wicket: ${JSON.stringify(outcome)}`);
      }
    }
    expect(violations.slice(0, 5)).toEqual([]); // first 5 violations shown on failure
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
