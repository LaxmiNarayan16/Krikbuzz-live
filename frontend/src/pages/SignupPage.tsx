import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client.js";
import { useAuth } from "../auth/AuthContext.js";
import { Card } from "../components/ui.js";

const USERNAME_RE = /^[a-zA-Z0-9_]+$/;

export default function SignupPage() {
  const { signup } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const validate = (): string | null => {
    if (!email.trim()) return "Enter your email";
    if (!username.trim()) return "Choose a username";
    if (!USERNAME_RE.test(username.trim())) {
      return "Username may contain only letters, numbers and underscores";
    }
    if (password.length < 8) return "Password must be at least 8 characters";
    return null;
  };

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy) return;
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signup({
        email: email.trim(),
        username: username.trim(),
        password,
      });
      navigate("/", { replace: true });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Sign up failed — try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <Card as="article" label="Sign up">
        <h1 className="text-xl font-black tracking-tight">Join Krikbuzz Live</h1>
        <p className="mt-1 text-sm text-dim">
          Predict overs, chat with fans and top the leaderboard.
        </p>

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
            <span className="mb-1 block text-dim">Username</span>
            <input
              type="text"
              autoComplete="username"
              required
              minLength={3}
              maxLength={20}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink placeholder:text-dim/70"
              placeholder="cricketfan99"
            />
            <span className="mt-1 block text-[11px] text-dim">
              3–20 characters: letters, numbers, underscores
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block text-dim">Password</span>
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink"
              placeholder="At least 8 characters"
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
            {busy ? "Creating account…" : "Sign up"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-dim">
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-accent-2 underline-offset-2 hover:underline">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  );
}
