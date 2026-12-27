import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ConnectionStatus from "./ConnectionStatus.js";

describe("ConnectionStatus", () => {
  it("shows Live with polite live-region semantics", () => {
    render(<ConnectionStatus status="live" />);
    const badge = screen.getByRole("status");
    expect(badge).toHaveTextContent("Live");
    expect(badge).toHaveAttribute("aria-live", "polite");
  });

  it("shows Connecting while the socket is being established", () => {
    render(<ConnectionStatus status="connecting" />);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting");
  });

  it("shows Reconnecting after a drop", () => {
    render(<ConnectionStatus status="reconnecting" />);
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
  });

  it("shows Offline for a closed connection", () => {
    render(<ConnectionStatus status="offline" />);
    expect(screen.getByRole("status")).toHaveTextContent("Offline");
  });
});
