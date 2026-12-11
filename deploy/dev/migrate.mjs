import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { envSchema } from './dist/config/env.schema.js';

const env = envSchema.parse(process.env);
const pool = new pg.Pool({
  host: env.POSTGRES_HOST,
  port: env.POSTGRES_PORT,
  database: env.POSTGRES_DB,
  user: env.POSTGRES_USER,
  password: env.POSTGRES_PASSWORD,
  connectionTimeoutMillis: 5000,
  lock_timeout: 10_000,
  statement_timeout: 120_000,
});
try {
  await migrate(drizzle({ client: pool }), { migrationsFolder: '/app/migrations' });
  console.log('Database migrations applied');
} catch (error) {
  // Connection errors can contain credentials. Diagnose through PostgreSQL logs.
  console.error('Database migration failed; check PostgreSQL and migration files');
  console.error('Error code:', error.code ?? error.cause?.code ?? 'unknown');
  process.exitCode = 1;
} finally {
  await pool.end();
}
