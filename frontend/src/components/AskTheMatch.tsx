import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client.js";
import { SectionTitle, Spinner } from "./ui.js";

const SUGGESTIONS = [
  "What is the current score?",
  "Who is scoring the most runs?",
  "How many wickets have fallen?",
  "Who is top of the leaderboard?",
];

interface Exchange {
  question: string;
  answer: string;
}

/**
 * Ask-the-Match: a question box answered from the backend's predefined,
 * grounded fact queries (the model only phrases verified numbers).
 */
export default function AskTheMatch({
  ask,
}: {
  ask(question: string): Promise<string>;
}) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Exchange[]>([]);

  const submit = async (value: string): Promise<void> => {
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setQuestion("");
    try {
      const answer = await ask(trimmed);
      setHistory((previous) => [...previous, { question: trimmed, answer }]);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Failed to get an answer");
      setQuestion(trimmed); // give the text back so it isn't lost
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void submit(question);
  };

  return (
    <div>
      <SectionTitle>Ask the match</SectionTitle>

      {history.length > 0 && (
        <ul aria-label="Question and answer history" className="mb-3 space-y-2">
          {history.map((exchange, index) => (
            <li key={`${exchange.question}-${index}`} className="rounded-lg border border-line bg-surface-2 p-3 text-sm">
              <p className="font-semibold text-accent-2">Q: {exchange.question}</p>
              <p className="mt-1 leading-relaxed text-ink">{exchange.answer}</p>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="ask-input">
          Ask a question about the match
        </label>
        <div className="flex gap-2">
          <input
            id="ask-input"
            type="text"
            value={question}
            maxLength={300}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder="e.g. Who took the last wicket?"
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink placeholder:text-dim/70"
          />
          <button
            type="submit"
            disabled={busy || question.trim().length === 0}
            className="shrink-0 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 text-sm font-bold text-accent-2 transition hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Ask
          </button>
        </div>
      </form>

      {busy && (
        <div className="mt-2">
          <Spinner label="Thinking" />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-wicket">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            disabled={busy}
            onClick={() => void submit(suggestion)}
            className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] text-dim transition hover:border-accent/40 hover:text-ink disabled:opacity-50"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </div>
  );
}
