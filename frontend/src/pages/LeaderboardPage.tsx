import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, fetchLeaderboard } from "../api/client.js";
import type { LeaderboardEntry } from "../api/types.js";
import Leaderboard from "../components/Leaderboard.js";
import { Card, ErrorState, LoadingState, SectionTitle } from "../components/ui.js";
import { useMatches } from "../hooks/useMatches.js";
import { useAuth } from "../auth/AuthContext.js";

interface BoardState {
  phase: "loading" | "ready" | "error";
  error: string | null;
  entries: LeaderboardEntry[];
}

/** Standalone leaderboard page with a match switcher. */
export default function LeaderboardPage() {
  const { matchId: routeMatchId } = useParams();
  const { user } = useAuth();
  const matchesState = useMatches();
  const [selectedId, setSelectedId] = useState<string | null>(routeMatchId ?? null);
  const [reloadKey, setReloadKey] = useState(0);
  const [board, setBoard] = useState<BoardState>({
    phase: "loading",
    error: null,
    entries: [],
  });

  // Default to the first available match when none is in the URL.
  useEffect(() => {
    if (!selectedId && matchesState.matches.length > 0) {
      setSelectedId(matchesState.matches[0].id);
    }
  }, [matchesState.matches, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setBoard({ phase: "loading", error: null, entries: [] });

    fetchLeaderboard(selectedId)
      .then((response) => {
        if (!cancelled) {
          setBoard({ phase: "ready", error: null, entries: response.leaderboard });
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setBoard({
            phase: "error",
            error: cause instanceof ApiError ? cause.message : "Failed to load leaderboard",
            entries: [],
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId, reloadKey]);

  const selectedMatch = matchesState.matches.find((match) => match.id === selectedId);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-2xl font-black tracking-tight">Leaderboard</h1>
        <p className="text-sm text-dim">
          Exact bucket <strong className="text-ink">10 pts</strong> · within ±3{" "}
          <strong className="text-ink">3 pts</strong> · otherwise 0 — scored once per over.
        </p>
      </div>

      {matchesState.phase === "loading" && <LoadingState label="Loading matches" />}
      {matchesState.phase === "error" && (
        <ErrorState
          message={matchesState.error ?? "Failed to load matches"}
          onRetry={matchesState.reload}
        />
      )}

      {matchesState.phase === "ready" && matchesState.matches.length === 0 && (
        <p className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-dim">
          No matches available yet.
        </p>
      )}

      {matchesState.phase === "ready" && matchesState.matches.length > 0 && (
        <>
          {matchesState.matches.length > 1 && (
            <label className="block text-sm">
              <span className="mb-1 block text-dim">Match</span>
              <select
                value={selectedId ?? ""}
                onChange={(event) => setSelectedId(event.target.value)}
                className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink"
              >
                {matchesState.matches.map((match) => (
                  <option key={match.id} value={match.id}>
                    {match.teamA} vs {match.teamB}
                  </option>
                ))}
              </select>
            </label>
          )}

          <Card as="section" label="Points table">
            {board.phase === "loading" && <LoadingState label="Loading leaderboard" />}
            {board.phase === "error" && (
              <ErrorState
                message={board.error ?? "Failed to load leaderboard"}
                onRetry={() => setReloadKey((key) => key + 1)}
              />
            )}
            {board.phase === "ready" && (
              <>
                <Leaderboard entries={board.entries} currentUserId={user?.id} />
                {selectedMatch && (
                  <Link
                    to={`/match/${selectedMatch.id}`}
                    className="mt-4 inline-block text-sm font-semibold text-accent-2 underline-offset-2 hover:underline"
                  >
                    Open match centre →
                  </Link>
                )}
              </>
            )}
          </Card>
        </>
      )}

      <SectionTitle>How points work</SectionTitle>
      <Card as="div">
        <ul className="space-y-1.5 text-sm text-dim">
          <li>• Predicted the exact runs bucket of the over: <strong className="text-ink">10 points</strong></li>
          <li>• Actual runs within ±3 of your bucket's edge: <strong className="text-ink">3 points</strong></li>
          <li>• Anything else: <strong className="text-ink">0 points</strong> — scored exactly once when the over completes.</li>
        </ul>
      </Card>
    </div>
  );
}
