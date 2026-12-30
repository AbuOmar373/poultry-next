import 'reflect-metadata';
import { DataSource, MigrationExecutor } from 'typeorm';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { entities } from './entities.mjs';
import { BayyadBaseline1797552000000, FarmUsernameLookup1797724800000, AccountingConnections1798051200000,
  ForeignBankFeeds1798137600000, MonthlyReports1798224000000, CostItems1798329600000,
  FlockSaleItems1798416000000, RemoveTrainingData1798502400000 } from './migrations.mjs';

export const dataDir = () => path.resolve(process.env.FARM_DATA_DIR || 'data');
let source, connecting;
let pending = Promise.resolve();

export function ormOptions() {
  const shared = {
    entities,
    synchronize: false,
    dropSchema: false,
    logging: false,
    migrations: [BayyadBaseline1797552000000, FarmUsernameLookup1797724800000, AccountingConnections1798051200000,
      ForeignBankFeeds1798137600000, MonthlyReports1798224000000, CostItems1798329600000,
      FlockSaleItems1798416000000, RemoveTrainingData1798502400000],
    migrationsTableName: 'bayyad_migrations',
    migrationsRun: false,
    invalidWhereValuesBehavior: { null: 'throw', undefined: 'throw' },
  };
  if (process.env.DATABASE_URL) {
    // Pass pg its original URI (including URL-encoded credentials, database
    // name and any connection options, e.g. an isolated search_path).
    return {
      ...shared,
      type: 'postgres',
      url: process.env.DATABASE_URL,
      extra: { connectionString: process.env.DATABASE_URL, allowExitOnIdle: true },
    };
  }
  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  return {
    ...shared,
    type: 'better-sqlite3',
    database: path.join(dataDir(), 'farm.sqlite'),
    enableWAL: true,
    timeout: 5000,
  };
}

// Nest, command line tools and integration fixtures use the same data source.
export async function getDataSource(options) {
  if (source?.isInitialized) return source;
  connecting ??= new DataSource(options ?? ormOptions())
    .initialize()
    .then((db) => (source = db))
    .finally(() => {
      connecting = undefined;
    });
  return connecting;
}
export async function closeDatabase() {
  if (source?.isInitialized) await source.destroy();
}

// Some statements (advisory locks, partial-index upserts and migration DDL)
// need dialect-specific SQL. Bind them to the same QueryRunner as repositories.
export function unitOfWork(runner) {
  const pg = runner.connection.options.type === 'postgres';
  return {
    pg,
    runner,
    manager: runner.manager,
    exec(sql) {
      // SQLite's prepared statements only accept one command. exec() runs
      // complete, trusted migration scripts on the runner's own connection.
      return pg ? runner.query(sql) : runner.connection.driver.databaseConnection.exec(sql);
    },
    prepare(statement) {
      let i = 0;
      const sql = pg ? statement.replace(/\?/g, () => '$' + ++i) : statement;
      const query = async (...args) => (await runner.query(sql, args, true)).records;
      return { all: query, get: async (...args) => (await query(...args))[0], run: query };
    },
  };
}

export async function lockTenant(db, tenant) {
  if (db.pg)
    await db.manager.query('SELECT pg_advisory_xact_lock(hashtext(current_schema()::text),hashtext($1))', [
      tenant,
    ]);
}

async function transaction(source, work, write, tenant) {
  const runner = source.createQueryRunner();
  const db = unitOfWork(runner);
  await runner.connect();
  try {
    await runner.startTransaction(db.pg && !write ? 'REPEATABLE READ' : undefined);
    if (db.pg && !write) await runner.query('SET TRANSACTION READ ONLY');
    if (db.pg && write) {
      // Migration excludes all writers. Other writes lock just one farm.
      if (tenant) {
        await runner.query(
          'SELECT pg_advisory_xact_lock_shared(hashtextextended(current_schema()::text,72462901))',
        );
        const key = typeof tenant === 'function' ? await tenant(db) : tenant;
        if (key) await lockTenant(db, key);
      } else await runner.query('SELECT pg_advisory_xact_lock(hashtextextended(current_schema()::text,72462901))');
    }
    const result = await work(db);
    await runner.commitTransaction();
    return result;
  } catch (error) {
    if (runner.isTransactionActive) await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
  }
}

export async function transact(work, write = true, tenant, connection) {
  const ds = connection ?? (await getDataSource());
  const run = () => transaction(ds, work, write, tenant);
  if (ds.options.type === 'postgres') return run();
  // A single SQLite connection cannot service overlapping transactions.
  const next = pending.then(run);
  pending = next.catch(() => {});
  return next;
}

export async function runMigrations(connection) {
  // Lock before reading the migration ledger so multiple app replicas cannot
  // both decide to perform the same upgrade.
  return transact(
    ({ runner }) => new MigrationExecutor(runner.connection, runner).executePendingMigrations(),
    true,
    undefined,
    connection,
  );
}
