/**
 * Types mirroring the backend's serialized JSON contract.
 * Field-by-field identical to the server's serializers — no guessing.
 */

export type MatchStatus = "SCHEDULED" | "LIVE" | "COMPLETED" | "ABANDONED";
export type InningsStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";

export interface Innings {
  number: number;
  battingTeam: string;
  bowlingTeam: string;
  status: InningsStatus;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  target: number | null;
}

export interface Match {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  venue: string | null;
  status: MatchStatus;
  currentInningsNumber: number;
  lastSeq: number;
  startedAt: string | null;
  completedAt: string | null;
  innings: Innings[];
}

export interface Ball {
  seq: number;
  inningsNumber: number;
  overNumber: number;
  displayOver: number;
  ballInOver: number;
  runs: number;
  extraType: string | null;
  extraRuns: number;
  isWicket: boolean;
  wicketKind: string | null;
  batter: string;
  bowler: string;
  description: string;
  createdAt: string;
}

export interface BallsResponse {
  matchId: string;
  since: number;
  balls: Ball[];
  hasMore: boolean;
  lastSeq: number;
}

export type BucketLabel = "0-5" | "6-10" | "11+";

export interface Prediction {
  id: string;
  innings: number;
  over: number;
  bucket: BucketLabel;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  username: string;
  points: number;
  scoredPredictions: number;
  totalPredictions: number;
}

export interface LeaderboardResponse {
  matchId: string;
  leaderboard: LeaderboardEntry[];
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  text: string;
  status: "APPROVED" | "REJECTED" | "PENDING";
  createdAt: string;
}

export interface ChatHistoryResponse {
  matchId: string;
  messages: ChatMessage[];
}

export interface Commentary {
  kind: "BALL" | "INNINGS_SUMMARY";
  ballSeq: number | null;
  inningsNumber: number | null;
  text: string;
  highlights: string[];
  createdAt: string;
}

export interface CommentaryResponse {
  matchId: string;
  commentary: Commentary[];
}

export interface PublicUser {
  id: string;
  username: string;
  email: string;
  role: string;
  createdAt: string;
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

/** WebSocket events (see backend realtime hub). */
export type RealtimeEvent =
  | { type: "ball"; seq: number }
  | { type: "chat"; message: ChatMessage }
  | { type: "commentary"; commentary: Commentary }
  | { type: "error"; error: string };
