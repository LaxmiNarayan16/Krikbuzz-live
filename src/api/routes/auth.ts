import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { User } from "@prisma/client";
import { getPrisma } from "../../infrastructure/prisma.js";
import { getJwtSecret, signToken } from "../../lib/jwt.js";
import { HttpError } from "../http-error.js";

export const authRouter = Router();

const signupSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3)
    .max(254)
    .email()
    .transform((value) => value.toLowerCase()),
  username: z
    .string()
    .trim()
    .min(3)
    .max(20)
    .regex(/^[a-zA-Z0-9_]+$/, "Username may contain only letters, numbers and underscores"),
  password: z.string().min(8, "Password must be at least 8 characters").max(72),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1)
    .max(254)
    .transform((value) => value.toLowerCase()),
  password: z.string().min(1),
});

function parseBody<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new HttpError(400, `Validation failed: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  }
  return result.data;
}

function publicUser(user: User): {
  id: string;
  username: string;
  email: string;
  role: string;
  createdAt: string;
} {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

function tokenFor(user: User, secret: string): string {
  return signToken({ sub: user.id, username: user.username, role: user.role }, secret);
}

// POST /api/auth/signup -> { token, user }
authRouter.post("/signup", async (req, res) => {
  const input = parseBody(signupSchema, req.body);
  const prisma = getPrisma();

  const existing = await prisma.user.findFirst({
    where: { OR: [{ email: input.email }, { username: input.username }] },
    select: { email: true, username: true },
  });
  if (existing) {
    throw new HttpError(
      409,
      existing.email === input.email ? "Email is already registered" : "Username is already taken",
    );
  }

  const passwordHash = await bcrypt.hash(input.password, 10);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      username: input.username,
      passwordHash,
    },
  });

  res.status(201).json({ token: tokenFor(user, getJwtSecret()), user: publicUser(user) });
});

// POST /api/auth/login -> { token, user }
authRouter.post("/login", async (req, res) => {
  const input = parseBody(loginSchema, req.body);
  const prisma = getPrisma();

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // Identical response for unknown email and wrong password (no enumeration).
  if (!user) {
    throw new HttpError(401, "Invalid email or password");
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    throw new HttpError(401, "Invalid email or password");
  }

  res.status(200).json({ token: tokenFor(user, getJwtSecret()), user: publicUser(user) });
});
