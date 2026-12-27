/** Shared test fixtures — shaped exactly like the backend serializers. */
import type {
  Ball,
  ChatMessage,
  Commentary,
  Innings,
  LeaderboardEntry,
  Match,
} from "../api/types.js";

export function makeInnings(overrides: Partial<Innings> = {}): Innings {
  return {
    number: 1,
    battingTeam: "India",
    bowlingTeam: "Australia",
    status: "IN_PROGRESS",
    totalRuns: 45,
    wickets: 2,
    legalBalls: 30,
    extras: 4,
    target: null,
    ...overrides,
  };
}

export function makeMatch(overrides: Partial<Match> = {}): Match {
  return {
    id: "demo",
    title: "T20 Series — 1st Match",
    teamA: "India",
    teamB: "Australia",
    venue: "Wankhede Stadium, Mumbai",
    status: "LIVE",
    currentInningsNumber: 1,
    lastSeq: 30,
    startedAt: "2026-01-01T13:00:00.000Z",
    completedAt: null,
    innings: [makeInnings(), makeInnings({ number: 2, status: "NOT_STARTED", totalRuns: 0, wickets: 0, legalBalls: 0 })],
    ...overrides,
  };
}

export function makeBall(seq: number, overrides: Partial<Ball> = {}): Ball {
  return {
    seq,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6),
    displayOver: Math.floor((seq - 1) / 6) + 1,
    ballInOver: (seq - 1) % 6,
    runs: seq % 2,
    extraType: null,
    extraRuns: 0,
    isWicket: false,
    wicketKind: null,
    batter: "S. Gill",
    bowler: "P. Cummins",
    description: "good length, defended",
    createdAt: `2026-01-01T13:0${seq % 10}:00.000Z`,
    ...overrides,
  };
}

export function makeChatMessage(id: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    userId: "u1",
    username: "fanatic42",
    text: "What a shot!",
    status: "APPROVED",
    createdAt: "2026-01-01T13:10:00.000Z",
    ...overrides,
  };
}

export function makeCommentary(overrides: Partial<Commentary> = {}): Commentary {
  return {
    kind: "BALL",
    ballSeq: 12,
    inningsNumber: null,
    text: "Four! Crashed through the covers!",
    highlights: [],
    createdAt: "2026-01-01T13:12:00.000Z",
    ...overrides,
  };
}

export function makeLeaderboardEntry(
  overrides: Partial<LeaderboardEntry> = {},
): LeaderboardEntry {
  return {
    userId: "u1",
    username: "fanatic42",
    points: 30,
    scoredPredictions: 3,
    totalPredictions: 5,
    ...overrides,
  };
}
