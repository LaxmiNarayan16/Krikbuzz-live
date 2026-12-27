import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { login as loginRequest, signup as signupRequest } from "../api/client.js";
import type { PublicUser } from "../api/types.js";

const TOKEN_KEY = "krikbuzz.token";
const USER_KEY = "krikbuzz.user";

interface StoredSession {
  token: string;
  user: PublicUser;
}

function loadSession(): StoredSession | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (!token || !rawUser) return null;
    const user = JSON.parse(rawUser) as PublicUser;
    if (typeof user?.id !== "string" || typeof user?.username !== "string") return null;
    return { token, user };
  } catch {
    return null;
  }
}

function persistSession(session: StoredSession | null): void {
  if (session) {
    localStorage.setItem(TOKEN_KEY, session.token);
    localStorage.setItem(USER_KEY, JSON.stringify(session.user));
  } else {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }
}

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  login(email: string, password: string): Promise<PublicUser>;
  signup(input: { email: string; username: string; password: string }): Promise<PublicUser>;
  logout(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());

  const login = useCallback(async (email: string, password: string) => {
    const response = await loginRequest({ email, password });
    const next = { token: response.token, user: response.user };
    persistSession(next);
    setSession(next);
    return response.user;
  }, []);

  const signup = useCallback(
    async (input: { email: string; username: string; password: string }) => {
      const response = await signupRequest(input);
      const next = { token: response.token, user: response.user };
      persistSession(next);
      setSession(next);
      return response.user;
    },
    [],
  );

  const logout = useCallback(() => {
    persistSession(null);
    setSession(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      login,
      signup,
      logout,
    }),
    [session, login, signup, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return context;
}
