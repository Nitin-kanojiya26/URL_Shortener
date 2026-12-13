import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from './db/index.js';
import { urls } from './db/schema.js';
import { redis, clickQueue } from './lib/redis.js';
import { encodeBase62 } from './lib/base62.js';
import { startClickWorker } from './worker.js';

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });
await app.register(rateLimit, {
  redis,
  max: 100,
  timeWindow: '1 minute',
});

const shortenSchema = z.object({
  url: z
    .string()
    .url()
    .refine(
      (val) => val.startsWith('http://') || val.startsWith('https://'),
      'Only http/https URLs are allowed'
    ),
  customAlias: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{3,16}$/)
    .optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

app.get('/health', async () => ({ ok: true }));

app.post(
  '/api/shorten',
  { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const parsed = shortenSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues });
    }

    const { url, customAlias, expiresInDays } = parsed.data;
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * 86_400_000)
      : null;

    let shortCode = customAlias;

    if (shortCode) {
      try {
        await db.insert(urls).values({ shortCode, originalUrl: url, expiresAt });
      } catch {
        return reply.status(409).send({ error: 'Custom alias already taken' });
      }
    } else {
      const [inserted] = await db
        .insert(urls)
        .values({ originalUrl: url, expiresAt })
        .returning({ id: urls.id });

      shortCode = encodeBase62(inserted.id);
      await db.update(urls).set({ shortCode }).where(eq(urls.id, inserted.id));
    }

    const cacheTtl = expiresInDays ? expiresInDays * 86_400 : 86_400;
    await redis.set(`url:${shortCode}`, url, 'EX', cacheTtl);

    const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
    return reply.status(201).send({
      shortCode,
      shortUrl: `${baseUrl}/${shortCode}`,
    });
  }
);

app.get('/api/urls/:code', async (req, reply) => {
  const { code } = req.params as { code: string };
  const [record] = await db
    .select()
    .from(urls)
    .where(eq(urls.shortCode, code))
    .limit(1);

  if (!record) {
    return reply.status(404).send({ error: 'URL not found' });
  }

  return reply.send({ ...record, id: record.id.toString() });
});

app.get('/:code', { config: { rateLimit: false } }, async (req, reply) => {
  const { code } = req.params as { code: string };
  const cacheKey = `url:${code}`;

  let originalUrl = await redis.get(cacheKey);
  if (originalUrl === '__NOT_FOUND__') {
    return reply.status(404).send({ error: 'URL not found' });
  }

  if (!originalUrl) {
    const [record] = await db
      .select({ originalUrl: urls.originalUrl, expiresAt: urls.expiresAt })
      .from(urls)
      .where(eq(urls.shortCode, code))
      .limit(1);

    if (!record || (record.expiresAt && record.expiresAt < new Date())) {
      await redis.set(cacheKey, '__NOT_FOUND__', 'EX', 60);
      return reply.status(404).send({ error: 'URL not found' });
    }

    originalUrl = record.originalUrl;
    await redis.set(cacheKey, originalUrl, 'EX', 86_400);
  }

  clickQueue
    .add('track', {
      shortCode: code,
      userAgent: req.headers['user-agent'] ?? '',
      ip: req.ip,
      timestamp: Date.now(),
    })
    .catch((err) => app.log.error(err, 'Failed to enqueue click'));

  return reply.redirect(originalUrl, 302);
});

startClickWorker();

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: '0.0.0.0' });