/** Shared presentational primitives with built-in accessibility. */
import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
  as: Tag = "section",
  label,
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article";
  /** Accessible name for the region (screen readers). */
  label?: string;
}) {
  return (
    <Tag
      aria-label={label}
      className={`rounded-xl border border-line bg-surface p-4 sm:p-5 ${className}`}
    >
      {children}
    </Tag>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-dim">
      {children}
    </h2>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-dim">
      <span
        aria-hidden="true"
        className="size-5 animate-spin rounded-full border-2 border-line border-t-accent"
      />
      <span className="text-sm">{label}…</span>
    </div>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex justify-center rounded-xl border border-line bg-surface p-10">
      <Spinner label={label} />
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border border-wicket/40 bg-surface p-8 text-center"
    >
      <p className="text-sm text-ink">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-pitch transition hover:bg-accent-2"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-dim">
      {message}
    </p>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "red" | "blue" | "purple" | "amber";
}) {
  const tones = {
    neutral: "bg-surface-2 text-dim border-line",
    green: "bg-accent/15 text-accent-2 border-accent/30",
    red: "bg-wicket/15 text-wicket border-wicket/30",
    blue: "bg-boundary/15 text-boundary border-boundary/30",
    purple: "bg-six/15 text-six border-six/30",
    amber: "bg-warning/15 text-warning border-warning/30",
  } as const;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tones[tone]}`}
    >
      {children}
    </span>
  );
}
