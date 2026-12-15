import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const dataDir = () => path.resolve(process.env.FARM_DATA_DIR || 'data');
let sqlite, pool;
let pending = Promise.resolve();

export function database() {
  if (process.env.DATABASE_URL) throw new Error('SQLite disabled while DATABASE_URL is set');
  if (!sqlite) {
    mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
    sqlite = new DatabaseSync(path.join(dataDir(), 'farm.sqlite'));
    sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
  }
  return sqlite;
}

async function postgres() {
  const { Pool } = await import('pg');
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL, allowExitOnIdle: true });
  const client = await pool.connect();
  const query = async (sql, args) => {
    let index = 0;
    return (
      await client.query(
        sql.replace(/\?/g, () => '$' + ++index),
        args,
      )
    ).rows;
  };
  return {
    pg: true,
    exec: (sql) => client.query(sql),
    prepare: (sql) => ({
      run: (...args) => query(sql, args),
      all: (...args) => query(sql, args),
      get: async (...args) => (await query(sql, args))[0],
    }),
    release: () => client.release(),
  };
}

export async function lockTenant(db, tenant) {
  if (db.pg)
    await db.prepare('SELECT pg_advisory_xact_lock(hashtext(current_schema()::text),hashtext(?))').run(tenant);
}

async function transaction(db, work, write, tenant) {
  try {
    await db.exec(
      db.pg ? (write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY') : 'BEGIN IMMEDIATE',
    );
    // Setup excludes writers in this schema. Ordinary writes serialize only
    // within their farm. PostgreSQL keeps the bigint and two-int keys separate.
    if (db.pg && write) {
      if (tenant) {
        await db.exec('SELECT pg_advisory_xact_lock_shared(hashtextextended(current_schema()::text,72462901))');
        const key = typeof tenant === 'function' ? await tenant(db) : tenant;
        if (key) await lockTenant(db, key);
      } else await db.exec('SELECT pg_advisory_xact_lock(hashtextextended(current_schema()::text,72462901))');
    }
    const result = await work(db);
    await db.exec('COMMIT');
    return result;
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  } finally {
    db.release?.();
  }
}

export async function transact(work, write = true, tenant) {
  if (process.env.DATABASE_URL) return transaction(await postgres(), work, write, tenant);
  // SQLite shares a single connection across asynchronous handlers.
  const next = pending.then(() => transaction(database(), work, write));
  pending = next.catch(() => {});
  return next;
}
