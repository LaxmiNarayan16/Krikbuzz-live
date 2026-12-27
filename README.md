# Krikbuzz Live

Real-time cricket match centre for Indian cricket fans — live ball-by-ball feed, AI commentary, over predictions with a leaderboard, and moderated fan chat.

Node.js + Express + TypeScript + PostgreSQL (**Neon**) + Redis backend, React + Vite + Tailwind frontend, WebSocket live ball feed.

## Stack

- **Backend:** Node 22+, Express 5, TypeScript (ESM), Prisma + PostgreSQL, Redis (rate limiting), native `ws` WebSockets, Zod validation, Pino logging, JWT auth (bcryptjs)
- **Frontend:** React 18, Vite 7, Tailwind CSS 4 (dark sports theme, mobile-first), React Router 6
- **Neon services:** Lakebase Postgres (database), Auth (Managed Better Auth), AI Gateway (OpenAI-compatible LLM proxy) — declared as code in `neon.ts`
- **Testing:** Vitest + Supertest (unit/integration), WebSocket integration tests, browser-driven WS smoke script (`scripts/ws-smoke.mjs`)
- **Infra:** Docker Compose (PostgreSQL 16, Redis 7) for local development

## Neon setup (infrastructure as code)

The project is linked to Neon (`Krikbuzz` project, `production` branch) via `neon.ts`:

```ts
import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: true,        // Neon Auth (Managed Better Auth)
  aiGateway: true,   // Neon AI Gateway (OpenAI-compatible)
  branch: (branch) => (branch.isDefault ? {} : {}),
});
```

Typical workflow:

```bash
neon deploy          # provision services + pull env vars into .env
neon config status   # show live branch config
neon config plan     # dry-run diff
neon env pull        # re-pull env vars only
```

`neon deploy` writes the branch credentials into `.env` (git-ignored): the pooled
`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`,
`NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN`, and — once `buckets` is
declared in `neon.ts` — the S3 vars (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`AWS_ENDPOINT_URL_S3`, `AWS_REGION`).

Apply the schema and seed the demo match:

```bash
pnpm prisma:migrate deploy   # applies prisma/migrations to the Neon branch
pnpm db:seed                 # demo match + admin user
```

> **Secrets:** `.env` and `.neon` are git-ignored. Never commit real credentials;
> `.env.example` documents every variable with placeholders only.

## Quick start

```bash
# 1. Install dependencies (PowerShell users: pnpm.cmd)
pnpm install

# 2a. Neon path (default): .env already contains the pulled Neon vars
pnpm prisma:migrate:deploy && pnpm db:seed

# 2b. Or fully local: start PostgreSQL + Redis via Docker, use .env.example defaults
pnpm db:up

# 3. Run the API (http://localhost:4000)
pnpm dev:api

# 4. Run the frontend (http://localhost:5173, proxies /api and /ws to :4000)
pnpm --dir frontend dev

# 5. Verify
curl http://localhost:4000/api/health   # -> {"status":"ok"}
```

Run tests and builds:

```bash
pnpm test        # backend vitest (134 tests, runs against local Postgres — never Neon)
pnpm check       # tsc --noEmit
pnpm build       # tsc build -> dist/
pnpm --dir frontend test    # frontend vitest (59 tests)
pnpm --dir frontend build   # tsc + vite build
```

> **Note on Redis:** the chat rate limiter needs Redis; without it the limiter
> fails open (logged warning) and its integration test skips. The realtime hub
> fans out in-process (single API instance), so Redis Pub/Sub is not required.

## Environment

Copy `.env.example` to `.env`. Local defaults for `DATABASE_URL` and `REDIS_URL`
are applied automatically outside production; in production `DATABASE_URL`,
`REDIS_URL`, and `JWT_SECRET` are required.

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `DATABASE_URL` | PostgreSQL connection string (Neon pooled URL after `neon deploy`) |
| `DATABASE_URL_UNPOOLED` | Direct Neon URL (for migrations if preferred) |
| `REDIS_URL` | Redis connection string |
| `CORS_ORIGIN` | Comma-separated allowed browser origins |
| `JWT_SECRET` | JWT signing secret (required in production) |
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | AI provider keys, backend only |
| `OPENAI_MODEL` / `GEMINI_MODEL` | Optional model overrides |
| `NEON_AUTH_BASE_URL` / `NEON_AUTH_JWKS_URL` | Neon Auth endpoints (pulled by `neon deploy`) |
| `NEON_AI_GATEWAY_BASE_URL` / `NEON_AI_GATEWAY_TOKEN` | Neon AI Gateway credentials (pulled) |
| `NEON_AI_GATEWAY_MODEL` | Optional gateway model override (default: auto-picked from `/v1/models`) |
| `AWS_*` | Neon Object Storage S3 credentials (pulled when `buckets` declared) |
| `VITE_API_URL` (frontend) | API origin; empty = same-origin (dev proxy) |

At least one AI provider key is required in production. Keys never leave the backend. Providers are tried as a chain — **OpenAI → Neon AI Gateway → Gemini** — so an outage or a disabled gateway on one provider never takes the AI features down.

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
| WS | `/ws?matchId=<id>&since=<seq>` | Realtime events — see below |

