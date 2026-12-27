/**
 * Simulator hooks: post-commit side effects for every delivered ball.
 * - Prediction scoring fires when a delivery completes an over.
 * - WebSocket fan-out is added in the realtime phase.
 * All hooks run AFTER the ball transaction commits (persist-before-broadcast).
 */
import type { Logger } from "../config/logger.js";
import type { SimulatorHooks } from "./simulator.js";
import { scoreCompletedOver } from "../predictions/scoring.js";

export function createSimulationHooks(logger: Logger): SimulatorHooks {
  return {
    onBall: (event) => {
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
    },
  };
}
