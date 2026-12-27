import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AskTheMatch from "./AskTheMatch.js";
import { ApiError } from "../api/client.js";

describe("AskTheMatch", () => {
  it("answers a typed question and shows the exchange", async () => {
    const user = userEvent.setup();
    const ask = vi.fn().mockResolvedValue("India are 45/2 after 5 overs.");
    render(<AskTheMatch ask={ask} />);

    await user.type(screen.getByRole("textbox"), "What is the score?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByText(/Q: What is the score\?/)).toBeInTheDocument();
    expect(screen.getByText("India are 45/2 after 5 overs.")).toBeInTheDocument();
    expect(ask).toHaveBeenCalledWith("What is the score?");
  });

  it("asks via a suggestion chip", async () => {
    const user = userEvent.setup();
    const ask = vi.fn().mockResolvedValue("S. Gill tops the scoring.");
    render(<AskTheMatch ask={ask} />);

    await user.click(screen.getByRole("button", { name: "Who is scoring the most runs?" }));
    expect(await screen.findByText("S. Gill tops the scoring.")).toBeInTheDocument();
  });

  it("keeps the question when the API fails", async () => {
    const user = userEvent.setup();
    const ask = vi.fn().mockRejectedValue(new ApiError("Match not found", 404));
    render(<AskTheMatch ask={ask} />);

    await user.type(screen.getByRole("textbox"), "Who won the last over?");
    await user.click(screen.getByRole("button", { name: "Ask" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Match not found");
    expect(screen.getByRole("textbox")).toHaveValue("Who won the last over?");
  });

  it("disables the form while a question is in flight", async () => {
    const user = userEvent.setup();
    let resolveAnswer: (value: string) => void = () => undefined;
    const ask = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveAnswer = resolve;
        }),
    );
    render(<AskTheMatch ask={ask} />);

    await user.type(screen.getByRole("textbox"), "Who is bowling?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();

    resolveAnswer("P. Cummins is bowling.");
    expect(await screen.findByText("P. Cummins is bowling.")).toBeInTheDocument();
    // The composer clears after a successful ask and re-enables for the next
    // question as soon as the user types again.
    expect(screen.getByRole("textbox")).toHaveValue("");
    await user.type(screen.getByRole("textbox"), "Who is batting?");
    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });
});
