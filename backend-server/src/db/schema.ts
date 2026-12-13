import { pgTable, bigserial, varchar, text, timestamp, integer, index } from 'drizzle-orm/pg-core';

export const urls = pgTable(
  'urls',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    shortCode: varchar('short_code', { length: 16 }).unique(),
    originalUrl: text('original_url').notNull(),
    userId: varchar('user_id', { length: 64 }),
    clicks: integer('clicks').default(0).notNull(),
    expiresAt: timestamp('expires_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_short_code').on(table.shortCode),
    index('idx_user_id').on(table.userId),
  ]
);