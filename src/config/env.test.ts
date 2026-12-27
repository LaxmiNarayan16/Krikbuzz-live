import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

const base = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
};

describe("parseEnv", () => {
  it("parses a complete environment", () => {
    const env = parseEnv({ ...base, NODE_ENV: "test", PORT: "5000" });
    expect(env.PORT).toBe(5000);
    expect(env.NODE_ENV).toBe("test");
    expect(env.CORS_ORIGIN).toEqual(["http://localhost:5173"]);
  });

  it("splits CORS_ORIGIN on commas", () => {
    const env = parseEnv({ ...base, CORS_ORIGIN: "https://a.com, https://b.com" });
    expect(env.CORS_ORIGIN).toEqual(["https://a.com", "https://b.com"]);
  });

  it("supplies local defaults outside production", () => {
    const env = parseEnv({ NODE_ENV: "development" });
    expect(env.DATABASE_URL).toContain("postgresql://");
    expect(env.REDIS_URL).toContain("redis://");
  });

  it("requires DATABASE_URL in production", () => {
    expect(() =>
      parseEnv({ NODE_ENV: "production", JWT_SECRET: "secret", REDIS_URL: "redis://x" }),
    ).toThrow(/DATABASE_URL/);
  });

  it("requires JWT_SECRET in production", () => {
    expect(() =>
      parseEnv({ NODE_ENV: "production", ...base }),
    ).toThrow(/JWT_SECRET/);
  });

  it("requires at least one AI provider key in production", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        ...base,
        JWT_SECRET: "secret",
      }),
    ).toThrow(/OPENAI_API_KEY or GEMINI_API_KEY/);
  });

  it("accepts production when an AI key is present", () => {
    const env = parseEnv({
      NODE_ENV: "production",
      ...base,
      JWT_SECRET: "secret",
      GEMINI_API_KEY: "gemini-key",
    });
    expect(env.GEMINI_API_KEY).toBe("gemini-key");
  });

  it("does not require AI keys outside production", () => {
    const env = parseEnv({ NODE_ENV: "test", ...base });
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it("rejects an invalid PORT", () => {
    expect(() => parseEnv({ ...base, PORT: "not-a-number" })).toThrow(/PORT/);
    expect(() => parseEnv({ ...base, PORT: "-1" })).toThrow(/PORT/);
  });
});
