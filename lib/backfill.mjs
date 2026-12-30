import { transact } from './database.mjs';
import { sourceLanguage, languages } from './translation-rows.mjs';
import { applyTranslations, editableFields } from './input-texts.mjs';
import { hasBuiltInTranslation } from './server-locales.mjs';

const fieldKey = (mode, kind, key, field) => JSON.stringify([mode, kind, key, field]);

// Read only display fields. Do not use the account's current preference to
// guess a language used before per-field language storage was introduced.
async function collect(db, tenant, dryRun) {
  const where = { tenant_id: tenant };
  const texts = db.manager.getRepository('input_texts');
  const saved = new Map();
  for (const row of await texts.findBy([{ ...where, mode: 'live' }, { ...where, mode: 'global' }])) {
    const id = fieldKey(row.mode, row.kind, row.record_key, row.field);
    if (!saved.has(id)) saved.set(id, new Map());
    saved.get(id).set(row.language, row);
  }
  const jobs = [];
  const sources = [];
  let fields = 0;
  function visit(mode, kind, key, record) {
    for (const field of editableFields(kind, record)) {
      const raw = record[field];
      if (typeof raw !== 'string' || !raw.trim()) continue;
      const rows = saved.get(fieldKey(mode, kind, key, field)) ?? new Map();
      if (rows.size === languages.length) continue;
      const entries = [...rows.values()];
      const source = entries.find((row) => row.origin === 'source');
      if (!source && !rows.has('ar') && hasBuiltInTranslation(kind, key, raw)) continue;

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

  const users = await db.manager.getRepository('users').find({ where, select: { username: true, name: true } });
  for (const { username, name } of users) visit('global', 'user', username, { name });
  const datasets = await db.manager.getRepository('datasets').find({ where: { ...where, mode: 'live' }, select: { mode: true, name: true } });
  for (const { mode, name } of datasets) visit(mode, 'farm', mode, { name });
  const masters = await db.manager.getRepository('masters').findBy({ ...where, mode: 'live' });
  for (const { mode, kind, code, payload } of masters) visit(mode, kind, code, JSON.parse(payload));
  const events = await db.manager
    .getRepository('events')
    .createQueryBuilder('e')
    .select(['e.mode', 'e.ref', 'e.payload'])
    .innerJoin('datasets', 'd', 'd.tenant_id = e.tenant_id AND d.mode = e.mode')
    .where('e.tenant_id = :tenant AND e.voided = 0 AND e.date > d.closed_through', { tenant })
    .andWhere('e.mode = :mode', { mode: 'live' })
    .orderBy('e.seq', 'ASC')
    .getMany();
  for (const { mode, ref, payload } of events) visit(mode, 'event', ref, JSON.parse(payload));

  // Register the raw originals under the same short write lock as normal
  // edits. Existing source, manual and automatic rows are all insert-protected.
  if (!dryRun) {
    // Eight bound values per original, with batches below SQLite's parameter limit.
    for (let i = 0; i < sources.length; i += 100) {
      const rows = sources.slice(i, i + 100).map(({ mode, kind, key, field, from, text }) => ({
        tenant_id: tenant,
        mode,
        kind,
        record_key: key,
        field,
        language: from,
        value: text,
        origin: 'source',
      }));
      await texts.createQueryBuilder().insert().values(rows).orIgnore().execute();
    }
  }
  return { fields, jobs, sources: sources.length };
}

export async function backfillTranslations({ dryRun = false } = {}) {
  const tenants = await transact(
    (db) => db.manager.getRepository('tenants').find({ select: { id: true }, order: { id: 'ASC' } }),
    false,
  );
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
