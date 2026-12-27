/**
 * Simulator hooks: post-commit side effects for every delivered ball.
 * - Prediction scoring fires when a delivery completes an over.
 * - AI ball commentary is generated for notable deliveries (async).
 * - AI innings summaries are generated when an innings finishes (async).
 * - WebSocket fan-out is added in the realtime phase.
 * All hooks run AFTER the ball transaction commits (persist-before-broadcast)
 * and none of them may throw into the simulation loop.
 */
import type { Logger } from "../config/logger.js";
import type { SimulatorHooks } from "./simulator.js";
import { scoreCompletedOver } from "../predictions/scoring.js";
import { generateBallCommentary, generateInningsSummary } from "../ai/commentary.js";
import { getHub } from "../realtime/hub.js";

export function createSimulationHooks(logger: Logger): SimulatorHooks {
  return {
    onBall: (event) => {
      // Realtime fan-out: fires only after the ball transaction committed
      // (persist-before-broadcast). Exactly {type:"ball", seq}.
      getHub().broadcast(event.matchId, { type: "ball", seq: event.ball.seq });

      const over = event.overCompleted;
      if (over) {
        scoreCompletedOver(event.matchId, over.inningsNumber, over.overNumber)
          .then((scored) => {
            if (scored > 0) {
              logger.info(
                { matchId: event.matchId, ...over, scored },
                "predictions scored for over",
              );
            }
          })
          .catch((error: unknown) => {
            logger.error({ err: error, matchId: event.matchId }, "prediction scoring failed");
          });
      }

      // AI commentary is generated off the hot path; a failure here must
      // never affect the ball feed (generateBallCommentary no-ops without
      // an AI key or for non-notable deliveries).
      generateBallCommentary(event.matchId, event.ball, logger).catch((error: unknown) => {
        logger.error({ err: error, matchId: event.matchId }, "ball commentary generation failed");
      });
    },

    onInningsCompleted: ({ matchId, inningsNumber }) => {
      generateInningsSummary(matchId, inningsNumber, logger).catch((error: unknown) => {
        logger.error({ err: error, matchId, inningsNumber }, "innings summary generation failed");
      });
    },
  };
}
