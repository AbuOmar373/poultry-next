// Table names and constraint names here are fixed by the application.
// Every new write has to specify its tenant, including writes for main.
const tenant = 'tenant_id TEXT NOT NULL REFERENCES tenants(id)';
const preference = "preferred_language TEXT CHECK (preferred_language IN ('ar','en','hi'))";
const origin = "origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('source','manual','auto'))";
const keys = {
  users: 'PRIMARY KEY (tenant_id,username)',
  sessions: 'FOREIGN KEY (tenant_id,username) REFERENCES users(tenant_id,username)',
  datasets: 'PRIMARY KEY (tenant_id,mode)',
  masters: 'PRIMARY KEY (tenant_id,mode,kind,code)',
  events: 'UNIQUE (tenant_id,mode,ref)',
  input_texts: 'PRIMARY KEY (tenant_id,mode,language,kind,record_key,field)',
};

function definitions(pg) {
  const identity = pg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  return {
    users: `username TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
      salt TEXT NOT NULL, hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, ${preference}`,
    sessions: 'hash TEXT NOT NULL PRIMARY KEY, username TEXT NOT NULL, expires BIGINT NOT NULL',
    datasets: `mode TEXT NOT NULL, name TEXT NOT NULL, start TEXT NOT NULL,
      closed_through TEXT NOT NULL DEFAULT ''`,
    masters: 'mode TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, payload TEXT NOT NULL',
    events: `seq ${identity}, mode TEXT NOT NULL, ref TEXT NOT NULL, date TEXT NOT NULL,
      type TEXT NOT NULL, payload TEXT NOT NULL, author TEXT NOT NULL, created TEXT NOT NULL,
      voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT NOT NULL DEFAULT ''`,
    audit: `id ${identity}, mode TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT NOT NULL, time TEXT NOT NULL, detail TEXT NOT NULL`,
    // The baseline must first adopt legacy translations. RemoveTrainingData
    // removes the old scope and enforces live/global after that copy.
    input_texts: `mode TEXT NOT NULL, kind TEXT NOT NULL, record_key TEXT NOT NULL, field TEXT NOT NULL,
      language TEXT NOT NULL CHECK (language IN ('ar','en','hi')),
      value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 500), ${origin},
      CHECK ((kind='user' AND mode='global') OR (kind<>'user' AND mode IN ('demo','live'))),
      CHECK ((kind IN ('farm','barn','location','user') AND field='name')
          OR (kind='item' AND field IN ('name','unit'))
          OR (kind='event' AND field IN ('note','party','name','category')))`,
  };
}

const quote = (name) => '"' + name.replaceAll('"', '""') + '"';

async function migratePostgres(db, legacy) {
  // Release the old username-only reference before modifying users_pkey.
  if (legacy.has('sessions')) await db.exec('ALTER TABLE sessions DROP CONSTRAINT sessions_username_fkey');
  for (const [table, columns] of legacy) {
    // A temporary default assigns all existing rows without a separate UPDATE.
    // In-place ALTER preserves serial sequences, identifiers and row contents.
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${tenant} DEFAULT 'main';
      ALTER TABLE ${table} ALTER COLUMN tenant_id DROP DEFAULT`);
    if (table === 'users') await db.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS ' + preference);
    if (table === 'input_texts') await db.exec('ALTER TABLE input_texts ADD COLUMN IF NOT EXISTS ' + origin);
    if (keys[table]) {
      if (table !== 'sessions') {
        const oldKey = table === 'events' ? 'events_mode_ref_key' : table + '_pkey';
        await db.exec(`ALTER TABLE ${table} DROP CONSTRAINT ${oldKey}`);
      }
      await db.exec(`ALTER TABLE ${table} ADD ${keys[table]}`);
    }
    const index = { events: 'event_date', input_texts: 'input_text_source' }[table];
    if (index) await db.exec(`DROP INDEX IF EXISTS ${quote(columns[0].table_schema)}.${index}`);
  }
}

function copySqlite(db, legacy) {
  // Copy all columns from each original table, including explicitly assigned
  // event/audit ids. New optional columns use their defaults.
  for (const [table, columns] of legacy) {
    const fields = columns.map((column) => quote(column.name)).join(',');
    db.exec(`INSERT INTO ${table} (tenant_id,${fields}) SELECT 'main',${fields} FROM old_${table}`);
    if (table === 'events' || table === 'audit') {
      db.exec(`UPDATE sqlite_sequence SET seq=max(seq,coalesce(
        (SELECT seq FROM sqlite_sequence WHERE name='old_${table}'),0)) WHERE name='${table}'`);
    }
  }
  // Drop the old sessions table before its parent, keeping foreign keys on.
  for (const table of [...legacy.keys()].reverse()) db.exec(`DROP TABLE old_${table}`);
}

// Always run inside the store's serialized write transaction. The tenant_id
// column marks an already migrated table. Legacy deployments can have only
// some tables or predate preferred_language and translation origins.
export async function initializeSchema(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS tenants(id TEXT NOT NULL PRIMARY KEY, created TEXT NOT NULL)');

  const tables = definitions(db.pg);
  const pgColumns =
    db.pg &&
    (await db
      .prepare(
        `SELECT table_schema,table_name,column_name AS name
    FROM information_schema.columns WHERE table_schema=current_schema()`,
      )
      .all());
  const legacy = new Map();
  for (const table of Object.keys(tables)) {
    const columns = db.pg
      ? pgColumns.filter((column) => column.table_name === table)
      : await db.prepare(`PRAGMA table_info(${table})`).all();
    if (columns.length && !columns.some((column) => column.name === 'tenant_id')) legacy.set(table, columns);
  }
  // A new service starts with zero tenants. Reserve main only when migrating
  // an existing installation, or when the original setup API is used.
  if (legacy.size)
    await db
      .prepare("INSERT INTO tenants(id,created) VALUES ('main',?) ON CONFLICT(id) DO NOTHING")
      .run(new Date().toISOString());
  if (db.pg) await migratePostgres(db, legacy);
  else {
    // SQLite cannot change primary keys in place. Rename, rebuild and copy
    // under the same transaction so a failed check rolls the whole move back.
    for (const table of legacy.keys()) db.exec(`ALTER TABLE ${table} RENAME TO old_${table}`);
  }
  for (const [table, columns] of Object.entries(tables)) {
    const key = keys[table] ? ', ' + keys[table] : '';
    await db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${tenant}, ${columns}${key})`);
  }
  if (!db.pg) copySqlite(db, legacy);
  await db.exec(`CREATE INDEX IF NOT EXISTS event_date ON events(tenant_id,mode,date,seq);
    CREATE INDEX IF NOT EXISTS audit_tenant_mode ON audit(tenant_id,mode,id);
    CREATE INDEX IF NOT EXISTS sessions_tenant_user ON sessions(tenant_id,username);
    CREATE UNIQUE INDEX IF NOT EXISTS input_text_source
      ON input_texts(tenant_id,mode,kind,record_key,field) WHERE origin='source'`);
  return { legacy: legacy.size > 0 };
}
