import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db } from './dist/db/index.js';
import { urls } from './dist/db/schema.js';
import { redis } from './dist/lib/redis.js';
import { encodeBase62 } from './dist/lib/base62.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const LINK_COUNT = 1000;
const TOTAL_REQUESTS = 10000;
const CONCURRENCY = 200;

async function run() {
  console.log(`Seeding ${LINK_COUNT} distinct URLs (80% cached in Redis, 20% cache-miss)...`);
  const codes = [];

  for (let i = 0; i < LINK_COUNT; i++) {
    const target = `https://example.com/user/${i}`;
    const [inserted] = await db
      .insert(urls)
      .values({ originalUrl: target, userId: `user_${i}` })
      .returning({ id: urls.id });

    const code = encodeBase62(inserted.id);
    await db.update(urls).set({ shortCode: code }).where(eq(urls.id, inserted.id));
    codes.push(code);

    // Warm 80% in Redis; leave 20% uncached to test Postgres fallback under load
    if (i % 5 !== 0) {
      await redis.set(`url:${code}`, target, 'EX', 86_400);
    }
  }

  console.log(`Running ${TOTAL_REQUESTS} redirects across ${LINK_COUNT} distinct links (${CONCURRENCY} concurrent)...\n`);

  const latencies = [];
  const statusCounts = {};
  let completed = 0;

  async function worker() {
    while (true) {
      const idx = completed++;
      if (idx >= TOTAL_REQUESTS) return;

      const code = codes[idx % codes.length];
      const start = performance.now();
      try {
        const res = await fetch(`${BASE_URL}/${code}`, { redirect: 'manual' });
        statusCounts[res.status] = (statusCounts[res.status] ?? 0) + 1;
      } catch {
        statusCounts.ERROR = (statusCounts.ERROR ?? 0) + 1;
      }
      latencies.push(performance.now() - start);
    }
  }

  const wallStart = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const wallMs = performance.now() - wallStart;

  latencies.sort((a, b) => a - b);
  const pct = (p) =>
    latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))].toFixed(2);

  console.log(`Duration:   ${(wallMs / 1000).toFixed(2)}s`);
  console.log(`Throughput: ${((TOTAL_REQUESTS / wallMs) * 1000).toFixed(0)} req/sec`);
  console.log(`Latency:    p50=${pct(50)}ms  p95=${pct(95)}ms  p99=${pct(99)}ms`);
  console.log(`Statuses:  `, statusCounts);

  await redis.quit();
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