## WebSocket (realtime)

Connect to `ws://<host>/ws?matchId=<id>&since=<seq>`:

- **Missed-ball replay** — every ball with `seq > since` is replayed on connect, in order, before live events; omit `since` for live-only. Reconnect with your last known seq to resume with no gaps or duplicates (replay → live handoff is lossless even if a ball commits mid-replay).
- **Event types**
  - `{type:"ball", seq:<int>}` — exact contract event, emitted only **after** the ball row commits (persist-before-broadcast)
  - `{type:"chat", message}` — approved chat messages, post-persist
  - `{type:"commentary", commentary}` — AI ball commentary and innings summaries, post-persist
  - `{type:"error", error}` — followed by a close
- **Close codes** — `4400` bad request · `4403` Origin not allowed (checked against `CORS_ORIGIN`) · `4404` unknown match · `4500` internal error · `1001` server shutting down.
- **Heartbeat** — server pings every 30s; clients that miss two pongs are terminated.
- **Single instance** — fan-out is in-process (the demo simulator runs in the same process), so one API instance serves all sockets.

## Demo match

`demo` — India vs Australia, 1st T20I at Wankhede. Created by `pnpm db:seed`:

- Emits **at least 1 ball every 3 seconds**, loops forever (innings restart after 20 overs).
- Ball `seq` is unique, increasing, **persisted before broadcast** — reconnects replay exactly what was missed.
- One API instance only — never run two against the same database.

## AI features

- **Ball commentary** — generated asynchronously (post-commit hook) for notable deliveries only (4+ runs, wicket, extras) with a 5s per-match gap; never blocks the ball broadcast; skipped entirely when no AI key is configured (never fabricated).
- **Ask-the-Match** — intent detection → predefined fact queries → model phrasing with strict "no invented stats" instructions; deterministic fact fallback on failure or when keyless.
- **Innings summaries** — generated when an innings completes, `highlights` always contains **exactly 3** verified facts (AI JSON or fact-based fallback); one row per innings (updated, not duplicated).
- **Moderation** — OpenAI Moderations API (if OpenAI active) → AI JSON classification via the provider chain (Neon AI Gateway / Gemini) → local blocklist; a failed upstream never lets unmoderated content through.
- **Provider chain** — every AI call tries the configured providers in order (OpenAI → Neon AI Gateway → Gemini) and falls through on failure. The Neon AI Gateway is OpenAI-compatible and auto-activates once the Neon account has prepaid credits; while it answers `403 paid_plan_required` the app backs off for 10 minutes per window and Gemini keeps serving.

## Frontend

`frontend/` — React 18 + Vite 7 + Tailwind CSS 4, deployed to Vercel:

- **Pages:** Home, Match Centre (`/match/:id`), Login, Signup, Profile, Leaderboard
- **Components (11):** `MatchHeader`, `LiveScoreboard`, `TeamScorecard`, `PlayerStatistics`, `BallByBallFeed`, `AICommentary`, `PredictionPanel`, `Leaderboard`, `FanChat`, `AskTheMatch`, `ConnectionStatus`
- **Data flow:** REST bootstrap → WebSocket with `since=<last seq>` → debounced REST sync on ball events (ball details are never trusted from WS payloads); silent catch-up on every (re)open; fatal close codes (4400/4403/4404) never retry
- **States:** loading / empty / error / disconnected everywhere; no fake data; dark sports theme with green accents; mobile-first, keyboard accessible (`:focus-visible`, ARIA live regions, reduced-motion support)
- **Tests:** 59 Vitest tests (jsdom + Testing Library) across 11 files

## Testing

```bash
pnpm test                     # backend: 134 passed, 1 skipped (Redis rate-limit test)
pnpm --dir frontend test      # frontend: 59 passed
node scripts/ws-smoke.mjs     # live WS smoke: replay, live cadence, fan-out
```

The backend suite pins `DATABASE_URL` to the local Postgres in `vitest.config.ts`
so tests never write to the Neon production branch.

## Deployment

- **Frontend → Vercel:** root directory `frontend`, build `tsc --noEmit && vite build`, output `dist`. Set `VITE_API_URL` to the API origin.
- **API + WS → a host with persistent WebSockets** (Railway, Render, Fly.io, a VM): `npm run build && npm start` (`node --env-file-if-exists=.env dist/api/server.js`). Set `NODE_ENV=production`, `JWT_SECRET`, `CORS_ORIGIN=https://<frontend-origin>`, and the pulled Neon vars. Run exactly **one** instance (demo simulator + in-process fan-out).
- **Database → Neon:** already configured; apply migrations with `pnpm prisma:migrate:deploy` on release.

## Project layout

```
src/
  api/            Express app, routes, middleware
  realtime/       WebSocket hub (/ws)
  simulation/     Demo match simulator
  ai/             Provider abstraction, commentary, ask-the-match
  moderation/     Chat moderation
  predictions/    Buckets + scoring
  config/         Environment parsing, logger
  infrastructure/ Prisma + Redis clients
frontend/         React + Vite + Tailwind app (Vercel)
prisma/           Schema + migrations + seed
scripts/          WS smoke script
neon.ts           Neon infrastructure-as-code (services + branch policy)
```
