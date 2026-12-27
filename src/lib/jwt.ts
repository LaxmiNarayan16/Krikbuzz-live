import jwt from "jsonwebtoken";
import type { UserRole } from "@prisma/client";

export interface TokenPayload {
  sub: string; // user id
  username: string;
  role: UserRole;
}

const TOKEN_TTL = "7d";

const DEV_SECRET = "krikbuzz-dev-only-secret";

/**
 * Resolves the JWT signing secret.
 * Local/test environments fall back to a dev-only secret so `pnpm dev`
 * works without extra setup; production refuses to start without one
 * (parseEnv enforces this too — this is defense in depth).
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is required when NODE_ENV=production");
  }
  return DEV_SECRET;
}

export function signToken(payload: TokenPayload, secret: string): string {
  return jwt.sign(payload, secret, { expiresIn: TOKEN_TTL });
}

/** Verifies a token and returns its payload. Throws if invalid/expired. */
export function verifyToken(token: string, secret: string): TokenPayload {
  const decoded = jwt.verify(token, secret);
  if (typeof decoded === "string") {
    throw new Error("Invalid token payload");
  }
  const { sub, username, role } = decoded as jwt.JwtPayload & Partial<TokenPayload>;
  if (!sub || !username || !role) {
    throw new Error("Malformed token payload");
  }
  return { sub, username, role };
}
