/**
 * Pure delivery-outcome generator for the demo simulator.
 * No I/O, no randomness beyond an injectable rng — fully unit-testable.
 */

export type ExtraTypeValue = "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE" | "PENALTY";

export interface DeliveryContext {
  legalBalls: number; // legal balls already bowled in the innings
  wickets: number;
  totalRuns: number;
  target: number | null; // chase target for innings 2
  batter: string;
  bowler: string;
}

export interface DeliveryOutcome {
  runs: number; // runs off the bat
  extraType: ExtraTypeValue | null;
  extraRuns: number;
  isWicket: boolean;
  wicketKind: string | null;
  legal: boolean; // counts toward the 6 balls of the over
  description: string;
}

export type Rng = () => number;

const WICKET_KINDS = ["bowled", "caught", "run out", "lbw", "stumped"];

/**
 * Weighted random delivery. Weights sum to 1.0.
 * wide 3%, no-ball 2%, wicket 5%, dot 30%, 1:30%, 2:8%, 3:2%, 4:12%, 6:8%.
 */
export function generateDelivery(ctx: DeliveryContext, rng: Rng = Math.random): DeliveryOutcome {
  const roll = rng();

  const base = (partial: Partial<DeliveryOutcome>): DeliveryOutcome => ({
    runs: 0,
    extraType: null,
    extraRuns: 0,
    isWicket: false,
    wicketKind: null,
    legal: true,
    description: "",
    ...partial,
  });

  const describe = (text: string): string => `${ctx.bowler} to ${ctx.batter}: ${text}`;

  if (roll < 0.03) {
    return base({
      extraType: "WIDE",
      extraRuns: 1,
      legal: false,
      description: describe("wide, 1 extra"),
    });
  }
  if (roll < 0.05) {
    return base({
      extraType: "NO_BALL",
      extraRuns: 1,
      runs: rng() < 0.4 ? 1 : 0,
      legal: false,
      description: describe("no ball, 1 extra"),
    });
  }
  if (roll < 0.10) {
    const kind = WICKET_KINDS[Math.floor(rng() * WICKET_KINDS.length)] ?? "bowled";
    return base({
      isWicket: true,
      wicketKind: kind,
      description: describe(`OUT (${kind})`),
    });
  }
  if (roll < 0.40) {
    return base({ description: describe("dot ball") });
  }
  if (roll < 0.70) {
    return base({ runs: 1, description: describe("1 run") });
  }
  if (roll < 0.78) {
    return base({ runs: 2, description: describe("2 runs") });
  }
  if (roll < 0.80) {
    return base({ runs: 3, description: describe("3 runs") });
  }
  if (roll < 0.92) {
    return base({ runs: 4, description: describe("FOUR!") });
  }
  return base({ runs: 6, description: describe("SIX!") });
}

export function isInningsOver(
  innings: { legalBalls: number; wickets: number; totalRuns: number; target: number | null },
): boolean {
  if (innings.wickets >= 10) return true; // all out
  if (innings.legalBalls >= 120) return true; // 20 overs faced
  if (innings.target !== null && innings.totalRuns >= innings.target) return true; // chased down
  return false;
}
