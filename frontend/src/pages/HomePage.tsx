import { Link } from "react-router-dom";
import type { Match } from "../api/types.js";
import { useMatches } from "../hooks/useMatches.js";
import { oversText } from "../lib/format.js";
import { Badge, Card, ErrorState, LoadingState } from "../components/ui.js";

function MatchCard({ match }: { match: Match }) {
  const current =
    match.innings.find((innings) => innings.number === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];
  const started = current && current.status !== "NOT_STARTED";

  return (
    <Card as="article" className="flex flex-col gap-3 transition hover:border-accent/40">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent-2">
            {match.title}
          </p>
          <h2 className="mt-1 text-lg font-bold leading-tight">
            {match.teamA} vs {match.teamB}
          </h2>
        </div>
        {match.status === "LIVE" ? (
          <Badge tone="green">
            <span aria-hidden="true" className="live-dot size-1.5 rounded-full bg-accent" />
            LIVE
          </Badge>
        ) : (
          <Badge tone="neutral">{match.status}</Badge>
        )}
      </div>

      {match.venue && <p className="text-xs text-dim">{match.venue}</p>}

      {started ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
          <span className="font-bold">
            {current.totalRuns}/{current.wickets}
          </span>{" "}
          <span className="text-dim">
            ({oversText(current.legalBalls)} ov) — {current.battingTeam}
          </span>
        </p>
      ) : (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-dim">Yet to start</p>
      )}

      <Link
        to={`/match/${match.id}`}
        className="mt-auto rounded-lg bg-accent px-4 py-2 text-center text-sm font-bold text-pitch transition hover:bg-accent-2"
      >
        Open match centre
      </Link>
    </Card>
  );
}

export default function HomePage() {
  const { phase, error, matches, reload } = useMatches();

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-accent/30 bg-gradient-to-br from-surface-2 via-surface to-surface p-6 sm:p-10">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-accent-2">
          Real-time cricket
        </p>
        <h1 className="mt-2 text-3xl font-black tracking-tight sm:text-5xl">
          Every ball. <span className="text-accent-2">Live.</span>
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-dim sm:text-base">
          Ball-by-ball feed, AI commentary, over predictions and fan chat — the whole
          match centre, second by second.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            to="/match/demo"
            className="rounded-lg bg-accent px-5 py-2.5 text-sm font-bold text-pitch transition hover:bg-accent-2"
          >
            Watch the demo match
          </Link>
          <Link
            to="/signup"
            className="rounded-lg border border-line px-5 py-2.5 text-sm font-bold text-ink transition hover:border-accent/40"
          >
            Create an account
          </Link>
        </div>
      </section>

      <section aria-labelledby="matches-heading">
        <h2 id="matches-heading" className="mb-3 text-xs font-semibold uppercase tracking-widest text-dim">
          Matches
        </h2>
        {phase === "loading" && <LoadingState label="Loading matches" />}
        {phase === "error" && <ErrorState message={error ?? "Failed to load"} onRetry={reload} />}
        {phase === "ready" && matches.length === 0 && (
          <p className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-dim">
            No matches scheduled right now — check back soon.
          </p>
        )}
        {phase === "ready" && matches.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {matches.map((match) => (
              <MatchCard key={match.id} match={match} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
