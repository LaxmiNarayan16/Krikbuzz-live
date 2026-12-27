import { describe, expect, it } from "vitest";
import type { Ball } from "@prisma/client";
import { isNotableBall, parseSummaryResponse } from "./commentary.js";

function ball(overrides: Partial<Ball>): Ball {
  return {
    id: "b1",
    matchId: "m1",
    seq: 1,
    inningsNumber: 1,
    overNumber: 0,
    ballInOver: 0,
    runs: 0,
    extraType: null,
    extraRuns: 0,
    isWicket: false,
    wicketKind: null,
    batter: "S. Gill",
    bowler: "P. Cummins",
    description: "dot ball",
    displayOver: 1,
    createdAt: new Date(),
    ...overrides,
  };
}

describe("isNotableBall", () => {
  it("flags boundaries, wickets and extras", () => {
    expect(isNotableBall(ball({ runs: 4 }))).toBe(true);
    expect(isNotableBall(ball({ runs: 6 }))).toBe(true);
    expect(isNotableBall(ball({ isWicket: true, wicketKind: "bowled" }))).toBe(true);
    expect(isNotableBall(ball({ extraType: "WIDE", extraRuns: 1 }))).toBe(true);
  });

  it("does not flag ordinary deliveries", () => {
    expect(isNotableBall(ball({ runs: 0 }))).toBe(false);
    expect(isNotableBall(ball({ runs: 1 }))).toBe(false);
    expect(isNotableBall(ball({ runs: 2 }))).toBe(false);
  });
});

describe("parseSummaryResponse", () => {
  it("parses a valid JSON summary with exactly 3 highlights", () => {
    const raw = JSON.stringify({
      summary: "India posted a competitive total.",
      highlights: ["Gill 45 (30)", "Bumrah 2/24", "18 runs off the 19th over"],
    });
    const parsed = parseSummaryResponse(raw);
    expect(parsed).not.toBeNull();
    expect(parsed!.highlights).toHaveLength(3);
    expect(parsed!.summary).toContain("India");
  });

  it("extracts JSON even when wrapped in markdown fences", () => {
    const raw = '```json\n{"summary":"Great over.","highlights":["a","b","c"]}\n```';
    const parsed = parseSummaryResponse(raw);
    expect(parsed?.summary).toBe("Great over.");
  });

  it("rejects responses with fewer than 3 highlights and truncates extras", () => {
    expect(
      parseSummaryResponse(JSON.stringify({ summary: "x", highlights: ["only one"] })),
    ).toBeNull();
    // More than 3 is trimmed down to exactly 3 (the contract's requirement).
    const parsed = parseSummaryResponse(
      JSON.stringify({ summary: "x", highlights: ["a", "b", "c", "d"] }),
    );
    expect(parsed?.highlights).toEqual(["a", "b", "c"]);
  });

  it("rejects non-JSON or malformed payloads", () => {
    expect(parseSummaryResponse("no json here")).toBeNull();
    expect(parseSummaryResponse('{"summary": 42, "highlights": []}')).toBeNull();
    expect(parseSummaryResponse("{broken")).toBeNull();
  });
});
