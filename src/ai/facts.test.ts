import { describe, expect, it } from "vitest";
import type { Ball, Innings } from "@prisma/client";
import { aggregateBatting, aggregateBowling, inningsLine, oversStr } from "./facts.js";

function ball(overrides: Partial<Ball>): Ball {
  return {
    id: "b",
    matchId: "m",
    seq: 1,
    inningsNumber: 1,
    overNumber: 0,
    ballInOver: 0,
    runs: 0,
    extraType: null,
    extraRuns: 0,
    isWicket: false,
    wicketKind: null,
    batter: "A",
    bowler: "X",
    description: "",
    displayOver: 1,
    createdAt: new Date(),
    ...overrides,
  };
}

function innings(overrides: Partial<Innings>): Innings {
  return {
    id: "i",
    matchId: "m",
    number: 1,
    battingTeam: "India",
    bowlingTeam: "Australia",
    status: "IN_PROGRESS",
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("oversStr", () => {
  it("formats overs as o.b", () => {
    expect(oversStr(0)).toBe("0.0");
    expect(oversStr(30)).toBe("5.0");
    expect(oversStr(37)).toBe("6.1");
  });
});

describe("inningsLine", () => {
  it("renders score, overs and target", () => {
    expect(inningsLine(innings({ totalRuns: 145, wickets: 6, legalBalls: 111 }))).toBe(
      "India 145/6 in 18.3 ov",
    );
    expect(
      inningsLine(innings({ totalRuns: 90, wickets: 4, legalBalls: 72, target: 166 })),
    ).toBe("India 90/4 in 12.0 ov (target 166)");
    // No target line once the innings is not in progress
    expect(
      inningsLine(
        innings({ totalRuns: 166, wickets: 5, legalBalls: 115, target: 166, status: "COMPLETED" }),
      ),
    ).toBe("India 166/5 in 19.1 ov");
  });
});

describe("aggregateBatting", () => {
  it("sums runs per batter and sorts by runs", () => {
    const figures = aggregateBatting([
      ball({ batter: "Gill", runs: 4 }),
      ball({ batter: "Gill", runs: 6 }),
      ball({ batter: "Kohli", runs: 1 }),
      ball({ batter: "Kohli", runs: 2 }),
      ball({ batter: "Kohli", runs: 3 }),
    ]);
    expect(figures[0]).toEqual({ name: "Gill", runs: 10, balls: 2 });
    expect(figures[1]).toEqual({ name: "Kohli", runs: 6, balls: 3 });
    expect(figures).toHaveLength(2);
  });
});

describe("aggregateBowling", () => {
  it("counts wickets (excluding run outs) and concedes runs+extras", () => {
    const figures = aggregateBowling([
      ball({ bowler: "Bumrah", runs: 4, isWicket: true, wicketKind: "bowled" }),
      ball({ bowler: "Bumrah", runs: 0, extraRuns: 1, extraType: "WIDE" }),
      ball({ bowler: "Bumrah", runs: 1 }),
      ball({ bowler: "Starc", runs: 0, isWicket: true, wicketKind: "run out" }),
      ball({ bowler: "Starc", runs: 2 }),
    ]);
    expect(figures[0]).toEqual({ name: "Bumrah", wickets: 1, conceded: 6 });
    expect(figures[1]).toEqual({ name: "Starc", wickets: 0, conceded: 2 }); // run out not credited
  });
});
