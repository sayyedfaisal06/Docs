import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import pg from 'pg';

import { SCHEMA } from './schema.js';

/** What the stores need from a database: one statement at a time, each atomic by itself. */
export interface Database {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs several statements, without parameters. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

// Timestamps are BIGINT milliseconds, well within what a number holds exactly.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

/** Postgres at a connection string (Supabase's transaction pooler in production). */
export function connectPostgres(url: string, poolSize: number): Database {
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  const pool = new pg.Pool({
    connectionString: url,
    max: poolSize,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    // Encrypted, but Supabase's certificate is signed by its own CA, which Node doesn't know.
    ...(local ? {} : { ssl: { rejectUnauthorized: false } }),
  });
  // An idle connection dropped by the pooler is replaced on the next query; it isn't fatal.
  pool.on('error', () => {});
  return {
    // Unnamed statements only: the transaction pooler doesn't keep prepared ones.
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await pool.query(sql, params)).rows as T[],
    exec: async (sql) => {
      await pool.query(sql);
    },
    close: () => pool.end(),
  };
}

/**
 * Postgres running inside this process (PGlite), for development and tests without an account
 * anywhere: kept in the folder `path`, or in memory without one. It creates its own tables.
 */
export function embeddedPostgres(path?: string): Database {
  const ready = (async () => {
    const { PGlite } = await import('@electric-sql/pglite');
    if (path) mkdirSync(dirname(path), { recursive: true });
    const db = await PGlite.create(path ?? 'memory://');
    await db.exec(SCHEMA);
    return db;
  })();
  // Reported by the first query rather than as an unhandled rejection.
  ready.catch(() => {});
  return {
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await (await ready).query<T>(sql, params)).rows,
    exec: async (sql) => {
      await (await ready).exec(sql);
    },
    close: async () => (await ready).close(),
  };
}
