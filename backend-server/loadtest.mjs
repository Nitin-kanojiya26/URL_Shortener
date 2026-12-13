const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 50);
const TOTAL_REQUESTS = Number(process.env.TOTAL_REQUESTS ?? 500);

async function run() {
  // 1. Create a short URL to test
  const createRes = await fetch(`${BASE_URL}/api/shorten`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com' }),
  });

  if (!createRes.ok) {
    throw new Error(`Failed to create short URL: ${createRes.status} ${await createRes.text()}`);
  }

  const { shortCode } = await createRes.json();
  const targetUrl = `${BASE_URL}/${shortCode}`;
  console.log(`Load testing ${targetUrl} (${TOTAL_REQUESTS} requests, ${CONCURRENCY} concurrent)...\n`);

  const latencies = [];
  const statusCounts = {};
  let completed = 0;

  async function worker() {
    while (true) {
      const idx = completed++;
      if (idx >= TOTAL_REQUESTS) return;

      const start = performance.now();
      try {
        const res = await fetch(targetUrl, { redirect: 'manual' });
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
  const pct = (p) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))].toFixed(2);

  console.log(`Duration:   ${(wallMs / 1000).toFixed(2)}s`);
  console.log(`Throughput: ${((TOTAL_REQUESTS / wallMs) * 1000).toFixed(0)} req/sec`);
  console.log(`Latency:    p50=${pct(50)}ms  p95=${pct(95)}ms  p99=${pct(99)}ms`);
  console.log(`Statuses:  `, statusCounts);
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
