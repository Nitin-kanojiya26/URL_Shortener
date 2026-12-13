import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

export const db = drizzle(pool, { schema });

export async function ensureSchema(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS urls (
      id bigserial PRIMARY KEY,
      short_code varchar(16) UNIQUE,
      original_url text NOT NULL,
      user_id varchar(64),
      clicks integer DEFAULT 0 NOT NULL,
      expires_at timestamp,
      created_at timestamp DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_short_code ON urls (short_code);
    CREATE INDEX IF NOT EXISTS idx_user_id ON urls (user_id);
  `);
}