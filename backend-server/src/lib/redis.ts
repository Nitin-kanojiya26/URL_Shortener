import { Redis } from 'ioredis';
import { Queue } from 'bullmq';

export const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
  maxRetriesPerRequest: null,
});

export const clickQueue = new Queue('url-clicks', {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: 100,
  },
});