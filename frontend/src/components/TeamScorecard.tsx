import type { Innings } from "../api/types.js";
import { oversText, runRate } from "../lib/format.js";
import { EmptyState, SectionTitle } from "./ui.js";

const STATUS_LABEL: Record<Innings["status"], string> = {
  NOT_STARTED: "To bat",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
};

/** Per-innings summary rows: total, wickets, overs, extras, run rate. */
export default function TeamScorecard({ innings }: { innings: Innings[] }) {
  const played = innings.filter((entry) => entry.status !== "NOT_STARTED");

  return (
    <div>
      <SectionTitle>Scorecard</SectionTitle>
      {played.length === 0 ? (
        <EmptyState message="No innings started yet." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-dim">
                <th scope="col" className="py-2 pr-3">Team</th>
                <th scope="col" className="py-2 pr-3 text-right">Score</th>
                <th scope="col" className="py-2 pr-3 text-right">Overs</th>
                <th scope="col" className="py-2 pr-3 text-right">Extras</th>
                <th scope="col" className="py-2 text-right">RR</th>
              </tr>
            </thead>
            <tbody>
              {played.map((entry) => (
                <tr key={entry.number} className="border-b border-line/60 last:border-0">
                  <td className="py-2.5 pr-3">
                    <span className="font-semibold">{entry.battingTeam}</span>
                    <span className="ml-2 text-xs text-dim">{STATUS_LABEL[entry.status]}</span>
                  </td>
                  <td className="py-2.5 pr-3 text-right font-bold">
                    {entry.totalRuns}/{entry.wickets}
                  </td>
                  <td className="py-2.5 pr-3 text-right">{oversText(entry.legalBalls)}</td>
                  <td className="py-2.5 pr-3 text-right text-dim">{entry.extras}</td>
                  <td className="py-2.5 text-right">
                    {runRate(entry.totalRuns, entry.legalBalls)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
