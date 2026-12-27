import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  CORS_ORIGIN: z
    .string()
    .default("http://localhost:5173")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean)),
  JWT_SECRET: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).optional(),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parses and validates process.env.
 * In non-production environments, local Docker defaults are supplied for
 * DATABASE_URL and REDIS_URL so `pnpm dev` works out of the box.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const isProduction = source.NODE_ENV === "production";
  const withDefaults: NodeJS.ProcessEnv = { ...source };

  if (!isProduction) {
    withDefaults.DATABASE_URL ??= "postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz";
    withDefaults.REDIS_URL ??= "redis://localhost:6379";
  }

  if (isProduction && !withDefaults.JWT_SECRET) {
    throw new Error("JWT_SECRET is required when NODE_ENV=production");
  }

  const parsed = envSchema.safeParse(withDefaults);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  // AI features (commentary, Ask-the-Match, summaries) require at least one
  // provider key in production. Checked after parsing so DATABASE_URL /
  // REDIS_URL problems surface first.
  if (isProduction && !parsed.data.OPENAI_API_KEY && !parsed.data.GEMINI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY or GEMINI_API_KEY is required when NODE_ENV=production",
    );
  }

  return parsed.data;
}
