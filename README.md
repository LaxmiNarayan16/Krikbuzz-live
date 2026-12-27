# Krikbuzz Live

Real-time cricket match centre for Indian cricket fans.

Node.js + Express + TypeScript + PostgreSQL (Prisma) + Redis backend, React + Vite + Tailwind frontend, WebSocket live ball feed.

## Stack

- **Backend:** Node 22+, Express 5, TypeScript (ESM), Prisma + PostgreSQL, Redis (rate limiting + Pub/Sub), native `ws` WebSockets, Zod validation, Pino logging, JWT auth (bcryptjs)
- **Frontend:** React 18, Vite, Tailwind CSS (dark sports theme)
- **Testing:** Vitest + Supertest (unit/integration), WebSocket integration tests, k6 load tests
- **Infra:** Docker Compose (PostgreSQL 16, Redis 7)

## Quick start

```bash
# 1. Install dependencies (PowerShell users: pnpm.cmd)
pnpm install

# 2. Start PostgreSQL + Redis
pnpm db:up

# 3. Generate the Prisma client and run migrations
pnpm prisma:generate
pnpm prisma:migrate:deploy

# 4. Run the API (http://localhost:4000)
pnpm dev:api

# 5. Verify
curl http://localhost:4000/api/health   # -> {"status":"ok"}
```

Run tests:

```bash
pnpm test        # vitest
pnpm check       # tsc --noEmit
pnpm build       # tsc build
```

> **Note on Redis:** `docker compose up -d` starts Redis alongside PostgreSQL. Without a running Redis the API still works — the chat rate limiter fails open (logged warning) and its integration test skips; unit tests cover the limiter with an in-memory stub. Production must provide `REDIS_URL`.

## Environment

Copy `.env.example` to `.env`. Local defaults for `DATABASE_URL` and `REDIS_URL` are applied automatically outside production; in production `DATABASE_URL`, `REDIS_URL`, and `JWT_SECRET` are required.

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis connection string |
| `CORS_ORIGIN` | Comma-separated allowed browser origins |
| `JWT_SECRET` | JWT signing secret (required in production) |
| `OPENAI_API_KEY` | OpenAI key, backend only (preferred AI provider when set) |
| `GEMINI_API_KEY` | Google Gemini key, backend only |
| `OPENAI_MODEL` / `GEMINI_MODEL` | Optional model overrides (defaults: `gpt-4o-mini` / `gemini-flash-lite-latest`) |

At least one AI provider key is required in production. Keys never leave the backend.

## API (contract)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | `{status:"ok"}` |
| POST | `/api/auth/signup` | `{token,user}` |
| POST | `/api/auth/login` | `{token,user}` |
| GET | `/api/matches` | List matches |
| GET | `/api/matches/:id/balls?since=<seq>` | Ball replay |
| POST | `/api/matches/:id/predictions` | Auth required. `{innings, over, bucket}` — over is 1-based (1–20), bucket is `0-5` \| `6-10` \| `11+`. One per user/innings/over; locked at the over's first delivery |
| GET | `/api/matches/:id/leaderboard` | Points table: exact bucket **10**, actual runs within ±3 of your bucket's edge **3**, else **0** — scored exactly once when the over completes |
| POST | `/api/matches/:id/chat` | Auth required. `{text}` (≤500 chars). Redis rate limit **5 msgs/10s per user → 429** (with `Retry-After`); moderation reject → **422** (persisted as `REJECTED`) |
| GET | `/api/matches/:id/chat` | Approved history, ascending. `?limit=1-100&before=<ISO>` backwards pagination |
| POST | `/api/matches/:id/ask` | `{question}` → `{answer}`. Grounded in predefined DB fact queries (score, top scorers, overs, recent balls, leaderboard) — the model only phrases verified numbers; on AI failure it falls back to the raw facts |
| GET | `/api/matches/:id/commentary` | AI commentary feed. `?limit=1-100&after=<ISO>&kind=BALL\|INNINGS_SUMMARY`, oldest-first |
| POST | `/api/matches/:id/simulate` | Admin only |
| WS | `/ws?matchId=<id>&since=<seq>` | `{type:"ball", seq}` events |

## AI features

- **Ball commentary** — generated asynchronously (post-commit hook) for notable deliveries only (4+ runs, wicket, extras) with a 5s per-match gap; never blocks the ball broadcast; skipped entirely when no AI key is configured (never fabricated).
- **Ask-the-Match** — intent detection → predefined fact queries → model phrasing with strict "no invented stats" instructions; deterministic fact fallback on failure or when keyless.
- **Innings summaries** — generated when an innings completes, `highlights` always contains **exactly 3** verified facts (AI JSON or fact-based fallback); one row per innings (updated, not duplicated).
- **Moderation** — OpenAI Moderations API (if OpenAI key) → Gemini JSON classification (if Gemini key) → local blocklist; a failed upstream never lets unmoderated content through.

## Project layout

```
src/
  api/            Express app, routes, WebSocket server
  config/         Environment parsing, logger
  infrastructure/ Prisma + Redis clients
  web/            React frontend (later phases)
prisma/           Schema + migrations
tests/            WebSocket integration + k6 load tests
```
