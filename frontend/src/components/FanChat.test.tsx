import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FanChat from "./FanChat.js";
import { ApiError } from "../api/client.js";
import { makeChatMessage } from "../test/fixtures.js";
import { renderWithProviders } from "../test/render.js";

describe("FanChat", () => {
  it("prompts anonymous visitors to log in", () => {
    renderWithProviders(
      <FanChat matchId="demo" messages={[]} onSend={vi.fn()} />,
    );
    expect(screen.getByText(/to join the chat/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });

  it("renders approved history for logged-in users", () => {
    renderWithProviders(
      <FanChat
        matchId="demo"
        messages={[
          makeChatMessage("m1", { text: "India on top!" }),
          makeChatMessage("m2", { text: "What a over" }),
        ]}
        onSend={vi.fn()}
        />,
      { loggedIn: true },
    );
    expect(screen.getByText("India on top!")).toBeInTheDocument();
    expect(screen.getByText("What a over")).toBeInTheDocument();
  });

  it("sends the trimmed message and clears the input", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<FanChat matchId="demo" messages={[]} onSend={onSend} />, {
      loggedIn: true,
    });

    const input = screen.getByRole("textbox", { name: "Message" });
    await user.type(input, "  Go India!  ");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend).toHaveBeenCalledWith("Go India!");
    expect(input).toHaveValue("");
  });

  it("shows the rate-limit error and starts a cooldown on 429", async () => {
    const user = userEvent.setup();
    const onSend = vi
      .fn()
      .mockRejectedValue(new ApiError("Rate limit exceeded — wait before sending more messages", 429, 8));
    renderWithProviders(<FanChat matchId="demo" messages={[]} onSend={onSend} />, {
      loggedIn: true,
    });

    await user.type(await screen.findByRole("textbox", { name: "Message" }), "spam");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Rate limit exceeded/);
    const sendButton = screen.getByRole("button", { name: /s$/ });
    expect(sendButton).toBeDisabled();
    expect(sendButton).toHaveTextContent(/\d+s/);
  });

  it("keeps the composer usable after a moderation rejection", async () => {
    const user = userEvent.setup();
    const onSend = vi
      .fn()
      .mockRejectedValue(new ApiError("Message rejected by moderation", 422));
    renderWithProviders(<FanChat matchId="demo" messages={[]} onSend={onSend} />, {
      loggedIn: true,
    });

    await user.type(await screen.findByRole("textbox", { name: "Message" }), "bad words");
    await user.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/rejected by moderation/);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("bad words");
  });
});
