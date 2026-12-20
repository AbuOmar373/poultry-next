import { spawnSync } from 'node:child_process';
import { mkdirSync, chmodSync, existsSync } from 'node:fs';
import path from 'node:path';
import { getDataSource, closeDatabase } from '../lib/database.mjs';

const out = path.resolve(process.env.FARM_BACKUP_DIR || 'backups');
mkdirSync(out, { recursive: true, mode: 0o700 });
const url = process.env.DATABASE_URL;
const file = path.join(
  out,
  'farm-' + new Date().toISOString().replace(/[:.]/g, '-') + (url ? '.dump' : '.sqlite'),
);
process.umask(0o077);
if (url) {
  const macDump = '/Library/PostgreSQL/18/bin/pg_dump';
  const command = process.env.PG_DUMP || (existsSync(macDump) ? macDump : 'pg_dump');
  const { hostname, port, username, password, pathname } = new URL(url);
  const result = spawnSync(command, ['-Fc', '-f', file, '-w'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      PGHOST: hostname,
      PGPORT: port || '5432',
      PGDATABASE: decodeURIComponent(pathname.slice(1)),
      PGUSER: decodeURIComponent(username),
      PGPASSWORD: decodeURIComponent(password),
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('فشل النسخ الاحتياطي');
} else {
  const db = await getDataSource();
  try {
    await db.query('VACUUM INTO ?', [file]);
  } finally {
    await closeDatabase();
  }
}
chmodSync(file, 0o600);
console.log('نسخة احتياطية كاملة: ' + file + '\nتشمل جميع المزارع والحسابات والجلسات. احتفظ بها في مكان آمن.');
