import type { Request } from "express";
import { z, type ZodTypeAny } from "zod";
import { HttpError } from "./http-error.js";

/** Parses a request body or throws HttpError 400 with itemized issues. */
export function parseBody<T extends ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new HttpError(
      400,
      `Validation failed: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
    );
  }
  return result.data;
}

/** Express 5 param typing can be string | string[] — normalize to string. */
export function paramId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : String(raw ?? "");
}
