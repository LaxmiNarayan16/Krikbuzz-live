import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import BallByBallFeed from "./BallByBallFeed.js";
import { makeBall } from "../test/fixtures.js";

describe("BallByBallFeed", () => {
  it("shows an empty state before the first delivery", () => {
    render(<BallByBallFeed balls={[]} />);
    expect(screen.getByText(/No deliveries yet/)).toBeInTheDocument();
  });

  it("lists balls newest first", () => {
    render(
      <BallByBallFeed
        balls={[
          makeBall(1, { description: "first ball" }),
          makeBall(2, { description: "second ball" }),
          makeBall(3, { description: "third ball" }),
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("third ball");
    expect(items[2]).toHaveTextContent("first ball");
  });

  it("highlights wickets and boundaries with badges", () => {
    render(
      <BallByBallFeed
        balls={[
          makeBall(1, { runs: 4, description: "FOUR!" }),
          makeBall(2, { runs: 6, description: "SIX!" }),
          makeBall(3, { isWicket: true, wicketKind: "bowled", description: "BOWLED!" }),
        ]}
      />,
    );
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getByText("W")).toBeInTheDocument();
    expect(screen.getByText("BOWLED!")).toBeInTheDocument();
  });

  it("shows the over position and players for each delivery", () => {
    render(<BallByBallFeed balls={[makeBall(7, { displayOver: 2, ballInOver: 0 })]} />);
    expect(screen.getByText("2.0")).toBeInTheDocument();
    expect(screen.getByText(/S\. Gill b P\. Cummins/)).toBeInTheDocument();
  });
});
