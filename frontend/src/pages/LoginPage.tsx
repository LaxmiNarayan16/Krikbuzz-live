import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { useAuth } from "../auth/AuthContext.js";
import { Card } from "../components/ui.js";

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from =
    (location.state as { from?: string } | null)?.from ?? "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setError("Enter your email and password");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
      navigate(from, { replace: true });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Login failed — try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <Card as="article" label="Log in">
        <h1 className="text-xl font-black tracking-tight">Welcome back</h1>
        <p className="mt-1 text-sm text-dim">Log in to predict, chat and climb the table.</p>

        <form onSubmit={(event) => void handleSubmit(event)} noValidate className="mt-5 space-y-4">
          <label className="block text-sm">
            <span className="mb-1 block text-dim">Email</span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink placeholder:text-dim/70"
              placeholder="you@example.com"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block text-dim">Password</span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink"
              placeholder="••••••••"
            />
          </label>

          {error && (
            <p role="alert" className="rounded-lg border border-wicket/40 bg-wicket/10 p-3 text-sm text-wicket">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-bold text-pitch transition hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Logging in…" : "Log in"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-dim">
          New here?{" "}
          <Link to="/signup" className="font-semibold text-accent-2 underline-offset-2 hover:underline">
            Create an account
          </Link>
        </p>
      </Card>
    </div>
  );
}
