import { createHash } from 'node:crypto';
import { inputLanguage } from './auto-translate.mjs';
import { hasBuiltInTranslation, translator } from './server-locales.mjs';

export const languages = ['ar', 'en', 'hi'];

// Old installations can have a manual original without a source marker.
// Use the same inference as the backfill, without rewriting its origin.
export function sourceLanguage(rows, raw) {
  return (
    rows.find((row) => row.origin === 'source')?.language ??
    rows.find((row) => row.origin === 'manual' && row.value === raw)?.language ??
    inputLanguage(raw)
  );
}

export function translationRow(tenant, mode, kind, key, field, record, rows, locked = false) {
  const raw = record[field];
  const from = sourceLanguage(rows, raw);
  const builtin =
    !rows.some((row) => row.origin === 'source' || row.language === 'ar') &&
    hasBuiltInTranslation(mode, kind, key, record.author, raw);
  const translations = {};
  for (const language of languages) {
    const saved = rows.find((row) => row.language === language);
    if (saved) translations[language] = { value: saved.value, origin: saved.origin };
    else if (language === from) translations[language] = { value: raw, origin: 'source' };
    else if (builtin) translations[language] = { value: translator(language)(raw), origin: 'builtin' };
    // Unlike a report, the editor must distinguish a missing translation
    // from the original text normally displayed in its place.
    else translations[language] = { value: '', origin: 'missing' };
  }
  const version = createHash('sha256')
    .update(JSON.stringify([tenant, mode, kind, key, field, translations]))
    .digest('base64url');
  const row = { kind, key, field, translations, locked, version };
  if (kind === 'event') Object.assign(row, { type: record.type, date: record.date });
  return row;
}
