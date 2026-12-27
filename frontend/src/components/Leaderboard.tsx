import type { LeaderboardEntry } from "../api/types.js";
import { EmptyState, SectionTitle } from "./ui.js";

const RANK_TONES = ["text-warning", "text-neutral-300", "text-amber-600"];

/** Points table: rank, username (current user highlighted), points. */
export default function Leaderboard({
  entries,
  currentUserId,
  heading = "Leaderboard",
}: {
  entries: LeaderboardEntry[];
  currentUserId?: string | null;
  heading?: string;
}) {
  return (
    <div>
      <SectionTitle>{heading}</SectionTitle>
      {entries.length === 0 ? (
        <EmptyState message="No predictions yet — be the first to lock one in." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-dim">
                <th scope="col" className="py-2 pr-3">#</th>
                <th scope="col" className="py-2 pr-3">Fan</th>
                <th scope="col" className="py-2 pr-3 text-right">Scored</th>
                <th scope="col" className="py-2 text-right">Points</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => {
                const isCurrent = entry.userId === currentUserId;
                return (
                  <tr
                    key={entry.userId}
                    className={`border-b border-line/60 last:border-0 ${
                      isCurrent ? "bg-accent/10" : ""
                    }`}
                  >
                    <td className={`py-2.5 pr-3 font-bold ${RANK_TONES[index] ?? "text-dim"}`}>
                      {index + 1}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium">{entry.username}</span>
                      {isCurrent && (
                        <span className="ml-2 text-[10px] font-bold uppercase text-accent-2">
                          you
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-dim">
                      {entry.scoredPredictions}/{entry.totalPredictions}
                    </td>
                    <td className="py-2.5 text-right font-bold">{entry.points}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
