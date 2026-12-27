import { useParams } from "react-router-dom";
import AICommentary from "../components/AICommentary.js";
import BallByBallFeed from "../components/BallByBallFeed.js";
import ConnectionStatus from "../components/ConnectionStatus.js";
import FanChat from "../components/FanChat.js";
import Leaderboard from "../components/Leaderboard.js";
import LiveScoreboard from "../components/LiveScoreboard.js";
import MatchHeader from "../components/MatchHeader.js";
import PlayerStatistics from "../components/PlayerStatistics.js";
import PredictionPanel from "../components/PredictionPanel.js";
import AskTheMatch from "../components/AskTheMatch.js";
import TeamScorecard from "../components/TeamScorecard.js";
import { Card, ErrorState, LoadingState } from "../components/ui.js";
import { useMatchCentre } from "../hooks/useMatchCentre.js";
import { useAuth } from "../auth/AuthContext.js";

/** Live Match Centre — assembles every realtime component around one match. */
export default function MatchPage() {
  const { matchId = "demo" } = useParams();
  const { user } = useAuth();
  const centre = useMatchCentre(matchId);

  if (centre.phase === "loading") {
    return <LoadingState label="Loading match centre" />;
  }

  if (centre.phase === "error" || !centre.match) {
    return (
      <ErrorState
        message={centre.error ?? "Match not found"}
        onRetry={() => void centre.reload()}
      />
    );
  }

  const match = centre.match;
  const currentInnings =
    match.innings.find((innings) => innings.number === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MatchHeader match={match} />
        <ConnectionStatus status={centre.connection} />
      </div>

      <LiveScoreboard match={match} />

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Main column — score analysis + feeds */}
        <div className="space-y-4 lg:col-span-2">
          <Card label="Innings scorecard">
            <TeamScorecard innings={match.innings} />
          </Card>

          <Card label="Player statistics">
            <PlayerStatistics
              balls={centre.balls}
              inningsNumber={currentInnings?.number ?? match.currentInningsNumber}
            />
          </Card>

          <Card label="Live feeds">
            <div className="grid gap-6 sm:grid-cols-2">
              <BallByBallFeed balls={centre.balls} />
              <AICommentary commentary={centre.commentary} />
            </div>
          </Card>
        </div>

        {/* Side column — interact */}
        <div className="space-y-4">
          <Card label="Prediction panel">
            <PredictionPanel
              match={match}
              balls={centre.balls}
              isLoggedIn={user !== null}
              onSubmit={centre.placePrediction}
            />
          </Card>

          <Card label="Leaderboard">
            <Leaderboard entries={centre.leaderboard} currentUserId={user?.id} />
          </Card>

          <Card label="Fan chat" className="flex flex-col">
            <FanChat matchId={match.id} messages={centre.chat} onSend={centre.sendChat} />
          </Card>

          <Card label="Ask the match">
            <AskTheMatch ask={centre.ask} />
          </Card>
        </div>
      </div>
    </div>
  );
}
