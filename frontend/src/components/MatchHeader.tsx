import type { Match } from "../api/types.js";
import { Badge } from "./ui.js";

function statusBadge(match: Match) {
  if (match.status === "LIVE") {
    return (
      <Badge tone="green">
        <span aria-hidden="true" className="live-dot size-1.5 rounded-full bg-accent" />
        LIVE
      </Badge>
    );
  }
  if (match.status === "COMPLETED") return <Badge tone="neutral">COMPLETED</Badge>;
  if (match.status === "ABANDONED") return <Badge tone="red">ABANDONED</Badge>;
  return <Badge tone="blue">SCHEDULED</Badge>;
}

/** Match title, teams, venue and status — the page's top banner. */
export default function MatchHeader({ match }: { match: Match }) {
  return (
    <header className="rounded-xl border border-line bg-gradient-to-br from-surface-2 to-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent-2">
            {match.title}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
            {match.teamA} <span className="text-dim">vs</span> {match.teamB}
          </h1>
          {match.venue && <p className="mt-1 text-sm text-dim">{match.venue}</p>}
        </div>
        <div className="flex items-center gap-2">{statusBadge(match)}</div>
      </div>
    </header>
  );
}
