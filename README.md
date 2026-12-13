# Scalable URL Shortener (100k+ Users)

A production-oriented, read-optimized URL shortener built with **TypeScript**, **Fastify**, **PostgreSQL (Drizzle ORM)**, **Redis**, **BullMQ**, and a minimal **Vite + React** frontend.

Designed around a read-heavy (~100:1 read/write) workload: redirects resolve from Redis in sub-millisecond cache lookups and never block on PostgreSQL writes for click analytics.

---

## System Design

### Architecture

```mermaid
flowchart LR
    Client["Client / Browser"] -->|POST /api/shorten| API["Fastify API (TypeScript)"]
    Client -->|GET /:code| API

    API -->|1. Cache Lookup / Warm| Redis[("Redis 7\nCache + Rate Limit + Queue")]
    API -->|2. Cache Miss / Insert| PG[("PostgreSQL 16\nDurable Storage")]
    API -.->|3. Enqueue Click| Redis

    Redis -.->|4. Consume Jobs| Worker["BullMQ Click Worker"]
    Worker -->|5. Increment clicks| PG
```

### Key Engineering Decisions

1. **Collision-Free Short Code Generation (Base62 + `BIGSERIAL`)**
   - Avoids random string generation and retry loops.
   - Inserts the row into PostgreSQL to obtain an atomic `BIGSERIAL` ID, adds an offset (`1_000_000n`) so codes start at 4+ characters, and encodes it in **Base62** (`0-9a-zA-Z`).
   - 7 Base62 characters support $62^7 \approx 3.5\text{ trillion}$ unique URLs.
   - Custom aliases (`3–16` chars) are enforced atomically by a `UNIQUE` constraint on `short_code`.

2. **Cache-Aside Redirects & Negative Caching (`GET /:code`)**
   - **Cache Hit:** `redis.get("url:" + code)` returns the target URL without touching PostgreSQL.
   - **Negative Cache:** Missing or expired codes are cached as `__NOT_FOUND__` for `60s` to prevent cache-penetration attacks from hammering PostgreSQL.
   - **Cache Miss:** Queries PostgreSQL, validates `expiresAt`, warms Redis (`EX 86400`), and redirects.

3. **Non-Blocking Analytics Pipeline (BullMQ + Redis)**
   - `GET /:code` enqueues `{ shortCode, userAgent, ip, timestamp }` to BullMQ (`url-clicks`) **without `await`ing** the database update.
   - `startClickWorker()` runs passively on the event loop (`concurrency: 20`) and executes `UPDATE urls SET clicks = clicks + 1`.
   - Redirects stay fast and unaffected by PostgreSQL row-lock contention on viral links.

4. **`302` vs `301` Redirects**
   - Uses **`302 Found`** instead of `301 Moved Permanently` so browsers do not permanently cache the redirect—ensuring every click is counted and link expirations are respected.

5. **Tiered Rate Limiting**
   - `POST /api/shorten` is rate-limited via `@fastify/rate-limit` backed by Redis (`20 req/min` per IP) to prevent abuse.
   - `GET /:code` disables per-IP rate limiting so shared networks (NAT, mobile carriers, offices) and high-traffic bursts are not throttled.

---

## Database Schema (`urls`)

| Column | Type | Notes |
| :--- | :--- | :--- |
| `id` | `bigserial` | Primary key, source for Base62 encoding |
| `short_code` | `varchar(16)` | Unique, indexed (`idx_short_code`) |
| `original_url` | `text` | Validated `http://` or `https://` URL |
| `user_id` | `varchar(64)` | Indexed (`idx_user_id`) for user link queries |
| `clicks` | `integer` | Incremented asynchronously by BullMQ worker |
| `expires_at` | `timestamp` | Optional expiration timestamp |
| `created_at` | `timestamp` | Default `now()` |

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Health check (`{ ok: true }`) |
| `POST` | `/api/shorten` | Create short URL (`{ url, customAlias?, expiresInDays? }`) |
| `GET` | `/api/urls/:code` | Fetch link metadata and click count |
| `GET` | `/:code` | `302` redirect to original URL + async click tracking |

---

## Load Test Results

Benchmarked locally against a single Node.js (`tsx watch`) instance with Dockerized PostgreSQL 16.2 and Redis 7.2.4.

### 1. Single Viral Link — 10,000 Requests (`loadtest.mjs`)
- **Configuration:** `10,000` requests, `200` concurrent connections (`http://localhost:3000/4c96`)
- **Duration:** `3.05s`
- **Throughput:** **`3,278 req/sec`**
- **Latency:** `p50 = 52.75ms` · `p95 = 95.62ms` · `p99 = 236.65ms`
- **Status Codes:** `10,000 × 302` (`0` errors)
- **Analytics Accuracy:** Verified `clicks: 10000` in PostgreSQL via `GET /api/urls/4c96` (`0` dropped events)

### 2. Multi-User Workload — 1,000 Distinct Links, 10,000 Requests (`loadtest-multi.mjs`)
- **Configuration:** `1,000` distinct user links (**80% pre-cached in Redis, 20% cold cache-misses** hitting PostgreSQL), `10,000` requests, `200` concurrent connections
- **Duration:** `3.03s`
- **Throughput:** **`3,299 req/sec`**
- **Latency:** `p50 = 48.14ms` · `p95 = 94.97ms` · `p99 = 259.81ms`
- **Status Codes:** `10,000 × 302` (`0` errors)

---

## Project Structure

```text
URL_Shortener/
├── backend-server/
│   ├── src/
│   │   ├── db/
│   │   │   ├── index.ts          # pg Pool + ensureSchema()
│   │   │   └── schema.ts         # Drizzle urls table & indexes
│   │   ├── lib/
│   │   │   ├── base62.ts         # Base62 encoder
│   │   │   └── redis.ts          # ioredis + BullMQ clickQueue
│   │   ├── server.ts             # Fastify API & redirect handler
│   │   └── worker.ts             # Passive BullMQ click consumer
│   ├── docker-compose.yml
│   ├── loadtest.mjs              # Single-link benchmark
│   └── loadtest-multi.mjs        # Multi-user mixed cache-hit/miss benchmark
└── client-server/
    ├── public/favicon.svg        # Custom SVG logo
    └── src/
        ├── App.tsx               # Minimalist React UI
        └── index.css
```

---

## Getting Started

### 1. Start PostgreSQL & Redis
```powershell
cd backend-server
docker compose up -d
```

### 2. Configure Environment (`backend-server/.env`)
```env
PORT=3000
BASE_URL=http://localhost:3000
DATABASE_URL=postgresql://app:app_password@localhost:5433/url_shortener
REDIS_URL=redis://localhost:6379
```

### 3. Run Backend
```powershell
cd backend-server
npm install
npm run dev
```

### 4. Run Frontend
```powershell
cd client-server
npm install
npm run dev
```
Open **http://localhost:5173**.

---

## Scaling Beyond Single Instance

1. **Horizontal API Scaling:** `server.ts` is stateless—run multiple instances behind Nginx / ALB / Cloudflare.
2. **Batch Click Flushing:** For sustained 10k+ req/sec on a single hot link, aggregate clicks in Redis (`HINCRBY click_counts <code> 1`) and flush to PostgreSQL every 5–10 seconds in batches instead of 1 `UPDATE` per click.
3. **Database Pooling & Read Replicas:** Place **PgBouncer** in front of PostgreSQL and route cache-miss reads to read replicas.
