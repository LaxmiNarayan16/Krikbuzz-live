import { Router } from "express";

export const healthRouter = Router();

// Contract: GET /api/health -> { status: "ok" } (exact shape, no extra fields)
healthRouter.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});
