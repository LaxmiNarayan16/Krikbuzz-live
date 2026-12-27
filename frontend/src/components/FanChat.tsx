import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client.js";
import type { ChatMessage } from "../api/types.js";
import { useAuth } from "../auth/AuthContext.js";
import { clockTime } from "../lib/format.js";
import { EmptyState, SectionTitle, Spinner } from "./ui.js";

const MAX_LENGTH = 500;

/**
 * Fan chat: approved history + realtime fan-out, with rate-limit (429
 * countdown) and moderation (422) feedback from the API.
 */
export default function FanChat({
  matchId,
  messages,
  onSend,
}: {
  matchId: string;
  messages: ChatMessage[];
  onSend(text: string): Promise<void>;
}) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const listRef = useRef<HTMLOListElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to the newest message when the list grows.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length]);

  // Tick while a rate-limit cooldown is active.
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  const cooldownSec = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  const cooldownActive = cooldownSec > 0;

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || busy || cooldownActive) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(trimmed);
      setText("");
    } catch (cause) {
      if (cause instanceof ApiError) {
        setError(cause.message);
        if (cause.status === 429 && cause.retryAfterSec) {
          setCooldownUntil(Date.now() + cause.retryAfterSec * 1000);
          setNow(Date.now());
        }
      } else {
        setError("Failed to send — try again");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <SectionTitle>Fan chat</SectionTitle>

      {messages.length === 0 ? (
        <EmptyState message="No messages yet — say hello!" />
      ) : (
        <ol
          ref={listRef}
          aria-label="Chat messages"
          className="max-h-72 space-y-2 overflow-y-auto pr-1 scrollbar-thin"
        >
          {messages.map((message) => (
            <li key={message.id} className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`truncate font-semibold ${
                    message.userId === user?.id ? "text-accent-2" : "text-ink"
                  }`}
                >
                  {message.username}
                </span>
                <time className="shrink-0 text-[10px] text-dim" dateTime={message.createdAt}>
                  {clockTime(message.createdAt)}
                </time>
              </div>
              <p className="mt-0.5 break-words leading-snug text-dim">{message.text}</p>
            </li>
          ))}
          <div ref={bottomRef} />
        </ol>
      )}

      {user ? (
        <form onSubmit={(event) => void handleSubmit(event)} className="mt-3">
          <label className="sr-only" htmlFor={`chat-input-${matchId}`}>
            Message
          </label>
          <div className="flex gap-2">
            <input
              id={`chat-input-${matchId}`}
              type="text"
              value={text}
              maxLength={MAX_LENGTH}
              onChange={(event) => setText(event.target.value)}
              placeholder="Cheer your team…"
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm text-ink placeholder:text-dim/70"
            />
            <button
              type="submit"
              disabled={busy || cooldownActive || text.trim().length === 0}
              className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-bold text-pitch transition hover:bg-accent-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {cooldownActive ? `${cooldownSec}s` : busy ? "…" : "Send"}
            </button>
          </div>
          <p className="mt-1 text-right text-[10px] text-dim">
            {text.length}/{MAX_LENGTH}
          </p>
          {error && (
            <p role="alert" className="mt-1 text-xs text-wicket">
              {error}
            </p>
          )}
        </form>
      ) : (
        <p className="mt-3 rounded-lg border border-line bg-surface-2 p-3 text-sm text-dim">
          <Link to="/login" className="font-semibold text-accent-2 underline-offset-2 hover:underline">
            Log in
          </Link>{" "}
          to join the chat — messages are moderated before they appear.
        </p>
      )}

      {busy && <Spinner label="Sending" />}
    </div>
  );
}
