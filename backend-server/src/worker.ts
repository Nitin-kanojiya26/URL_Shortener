import { Worker } from 'bullmq';
import { sql, eq } from 'drizzle-orm';
import { redis } from './lib/redis.js';
import { db } from './db/index.js';
import { urls } from './db/schema.js';

export function startClickWorker(): Worker {
  const worker = new Worker(
    'url-clicks',
    async (job) => {
      const { shortCode } = job.data as { shortCode: string };
      await db
        .update(urls)
        .set({ clicks: sql`${urls.clicks} + 1` })
        .where(eq(urls.shortCode, shortCode));
    },
    { connection: redis, concurrency: 20 }
  );

  worker.on('failed', (job, err) => {
    console.error(`Click job ${job?.id} failed:`, err);
  });

  return worker;
}
