import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Routes } from "react-router-dom";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LoginPage from "./LoginPage.js";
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

function renderLogin() {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<h1>Home page</h1>} />
    </Routes>,
    { route: "/login" },
  );
}

describe("LoginPage", () => {
  it("requires both fields before submitting", async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter your email and password");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the API error for bad credentials", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "Invalid email or password" }, 401),
    );
    renderLogin();

    await user.type(screen.getByLabelText("Email"), "fan@krikbuzz.test");
    await user.type(screen.getByLabelText("Password"), "wrongpass");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });

  it("stores the session and navigates home on success", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: "jwt-token",
        user: {
          id: "u1",
          username: "cricketfan99",
          email: "fan@krikbuzz.test",
          role: "USER",
          createdAt: "2026-01-01T10:00:00.000Z",
        },
      }),
    );
    renderLogin();

    await user.type(screen.getByLabelText("Email"), "fan@krikbuzz.test");
    await user.type(screen.getByLabelText("Password"), "correct-horse");
    await user.click(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("heading", { name: "Home page" })).toBeInTheDocument();
    expect(localStorage.getItem("krikbuzz.token")).toBe("jwt-token");
    expect(localStorage.getItem("krikbuzz.user")).toContain("cricketfan99");
  });
});
