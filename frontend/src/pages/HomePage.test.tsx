import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import HomePage from "./HomePage.js";
import { makeMatch } from "../test/fixtures.js";
import { renderWithProviders } from "../test/render.js";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HomePage", () => {
  it("shows a loading state, then the match cards", async () => {
    let resolveFetch: (value: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { resolveFetch = resolve; }));

    renderWithProviders(<HomePage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading matches");

    resolveFetch(jsonResponse({ matches: [makeMatch()] }));
    expect(await screen.findByText("India vs Australia")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open match centre" })).toHaveAttribute(
      "href",
      "/match/demo",
    );
  });

  it("shows an empty state when no matches exist", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ matches: [] }));
    renderWithProviders(<HomePage />);
    expect(await screen.findByText(/No matches scheduled/)).toBeInTheDocument();
  });

  it("shows an error with retry that refetches", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500));

    renderWithProviders(<HomePage />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(jsonResponse({ matches: [makeMatch()] }));
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("India vs Australia")).toBeInTheDocument();
  });
});
