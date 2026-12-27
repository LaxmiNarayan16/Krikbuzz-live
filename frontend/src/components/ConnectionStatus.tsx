import type { ConnectionStatus } from "../hooks/useRealtime.js";

const LABELS: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

/**
 * Socket status pill shown next to the scoreboard.
 * `aria-live="polite"` announces status changes to screen readers.
 */
export default function ConnectionStatus({ status }: { status: ConnectionStatus }) {
  const tone =
    status === "live"
      ? "border-accent/40 text-accent-2"
      : status === "offline"
        ? "border-wicket/40 text-wicket"
        : "border-warning/40 text-warning";

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full border bg-surface px-3 py-1 text-xs font-semibold ${tone}`}
    >
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${
          status === "live"
            ? "live-dot bg-accent"
            : status === "offline"
              ? "bg-wicket"
              : "bg-warning"
        }`}
      />
      {LABELS[status]}
    </span>
  );
}
