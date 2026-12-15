import { transact } from './database.mjs';
import { sourceLanguage, languages } from './translation-rows.mjs';
import { applyTranslations, editableFields } from './input-texts.mjs';
import { hasBuiltInTranslation } from './server-locales.mjs';

const fieldKey = (mode, kind, key, field) => JSON.stringify([mode, kind, key, field]);

// Read only display fields. Do not use the account's current preference to
// guess a language used before per-field language storage was introduced.
async function collect(db, tenant, dryRun) {
  const saved = new Map();
  for (const row of await db.prepare('SELECT * FROM input_texts WHERE tenant_id=?').all(tenant)) {
    const id = fieldKey(row.mode, row.kind, row.record_key, row.field);
    if (!saved.has(id)) saved.set(id, new Map());
    saved.get(id).set(row.language, row);
  }
  const jobs = [];
  const sources = [];
  let fields = 0;
  function visit(mode, kind, key, record, author) {
    for (const field of editableFields(kind, record)) {
      const raw = record[field];
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const rows = saved.get(fieldKey(mode, kind, key, field)) ?? new Map();
      if (rows.size === languages.length) continue;
      const entries = [...rows.values()];
      const source = entries.find((row) => row.origin === 'source');
      if (!source && !rows.has('ar') && hasBuiltInTranslation(mode, kind, key, author, raw)) continue;

      // Old migrations labelled even the original as manual. The matching
      // saved row can be used as a source without reclassifying it.
      const from = sourceLanguage(entries, raw);
      const anchor = rows.get(from);
      if (anchor?.origin === 'auto') continue;
      const text = anchor?.value ?? raw;
      const origin = anchor?.origin ?? 'source';
      const base = { tenant, mode, kind, key, field, from, text, origin };
      if (!anchor) sources.push(base);
      fields++;
      for (const to of languages) {
        if (from !== to && !rows.has(to)) jobs.push({ ...base, to });
      }
    }
  }

  for (const { username, name } of await db
    .prepare('SELECT username,name FROM users WHERE tenant_id=?')
    .all(tenant))
    visit('global', 'user', username, { name });
  for (const { mode, name } of await db.prepare('SELECT mode,name FROM datasets WHERE tenant_id=?').all(tenant))
    visit(mode, 'farm', mode, { name });
  for (const { mode, kind, code, payload } of await db
    .prepare('SELECT mode,kind,code,payload FROM masters WHERE tenant_id=?')
    .all(tenant))
    visit(mode, kind, code, JSON.parse(payload));
  const events = db.prepare(`SELECT e.mode,e.ref,e.payload,e.author FROM events e
    JOIN datasets d ON d.tenant_id=e.tenant_id AND d.mode=e.mode
    WHERE e.tenant_id=? AND e.voided=0 AND e.date>d.closed_through ORDER BY e.seq`);
  for (const { mode, ref, payload, author } of await events.all(tenant))
    visit(mode, 'event', ref, JSON.parse(payload), author);

  // Register the raw originals under the same short write lock as normal
  // edits. Existing source, manual and automatic rows are all insert-protected.
  if (!dryRun && sources.length) {
    const insert = db.prepare(`INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin)
      VALUES (?,?,?,?,?,?,?,'source') ON CONFLICT DO NOTHING`);
    for (const { mode, kind, key, field, from, text } of sources)
      await insert.run(tenant, mode, kind, key, field, from, text);
  }
  return { fields, jobs, sources: sources.length };
}

export async function backfillTranslations({ dryRun = false } = {}) {
  const tenants = await transact((db) => db.prepare('SELECT id FROM tenants ORDER BY id').all(), false);
  const stats = { fields: 0, sources: 0, missing: 0, inserted: 0, failed: 0 };
  // Keep each farm's source map and work queue local to its own pass.
  for (const { id } of tenants) {
    const { fields, jobs, sources } = await transact((db) => collect(db, id, dryRun), !dryRun, id);
    stats.fields += fields;
    stats.sources += sources;
    stats.missing += jobs.length;
    if (dryRun) continue;
    // Model inference runs outside the DB lock. Each batch rechecks its source
    // and the document's open status before writing only still-empty targets.
    for (let i = 0; i < jobs.length; i += 24) {
      const result = await applyTranslations(jobs.slice(i, i + 24));
      stats.inserted += result.inserted;
      stats.failed += result.failed;
    }
  }
  return stats;
}
