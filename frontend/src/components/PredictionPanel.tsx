import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client.js";
import type { BucketLabel, Match } from "../api/types.js";
import { SectionTitle } from "./ui.js";

const BUCKETS: { value: BucketLabel; hint: string }[] = [
  { value: "0-5", hint: "0 to 5 runs" },
  { value: "6-10", hint: "6 to 10 runs" },
  { value: "11+", hint: "11 or more runs" },
];

interface PredictionPanelProps {
  match: Match;
  balls: { inningsNumber: number; overNumber: number }[];
  isLoggedIn: boolean;
  onSubmit(input: { innings: number; over: number; bucket: BucketLabel }): Promise<void>;
}

/**
 * Prediction form for the next un-started over.
 * Locking mirrors the server: an over with any delivery is closed (409).
 */
export default function PredictionPanel({
  match,
  balls,
  isLoggedIn,
  onSubmit,
}: PredictionPanelProps) {
  const startedOvers = useMemo(() => {
    const set = new Set<string>();
    for (const ball of balls) set.add(`${ball.inningsNumber}:${ball.overNumber}`);
    return set;
  }, [balls]);

  const availableInnings = match.innings.filter((entry) => entry.status !== "NOT_STARTED");
  // Before the first ball the innings rows exist but aren't started yet —
  // still allow picking either side.
  const selectableInnings =
    availableInnings.length > 0
      ? availableInnings
      : match.innings.length > 0
        ? match.innings
        : [{ number: 1, battingTeam: match.teamA, status: "NOT_STARTED" as const }];
  const [innings, setInnings] = useState<number>(
    () => availableInnings.find((entry) => entry.status === "IN_PROGRESS")?.number ?? 1,
  );

  const openOvers = useMemo(
    () =>
      Array.from({ length: 20 }, (_, index) => index + 1).filter(
        (over) => !startedOvers.has(`${innings}:${over - 1}`),
      ),
    [startedOvers, innings],
  );

  const [over, setOver] = useState<number>(() => 0); // 0 = unset until first open over known
  const [bucket, setBucket] = useState<BucketLabel>("0-5");
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const effectiveOver = openOvers.includes(over) ? over : (openOvers[0] ?? 0);

  if (match.status === "COMPLETED") {
    return (
      <div>
        <SectionTitle>Make your prediction</SectionTitle>
        <p className="rounded-lg border border-line bg-surface-2 p-4 text-sm text-dim">
          This match has finished — predictions are closed.
        </p>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <div>
        <SectionTitle>Make your prediction</SectionTitle>
        <p className="rounded-lg border border-line bg-surface-2 p-4 text-sm text-dim">
          <Link to="/login" className="font-semibold text-accent-2 underline-offset-2 hover:underline">
            Log in
          </Link>{" "}
          to predict how many runs the next over will produce — exact bucket{" "}
          <strong className="text-ink">10 pts</strong>, within ±3{" "}
          <strong className="text-ink">3 pts</strong>.
        </p>
      </div>
    );
  }

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (effectiveOver === 0 || busy) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await onSubmit({ innings, over: effectiveOver, bucket });
      setSuccess(`Locked in — over ${effectiveOver}, ${bucket} runs.`);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <SectionTitle>Make your prediction</SectionTitle>
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            <span className="mb-1 block text-dim">Innings</span>
            <select
              value={innings}
              onChange={(event) => {
                setInnings(Number(event.target.value));
                setSuccess(null);
              }}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink"
            >
              {selectableInnings.map((entry) => (
                <option key={entry.number} value={entry.number}>
                  {entry.number === 1 ? "1st" : "2nd"} — {entry.battingTeam}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block text-dim">Over</span>
            <select
              value={effectiveOver}
              onChange={(event) => {
                setOver(Number(event.target.value));
                setSuccess(null);
              }}
              className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-ink"
            >
              {Array.from({ length: 20 }, (_, index) => index + 1).map((candidate) => {
                const locked = startedOvers.has(`${innings}:${candidate - 1}`);
                return (
                  <option key={candidate} value={candidate} disabled={locked}>
                    Over {candidate}
                    {locked ? " (locked)" : ""}
                  </option>
                );
              })}
            </select>
          </label>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm text-dim">Runs in that over</legend>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Runs bucket">
            {BUCKETS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={bucket === option.value}
                onClick={() => {
                  setBucket(option.value);
                  setSuccess(null);
                }}
                className={`rounded-lg border px-2 py-2.5 text-center text-sm font-semibold transition ${
                  bucket === option.value
                    ? "border-accent bg-accent/15 text-accent-2"
                    : "border-line bg-surface-2 text-dim hover:border-accent/40 hover:text-ink"
                }`}
              >
                {option.value}
                <span className="mt-0.5 block text-[10px] font-normal">{option.hint}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={busy || effectiveOver === 0}
          className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-bold text-pitch transition hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Locking in…" : "Lock in prediction"}
        </button>

        {effectiveOver === 0 && (
          <p className="text-sm text-dim">Every over of this innings has started — nothing open.</p>
        )}
        {success && (
          <p role="status" className="rounded-lg border border-accent/40 bg-accent/10 p-3 text-sm text-accent-2">
            {success}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-wicket/40 bg-wicket/10 p-3 text-sm text-wicket">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
