import type { NextFunction, Request, Response } from "express";
import type { UserRole } from "@prisma/client";
import { getJwtSecret, verifyToken } from "../../lib/jwt.js";
import { HttpError } from "../http-error.js";

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}

/** Requires a valid JWT; attaches `req.user` or throws 401. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    next(new HttpError(401, "Missing or invalid authorization token"));
    return;
  }
  // Resolved outside the try/catch: a missing secret in production must
  // surface as a 500 (sync throw -> Express error handler), not a 401.
  const secret = getJwtSecret();
  try {
    const payload = verifyToken(token, secret);
    req.user = { id: payload.sub, username: payload.username, role: payload.role };
    next();
  } catch {
    next(new HttpError(401, "Missing or invalid authorization token"));
  }
}

/** Requires `requireAuth` to have run AND an ADMIN role; throws 403 otherwise. */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new HttpError(401, "Missing or invalid authorization token"));
    return;
  }
  if (req.user.role !== "ADMIN") {
    next(new HttpError(403, "Admin access required"));
    return;
  }
  next();
}
