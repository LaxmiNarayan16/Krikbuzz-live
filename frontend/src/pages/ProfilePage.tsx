import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, fetchLeaderboard, fetchMatches } from "../api/client.js";
import type { LeaderboardEntry, Match } from "../api/types.js";
import { useAuth } from "../auth/AuthContext.js";
import { Card, ErrorState, LoadingState, SectionTitle, Badge } from "../components/ui.js";
import { timeAgo } from "../lib/format.js";

interface Standing {
  match: Match;
  rank: number;
  entry: LeaderboardEntry;
}

interface StandingsState {
  phase: "loading" | "ready" | "error";
  error: string | null;
  standings: Standing[];
}

/** Profile: account details + the user's leaderboard standing per match. */
export default function ProfilePage() {
  const { user, logout } = useAuth();
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<StandingsState>({
    phase: "loading",
    error: null,
    standings: [],
  });

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setState((previous) => ({ ...previous, phase: "loading", error: null }));

    (async () => {
      try {
        const { matches } = await fetchMatches();
        const standings: Standing[] = [];
        for (const match of matches.slice(0, 5)) {
          const board = await fetchLeaderboard(match.id);
          const index = board.leaderboard.findIndex((row) => row.userId === user.id);
          if (index !== -1) {
            standings.push({ match, rank: index + 1, entry: board.leaderboard[index] });
          }
        }
        if (!cancelled) setState({ phase: "ready", error: null, standings });
      } catch (cause) {
        if (!cancelled) {
          setState({
            phase: "error",
            error: cause instanceof ApiError ? cause.message : "Failed to load standings",
            standings: [],
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, reloadKey]);

  if (!user) return null; // RequireAuth already redirects; belt and braces

  const totalPoints = state.standings.reduce((sum, row) => sum + row.entry.points, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card as="article" label="Your profile">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <span
              aria-hidden="true"
              className="flex size-14 items-center justify-center rounded-full bg-accent text-xl font-black text-pitch"
            >
              {user.username.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <h1 className="text-xl font-black tracking-tight">{user.username}</h1>
              <p className="text-sm text-dim">{user.email}</p>
              <p className="mt-1 text-xs text-dim">
                Joined {timeAgo(user.createdAt)} ·{" "}
                <Badge tone={user.role === "ADMIN" ? "purple" : "neutral"}>{user.role}</Badge>
              </p>
            </div>
          </div>

          <div className="text-right">
            <p className="text-3xl font-black text-accent-2">{totalPoints}</p>
            <p className="text-xs uppercase tracking-wide text-dim">total points</p>
          </div>
        </div>
      </Card>

      <Card as="section" label="Leaderboard standings">
        <SectionTitle>Your standings</SectionTitle>
        {state.phase === "loading" && <LoadingState label="Loading standings" />}
        {state.phase === "error" && (
          <ErrorState
            message={state.error ?? "Failed to load standings"}
            onRetry={() => setReloadKey((key) => key + 1)}
          />
        )}
        {state.phase === "ready" && state.standings.length === 0 && (
          <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-dim">
            You haven't made any predictions yet.{" "}
            <Link to="/match/demo" className="font-semibold text-accent-2 underline-offset-2 hover:underline">
              Open the match centre
            </Link>{" "}
            to lock in your first pick.
          </p>
        )}
        {state.phase === "ready" && state.standings.length > 0 && (
          <ul className="space-y-2">
            {state.standings.map((row) => (
              <li
                key={row.match.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-4 py-3"
              >
                <div>
                  <Link
                    to={`/match/${row.match.id}`}
                    className="font-semibold hover:text-accent-2 hover:underline"
                  >
                    {row.match.teamA} vs {row.match.teamB}
                  </Link>
                  <p className="text-xs text-dim">
                    {row.entry.scoredPredictions}/{row.entry.totalPredictions} predictions scored
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-black">
                    #{row.rank} <span className="text-dim">·</span> {row.entry.points} pts
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={logout}
          className="rounded-lg border border-line px-4 py-2 text-sm font-semibold text-dim transition hover:border-wicket/50 hover:text-wicket"
        >
          Log out
        </button>
      </div>
    </div>
  );
}
