import { describe, expect, it } from "vitest";
import { ballsLeft, clockTime, oversText, requiredRate, runRate, timeAgo } from "./format.js";

describe("oversText", () => {
  it("formats legal balls as overs", () => {
    expect(oversText(0)).toBe("0.0");
    expect(oversText(5)).toBe("0.5");
    expect(oversText(6)).toBe("1.0");
    expect(oversText(13)).toBe("2.1");
    expect(oversText(120)).toBe("20.0");
  });
});

describe("runRate", () => {
  it("returns 0.00 before any ball", () => {
    expect(runRate(0, 0)).toBe("0.00");
  });

  it("computes runs per over", () => {
    expect(runRate(50, 60)).toBe("5.00");
    expect(runRate(10, 12)).toBe("5.00");
    expect(runRate(7, 13)).toBe("3.23");
  });
});

describe("requiredRate", () => {
  it("handles no balls left", () => {
    expect(requiredRate(10, 0)).toBe("—");
  });

  it("computes the needed strike rate", () => {
    expect(requiredRate(12, 12)).toBe("6.00");
    expect(requiredRate(5, 6)).toBe("5.00");
  });
});

describe("ballsLeft", () => {
  it("never goes negative", () => {
    expect(ballsLeft(13)).toBe(107);
    expect(ballsLeft(120)).toBe(0);
    expect(ballsLeft(130)).toBe(0);
  });
});

describe("timeAgo", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");

  it("labels very recent times as just now", () => {
    expect(timeAgo("2026-01-01T11:59:55Z", now)).toBe("just now");
  });

  it("labels minutes and hours", () => {
    expect(timeAgo("2026-01-01T11:57:00Z", now)).toBe("3m ago");
    expect(timeAgo("2026-01-01T09:00:00Z", now)).toBe("3h ago");
    expect(timeAgo("2025-12-30T12:00:00Z", now)).toBe("2d ago");
  });

  it("never returns a negative label", () => {
    expect(timeAgo("2026-01-01T13:00:00Z", now)).toBe("just now");
  });
});

describe("clockTime", () => {
  it("formats HH:MM", () => {
    expect(clockTime("2026-01-01T09:05:00")).toMatch(/^\d{2}:\d{2}$/);
  });
});
