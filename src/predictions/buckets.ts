/**
 * Prediction bucket definitions and scoring rules.
 *
 * Rules (agreed): exact bucket = 10 points; actual runs within 3 runs of
 * the predicted bucket's edge = 3 points; anything further = 0 points.
 * Points are awarded exactly once, when the over completes.
 */
import type { PredictionBucket } from "@prisma/client";

export const BUCKET_VALUES = ["0-5", "6-10", "11+"] as const;

export type BucketLabel = (typeof BUCKET_VALUES)[number];

export const BUCKET_LABELS: Record<PredictionBucket, BucketLabel> = {
  ZERO_TO_FIVE: "0-5",
  SIX_TO_TEN: "6-10",
  ELEVEN_PLUS: "11+",
};

const BUCKET_BY_LABEL: Record<BucketLabel, PredictionBucket> = {
  "0-5": "ZERO_TO_FIVE",
  "6-10": "SIX_TO_TEN",
  "11+": "ELEVEN_PLUS",
};

export function labelToBucket(label: BucketLabel): PredictionBucket {
  return BUCKET_BY_LABEL[label];
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "ZERO_TO_FIVE";
  if (runs <= 10) return "SIX_TO_TEN";
  return "ELEVEN_PLUS";
}

export const POINTS = {
  EXACT: 10,
  CLOSE: 3,
  WRONG: 0,
} as const;

const RANGES: Record<PredictionBucket, { low: number; high: number }> = {
  ZERO_TO_FIVE: { low: 0, high: 5 },
  SIX_TO_TEN: { low: 6, high: 10 },
  ELEVEN_PLUS: { low: 11, high: Number.POSITIVE_INFINITY },
};

/** Distance in runs from `actualRuns` to the predicted bucket's range (0 = inside). */
function distanceToRange(predicted: PredictionBucket, actualRuns: number): number {
  const { low, high } = RANGES[predicted];
  if (actualRuns < low) return low - actualRuns;
  if (actualRuns > high) return actualRuns - high;
  return 0;
}

export function pointsFor(predicted: PredictionBucket, actualRuns: number): number {
  const distance = distanceToRange(predicted, actualRuns);
  if (distance === 0) return POINTS.EXACT;
  if (distance <= 3) return POINTS.CLOSE;
  return POINTS.WRONG;
}
