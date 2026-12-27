import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PredictionPanel from "./PredictionPanel.js";
import { ApiError } from "../api/client.js";
import { makeBall, makeMatch } from "../test/fixtures.js";
import { renderWithProviders } from "../test/render.js";

/** Overs 1 and 2 already started in innings 1 (12 balls). */
const startedBalls = Array.from({ length: 12 }, (_, index) => makeBall(index + 1));

describe("PredictionPanel", () => {
  it("asks anonymous visitors to log in", () => {
    renderWithProviders(
      <PredictionPanel match={makeMatch()} balls={startedBalls} isLoggedIn={false} onSubmit={vi.fn()} />,
    );
    expect(screen.getByText(/Log in/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Lock in prediction/ })).not.toBeInTheDocument();
  });

  it("locks started overs in the select and defaults to the first open over", async () => {
    renderWithProviders(
      <PredictionPanel match={makeMatch()} balls={startedBalls} isLoggedIn onSubmit={vi.fn()} />,
    );
    const overSelect = screen.getByLabelText("Over");
    // Overs 1 and 2 have deliveries → disabled; over 3 is open and preselected.
    expect(screen.getByRole("option", { name: "Over 1 (locked)" })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Over 2 (locked)" })).toBeDisabled();
    expect(screen.getByRole("option", { name: "Over 3" })).toBeEnabled();
    expect(overSelect).toHaveValue("3");
  });

  it("submits the selected over and bucket", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(
      <PredictionPanel match={makeMatch()} balls={startedBalls} isLoggedIn onSubmit={onSubmit} />,
    );

    await user.click(screen.getByRole("radio", { name: /6 to 10 runs/ }));
    await user.click(screen.getByRole("button", { name: /Lock in prediction/ }));

    expect(onSubmit).toHaveBeenCalledWith({ innings: 1, over: 3, bucket: "6-10" });
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Locked in — over 3, 6-10 runs.",
    );
  });

  it("surfaces server lock/duplicate errors as an alert", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockRejectedValue(new ApiError("Over 3 has already started — predictions are locked", 409));
    renderWithProviders(
      <PredictionPanel match={makeMatch()} balls={startedBalls} isLoggedIn onSubmit={onSubmit} />,
    );

    await user.click(screen.getByRole("button", { name: /Lock in prediction/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already started/);
  });

  it("closes predictions when the match is completed", () => {
    renderWithProviders(
      <PredictionPanel
        match={makeMatch({ status: "COMPLETED" })}
        balls={startedBalls}
        isLoggedIn
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText(/predictions are closed/)).toBeInTheDocument();
  });
});
