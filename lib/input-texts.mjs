import { code, fail, txt } from './engine.mjs';
import { displayDataset, translator, textLabels } from './server-locales.mjs';
import { translateFields } from './auto-translate.mjs';
import { transact } from './database.mjs';
import { languages, sourceLanguage, translationRow } from './translation-rows.mjs';

function requireTenant(tenant) {
  if (typeof tenant !== 'string' || !tenant) throw new Error('Missing tenant for input translations');
}

export function validateLanguage(language) {
  if (!languages.includes(language)) fail('اللغة غير مدعومة');
  return language;
}

export const isKilogram = (unit) => /^(?:كجم|kg|किग्रा|कि\.?ग्रा\.?|किलोग्राम)$/i.test(unit);

function invalid() {
  fail('حقول الترجمة غير صالحة');
}

function checkKey(key) {
  if (
    typeof key !== 'string' ||
    key !== key.trim() ||
    key.includes('\0') ||
    ['__proto__', 'constructor', 'prototype'].includes(key)
  )
    invalid();
}

export function editableFields(kind, record) {
  if (kind === 'event') {
    const fields = ['note', 'party', 'name'];
    if (record.type === 'expense') fields.push('category');
    return fields.filter((field) => record[field]);
  }
  if (kind === 'item' && !isKilogram(record.unit)) return ['name', 'unit'];
  return ['name'];
}

const fieldLimit = (kind, field) => (kind === 'user' ? 80 : field === 'note' ? 500 : field === 'unit' ? 30 : 160);

function fieldValue(kind, field, value) {
  const text = txt(value, textLabels[field], fieldLimit(kind, field));
  if (text.includes('\0') || (field === 'unit' && isKilogram(text))) invalid();
  return text;
}

// Never hold the accounting write lock during inference. The originating
// transaction has already committed, so a failed translation cannot undo a sale.
export async function completeTranslations(jobs) {
  try {
    const { failed } = await applyTranslations(jobs);
    return failed === 0;
  } catch {
    return false;
  }
}

export async function applyTranslations(jobs) {
  // Inference runs after the request transaction. Carry the original tenant
  // through the queue, even when different farms use identical record keys.
  for (const job of jobs) requireTenant(job.tenant);
  await translateFields(jobs);
  const valid = jobs.filter(
    ({ result, kind, field }) =>
      typeof result === 'string' &&
      result.trim() &&
      !result.includes('\0') &&
      result.length <= fieldLimit(kind, field) &&
      !(field === 'unit' && isKilogram(result)),
  );
  const failed = jobs.length - valid.length;
  if (!valid.length) return { inserted: 0, failed };
  const scope = valid.every((job) => job.tenant === valid[0].tenant) ? valid[0].tenant : undefined;
  return transact(
    async (db) => {
      // Only insert for the same source text. A concurrent manual correction,
      // a newer source edit or closure of the period takes precedence.
      const insert =
        db.prepare(`INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin)
        SELECT tenant_id,mode,kind,record_key,field,?,?,'auto' FROM input_texts AS src
        WHERE tenant_id=? AND mode=? AND kind=? AND record_key=? AND field=? AND language=? AND value=? AND origin=?
          AND (src.origin='source' OR NOT EXISTS (
            SELECT 1 FROM input_texts newer WHERE newer.tenant_id=src.tenant_id AND newer.mode=src.mode AND newer.kind=src.kind
              AND newer.record_key=src.record_key AND newer.field=src.field AND newer.origin='source'))
          AND (kind<>'event' OR EXISTS (
            SELECT 1 FROM events e JOIN datasets d ON d.tenant_id=e.tenant_id AND d.mode=e.mode
            WHERE e.tenant_id=src.tenant_id AND e.mode=src.mode AND e.ref=src.record_key
              AND e.voided=0 AND e.date>d.closed_through))
        ON CONFLICT (tenant_id,mode,language,kind,record_key,field) DO NOTHING RETURNING language`);
      let inserted = 0;
      for (const { tenant, mode, kind, key, field, from, to, text, result, origin = 'source' } of valid) {
        if (await insert.get(to, result.trim(), tenant, mode, kind, key, field, from, text, origin)) inserted++;
      }
      return { inserted, failed };
    },
    true,
    scope,
  );
}

