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

## Environment

Copy `.env.example` to `.env`. Local defaults for `DATABASE_URL` and `REDIS_URL` are applied automatically outside production; in production `DATABASE_URL`, `REDIS_URL`, and `JWT_SECRET` are required.

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis connection string |
| `CORS_ORIGIN` | Comma-separated allowed browser origins |
| `JWT_SECRET` | JWT signing secret (required in production) |
| `OPENAI_API_KEY` | OpenAI key, backend only (required in production) |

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
| POST | `/api/matches/:id/chat` | `{text}` (rate-limited) |
| POST | `/api/matches/:id/ask` | `{question}` → `{answer}` |
| POST | `/api/matches/:id/simulate` | Admin only |
| WS | `/ws?matchId=<id>&since=<seq>` | `{type:"ball", seq}` events |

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
