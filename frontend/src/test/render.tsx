/** Render helpers that wrap components in the app's providers. */
import { render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../auth/AuthContext.js";
import type { PublicUser } from "../api/types.js";

export const TEST_USER: PublicUser = {
  id: "user-1",
  username: "cricketfan99",
  email: "fan@krikbuzz.test",
  role: "USER",
  createdAt: "2026-01-01T10:00:00.000Z",
};

/** Seeds a logged-in session (same storage keys AuthContext uses). */
export function seedSession(user: PublicUser = TEST_USER): void {
  localStorage.setItem("krikbuzz.token", "test-token");
  localStorage.setItem("krikbuzz.user", JSON.stringify(user));
}

export function renderWithProviders(
  ui: ReactElement,
  { route = "/", loggedIn = false }: { route?: string; loggedIn?: boolean } = {},
): RenderResult {
  if (loggedIn) seedSession();
  return render(
    <MemoryRouter
      initialEntries={[route]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider>{ui}</AuthProvider>
    </MemoryRouter>,
  );
}
