import type { Commentary } from "../api/types.js";
import { timeAgo } from "../lib/format.js";
import { Badge, EmptyState, SectionTitle } from "./ui.js";

function CommentaryIcon({ kind }: { kind: Commentary["kind"] }) {
  return kind === "INNINGS_SUMMARY" ? (
    <Badge tone="purple">Innings summary</Badge>
  ) : (
    <Badge tone="green">Commentary</Badge>
  );
}

/**
 * AI commentary feed: one-line ball commentary plus innings summaries with
 * exactly 3 highlights (server guarantees the count).
 */
export default function AICommentary({ commentary }: { commentary: Commentary[] }) {
  const ordered = [...commentary].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div>
      <SectionTitle>AI commentary</SectionTitle>
      {ordered.length === 0 ? (
        <EmptyState message="AI commentary appears for notable balls — four sixes, wickets and extras." />
      ) : (
        <ul aria-label="AI commentary feed" className="space-y-2">
          {ordered.map((entry) => (
            <li
              key={`${entry.kind}-${entry.ballSeq ?? entry.inningsNumber}-${entry.createdAt}`}
              className="rounded-lg border border-line bg-surface-2 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <CommentaryIcon kind={entry.kind} />
                <time className="text-xs text-dim" dateTime={entry.createdAt}>
                  {timeAgo(entry.createdAt)}
                </time>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-ink">{entry.text}</p>
              {entry.highlights.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-line pt-2">
                  {entry.highlights.map((highlight) => (
                    <li
                      key={highlight}
                      className="flex gap-2 text-xs text-dim before:content-['▸'] before:text-accent"
                    >
                      {highlight}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
