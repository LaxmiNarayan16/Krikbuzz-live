import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import LiveScoreboard from "./LiveScoreboard.js";
import { makeInnings, makeMatch } from "../test/fixtures.js";

describe("LiveScoreboard", () => {
  it("renders the current score, overs and run rate", () => {
    render(
      <LiveScoreboard match={makeMatch({ innings: [makeInnings({ totalRuns: 45, wickets: 2, legalBalls: 30 })] })} />,
    );
    expect(screen.getByLabelText("Live score")).toHaveTextContent("45/2");
    expect(screen.getByLabelText("Live score")).toHaveTextContent("5.0 overs");
    expect(screen.getByLabelText("Live score")).toHaveTextContent("9.00"); // CRR
    expect(screen.getByText("India batting")).toBeInTheDocument();
  });

  it("shows chase maths when a target exists", () => {
    render(
      <LiveScoreboard
        match={makeMatch({
          currentInningsNumber: 2,
          innings: [
            makeInnings({ number: 1, status: "COMPLETED", totalRuns: 120, wickets: 6, legalBalls: 120 }),
            makeInnings({
              number: 2,
              battingTeam: "Australia",
              bowlingTeam: "India",
              totalRuns: 45,
              wickets: 2,
              legalBalls: 30,
              target: 121,
            }),
          ],
        })}
      />,
    );
    // 121 - 45 = 76 needed off 90 balls → RRR 5.07
    expect(screen.getByText("Need 76 off 90")).toBeInTheDocument();
    expect(screen.getByText("5.07")).toBeInTheDocument();
    expect(screen.getByText("Target 121 · India to bowl")).toBeInTheDocument();
  });

  it("celebrates a reached target", () => {
    render(
      <LiveScoreboard
        match={makeMatch({
          currentInningsNumber: 2,
          innings: [
            makeInnings({ number: 1, status: "COMPLETED", totalRuns: 100, legalBalls: 120 }),
            makeInnings({ number: 2, totalRuns: 101, wickets: 3, legalBalls: 90, target: 101 }),
          ],
        })}
      />,
    );
    expect(screen.getByText("Target reached")).toBeInTheDocument();
  });

  it("renders a not-started state", () => {
    render(
      <LiveScoreboard
        match={makeMatch({
          status: "SCHEDULED",
          innings: [makeInnings({ status: "NOT_STARTED", totalRuns: 0, wickets: 0, legalBalls: 0 })],
        })}
      />,
    );
    expect(screen.getByText("The match hasn't started yet.")).toBeInTheDocument();
  });
});