export function createInputTexts(db, audit, jobs, editedScopes, tenant) {
  requireTenant(tenant);
  async function savedTexts(mode, kind, key) {
    return db
      .prepare(
        `SELECT language,field,origin,value FROM input_texts
      WHERE tenant_id=? AND mode=? AND kind=? AND record_key=?`,
      )
      .all(tenant, mode, kind, key);
  }

  async function writeField(mode, kind, key, field, values, rows, from) {
    const statement =
      db.prepare(`INSERT INTO input_texts(tenant_id,mode,kind,record_key,field,language,value,origin)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,mode,language,kind,record_key,field)
      DO UPDATE SET value=excluded.value,origin=excluded.origin`);
    // Write explicit corrections first. When the original also changes, only
    // untouched auto rows are invalidated and eligible for regeneration.
    for (const [language, value] of Object.entries(values)) {
      if (value.includes('\0')) invalid();
      await statement.run(
        tenant,
        mode,
        kind,
        key,
        field,
        language,
        value,
        language === from ? 'source' : 'manual',
      );
    }
    if (!Object.hasOwn(values, from)) return;
    const text = values[from];
    const changed = rows.find((row) => row.language === from)?.value !== text;
    if (changed && rows.some((row) => row.origin === 'auto'))
      await db
        .prepare(
          `DELETE FROM input_texts WHERE tenant_id=? AND mode=? AND kind=? AND record_key=? AND field=? AND origin='auto'`,
        )
        .run(tenant, mode, kind, key, field);
    for (const to of languages) {
      if (Object.hasOwn(values, to)) continue;
      const target = rows.find((row) => row.language === to);
      if (target && (target.origin !== 'auto' || !changed)) continue;
      jobs.push({ tenant, mode, kind, key, field, from, to, text });
    }
  }

  async function write(mode, kind, key, fields, language, original) {
    validateLanguage(language);
    if (!Object.keys(fields).length) return;
    const existing = await savedTexts(mode, kind, key);
    for (const [field, value] of Object.entries(fields)) {
      const rows = existing.filter((row) => row.field === field);
      // The first custom farm name entered in settings establishes its
      // language. Existing corrections retain their original language.
      const from = original && (kind !== 'farm' || rows.length) ? sourceLanguage(rows, original[field]) : language;
      await writeField(mode, kind, key, field, { [language]: value }, rows, from);
    }
  }

  async function saveOriginal(mode, kind, key, record, language = 'ar', original) {
    checkKey(key);
    const fields = Object.fromEntries(editableFields(kind, record).map((field) => [field, record[field]]));
    await write(mode, kind, key, fields, language, original);
  }

  async function inputTexts(mode) {
    return db
      .prepare(
        `SELECT kind,record_key,field,language,value,origin FROM input_texts
      WHERE tenant_id=? AND mode=? ORDER BY kind,record_key,field,language`,
      )
      .all(tenant, mode);
  }

  async function listTranslations(data, owner) {
    const { mode } = data;
    const byField = new Map();
    const fieldId = (kind, key, field) => JSON.stringify([kind, key, field]);
    // Fetch saved values in bulk. The raw records determine which fields
    // exist and are allowed, so orphaned and voided entries stay hidden.
    for (const scope of owner ? [mode, 'global'] : [mode]) {
      for (const row of await inputTexts(scope)) {
        const id = fieldId(row.kind, row.record_key, row.field);
        if (!byField.has(id)) byField.set(id, []);
        byField.get(id).push(row);
      }
    }
    const rows = [];
    function add(kind, key, record, locked = false) {
      for (const field of editableFields(kind, record)) {
        const saved = byField.get(fieldId(kind, key, field)) ?? [];
        rows.push(
          translationRow(tenant, kind === 'user' ? 'global' : mode, kind, key, field, record, saved, locked),
        );
      }
    }
    if (owner) {
      add('farm', mode, data);
      for (const user of await db
        .prepare('SELECT username,name FROM users WHERE tenant_id=? ORDER BY username')
        .all(tenant))
        add('user', user.username, user);
    }
    for (const barn of data.barns) add('barn', barn.code, barn);
    for (const item of data.items) add('item', item.code, item);
    for (const location of data.locations) add('location', location.code, location);
    for (const event of data.events) add('event', event.ref, event, event.date <= data.closedThrough);
    return rows;
  }

  async function localize(raw, language, t = translator(language)) {
    const data = displayDataset(raw, t);
    const rows = await db
      .prepare(
        `SELECT kind,record_key,field,value,language,origin FROM input_texts
      WHERE tenant_id=? AND mode=? AND (language=? OR origin='source')
      ORDER BY CASE WHEN language=? THEN 1 ELSE 0 END`,
      )
      .all(tenant, data.mode, validateLanguage(language), language);
    if (!rows.length) return data;
    const byCode = (records) => new Map(records.map((record) => [record.code, record]));
    const targets = {
      farm: new Map([[data.mode, data]]),
      barn: byCode(data.barns),
      location: byCode(data.locations),
      item: byCode(data.items),
      event: new Map(data.events.map((record) => [record.ref, record])),
    };
    for (const row of rows) {
      const record = targets[row.kind].get(row.record_key);
      if (!record) continue;
      record[row.field] = row.value;
      if (row.language === language) (record.textOrigins ??= {})[row.field] = row.origin;
    }
    return data;
  }

  async function translatedName(mode, kind, key, language) {
    const translation = await db
      .prepare(
        `SELECT value FROM input_texts
      WHERE tenant_id=? AND mode=? AND kind=? AND record_key=? AND field='name' AND (language=? OR origin='source')
      ORDER BY CASE WHEN language=? THEN 0 ELSE 1 END LIMIT 1`,
      )
      .get(tenant, mode, kind, key, validateLanguage(language), language);
    return translation?.value;
  }

  async function displayUser(user, language) {
    if (!user) return null;
    const name = await translatedName('global', 'user', user.username, language);
    return name ? { ...user, name } : user;
  }

  async function target(mode, kind, key) {
    if (kind === 'farm') {
      if (key !== mode) invalid();
      return db.prepare('SELECT name FROM datasets WHERE tenant_id=? AND mode=?').get(tenant, mode);
    }
    if (kind === 'user') {
      const user = await db
        .prepare('SELECT name FROM users WHERE tenant_id=? AND username=?')
        .get(tenant, txt(key, 'اسم المستخدم', 40));
      if (!user) fail('الحساب غير موجود');
      return user;
    }
    if (kind === 'event') {
      const event = await db
        .prepare(
          `SELECT e.payload,e.date,e.author,d.closed_through FROM events e
        JOIN datasets d ON d.tenant_id=e.tenant_id AND d.mode=e.mode
        WHERE e.tenant_id=? AND e.mode=? AND e.ref=? AND e.voided=0`,
        )
        .get(tenant, mode, txt(key, 'رقم المستند', 80));
      if (!event) fail('المستند غير موجود أو ملغى');
      if (event.date <= event.closed_through) fail('الفترة مقفلة؛ لا يمكن التعديل');
      return { ...JSON.parse(event.payload), author: event.author };
    }
    if (!['barn', 'item', 'location'].includes(kind)) invalid();
    const master = await db
      .prepare('SELECT payload FROM masters WHERE tenant_id=? AND mode=? AND kind=? AND code=?')
      .get(tenant, mode, kind, code(key));
    if (!master) fail('تعريف غير صالح');
    return JSON.parse(master.payload);
  }

  async function editText(mode, kind, key, fields, language, actor) {
    checkKey(key);
    if (kind === 'farm') invalid();
    if (!fields || typeof fields !== 'object' || Array.isArray(fields) || !Object.keys(fields).length) invalid();
    const record = await target(mode, kind, key);
    const allowed = editableFields(kind, record);
    const values = {};
    for (const [field, value] of Object.entries(fields)) {
      if (!allowed.includes(field)) invalid();
      values[field] = fieldValue(kind, field, value);
    }
    const scope = kind === 'user' ? 'global' : mode;
    await write(scope, kind, key, values, language, record);
    await audit(kind === 'user' ? 'live' : mode, 'translation', actor, kind + ' ' + key + ' · ' + language);
    editedScopes.add(scope);
    return { kind, key, language, fields: values };
  }

  async function editTranslations(mode, { kind, key, field, values, version }, actor) {
    checkKey(key);
    if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length) invalid();
    if (typeof version !== 'string' || !version.trim()) invalid();
    const record = await target(mode, kind, key);
    if (!editableFields(kind, record).includes(field)) invalid();
    const scope = kind === 'user' ? 'global' : mode;
    const rows = (await savedTexts(scope, kind, key)).filter((row) => row.field === field);
    const current = translationRow(tenant, scope, kind, key, field, record, rows);
    const changes = {};
    for (const [language, value] of Object.entries(values)) {
      validateLanguage(language);
      const normalized = fieldValue(kind, field, value);
      if (normalized !== current.translations[language].value) changes[language] = normalized;
    }
    // Version check and write run in the same serialized transaction.
    if (current.version !== version) return false;
    if (!Object.keys(changes).length) return true;
    await writeField(scope, kind, key, field, changes, rows, sourceLanguage(rows, record[field]));
    await audit(
      kind === 'user' ? 'live' : mode,
      'translation',
      actor,
      `${kind} ${key} · ${field} · ${Object.keys(changes).join(', ')}`,
    );
    editedScopes.add(scope);
    return true;
  }

  return {
    saveOriginal,
    inputTexts,
    localize,
    translatedName,
    displayUser,
    editText,
    listTranslations,
    editTranslations,
  };
}
