import { useEffect, useRef } from "react";
import type { Ball } from "../api/types.js";
import { Badge, EmptyState, SectionTitle } from "./ui.js";

function ballLabel(ball: Ball): string {
  return `${ball.displayOver}.${ball.ballInOver}`;
}

function runBadge(ball: Ball) {
  if (ball.isWicket) return <Badge tone="red">W</Badge>;
  if (ball.extraType === "WIDE" || ball.extraType === "NO_BALL") {
    return <Badge tone="amber">{ball.extraType === "WIDE" ? "wd" : "nb"}</Badge>;
  }
  if (ball.runs === 6) return <Badge tone="purple">6</Badge>;
  if (ball.runs === 4) return <Badge tone="blue">4</Badge>;
  if (ball.runs === 0) return <Badge tone="neutral">•</Badge>;
  return <Badge tone="green">{ball.runs}</Badge>;
}

/**
 * Ball-by-ball feed, newest first. New arrivals animate in via CSS and the
 * list is announced politely to assistive tech.
 */
export default function BallByBallFeed({ balls }: { balls: Ball[] }) {
  const newest = balls[balls.length - 1];
  const newestSeq = newest?.seq ?? 0;
  const previousSeqRef = useRef(0);

  useEffect(() => {
    previousSeqRef.current = newestSeq;
  }, [newestSeq]);

  const descending = [...balls].reverse();

  return (
    <div>
      <SectionTitle>Ball by ball</SectionTitle>
      {descending.length === 0 ? (
        <EmptyState message="No deliveries yet — the feed starts with the first ball." />
      ) : (
        <ol
          aria-label="Ball by ball feed, newest first"
          aria-live="polite"
          className="max-h-[26rem] space-y-1.5 overflow-y-auto pr-1 scrollbar-thin"
        >
          {descending.map((ball) => (
            <li
              key={ball.seq}
              className={`flex items-start gap-3 rounded-lg px-3 py-2 text-sm ${
                ball.isWicket ? "bg-wicket/10 border border-wicket/30" : "bg-surface-2"
              }`}
            >
              <span className="w-10 shrink-0 font-mono text-xs text-dim">
                {ballLabel(ball)}
              </span>
              <span className="shrink-0">{runBadge(ball)}</span>
              <span className="min-w-0 flex-1">
                <span className="block leading-snug">{ball.description}</span>
                <span className="block text-xs text-dim">
                  {ball.batter} b {ball.bowler}
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
