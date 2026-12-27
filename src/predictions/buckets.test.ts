import { describe, expect, it } from "vitest";
import {
  BUCKET_LABELS,
  bucketForRuns,
  labelToBucket,
  pointsFor,
  POINTS,
} from "./buckets.js";

describe("bucketForRuns", () => {
  it("maps run totals to the correct bucket", () => {
    expect(bucketForRuns(0)).toBe("ZERO_TO_FIVE");
    expect(bucketForRuns(5)).toBe("ZERO_TO_FIVE");
    expect(bucketForRuns(6)).toBe("SIX_TO_TEN");
    expect(bucketForRuns(10)).toBe("SIX_TO_TEN");
    expect(bucketForRuns(11)).toBe("ELEVEN_PLUS");
    expect(bucketForRuns(36)).toBe("ELEVEN_PLUS");
  });
});

describe("bucket labels", () => {
  it("round-trips every label", () => {
    for (const bucket of ["ZERO_TO_FIVE", "SIX_TO_TEN", "ELEVEN_PLUS"] as const) {
      expect(labelToBucket(BUCKET_LABELS[bucket])).toBe(bucket);
    }
  });
});

describe("pointsFor (exact 10 / within ±3 runs 3 / else 0)", () => {
  it("awards 10 for an exact bucket", () => {
    expect(pointsFor("ZERO_TO_FIVE", 0)).toBe(POINTS.EXACT);
    expect(pointsFor("ZERO_TO_FIVE", 5)).toBe(POINTS.EXACT);
    expect(pointsFor("SIX_TO_TEN", 7)).toBe(POINTS.EXACT);
    expect(pointsFor("SIX_TO_TEN", 10)).toBe(POINTS.EXACT);
    expect(pointsFor("ELEVEN_PLUS", 11)).toBe(POINTS.EXACT);
    expect(pointsFor("ELEVEN_PLUS", 45)).toBe(POINTS.EXACT);
  });

  it("awards 3 when actual runs are within 3 runs of the bucket edge", () => {
    // predicted 0-5: 6,7,8 are within 3; 9 is 4 away
    expect(pointsFor("ZERO_TO_FIVE", 6)).toBe(POINTS.CLOSE);
    expect(pointsFor("ZERO_TO_FIVE", 7)).toBe(POINTS.CLOSE);
    expect(pointsFor("ZERO_TO_FIVE", 8)).toBe(POINTS.CLOSE);
    // predicted 6-10: below edge
    expect(pointsFor("SIX_TO_TEN", 5)).toBe(POINTS.CLOSE);
    expect(pointsFor("SIX_TO_TEN", 3)).toBe(POINTS.CLOSE);
    expect(pointsFor("SIX_TO_TEN", 11)).toBe(POINTS.CLOSE);
    expect(pointsFor("SIX_TO_TEN", 13)).toBe(POINTS.CLOSE);
    // predicted 11+: 10,9,8 are within 3; 7 is 4 away
    expect(pointsFor("ELEVEN_PLUS", 10)).toBe(POINTS.CLOSE);
    expect(pointsFor("ELEVEN_PLUS", 9)).toBe(POINTS.CLOSE);
    expect(pointsFor("ELEVEN_PLUS", 8)).toBe(POINTS.CLOSE);
  });

  it("awards 0 when actual runs are more than 3 away", () => {
    expect(pointsFor("ZERO_TO_FIVE", 9)).toBe(POINTS.WRONG);
    expect(pointsFor("ZERO_TO_FIVE", 20)).toBe(POINTS.WRONG);
    expect(pointsFor("SIX_TO_TEN", 0)).toBe(POINTS.WRONG);
    expect(pointsFor("SIX_TO_TEN", 14)).toBe(POINTS.WRONG);
    expect(pointsFor("ELEVEN_PLUS", 7)).toBe(POINTS.WRONG);
    expect(pointsFor("ELEVEN_PLUS", 0)).toBe(POINTS.WRONG);
  });
});
