import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { chequeLayout } from '../public/cheque-layout.js';
import { fail, txt } from './engine.mjs';

const invalid = () => fail('طلب غير صالح');
const nameKey = name => name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();

// A layout is the entire print program. Never persist preview images, bank
// numbers, HTML or ownership metadata supplied by a browser.
function snapshot({ ref, date }, raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      (raw.ref !== undefined && raw.ref !== ref) || (raw.date !== undefined && raw.date !== date)) invalid();
  const layout = chequeLayout(raw);
  if (!layout) fail('راجع مواضع الحقول. يجب أن تتسع لها الورقة دون تداخل.');
  return { ref, date, name: txt(raw.name, 'اسم القالب'), note: txt(raw.note, 'الملاحظة', 500, true), ...layout };
}

function project(source, saved) {
  const { ref } = source;
  if (saved && (saved.ref !== ref || saved.template?.ref !== ref || saved.template.date !== source.date ||
      !Number.isSafeInteger(saved.version) || saved.version < 1)) invalid();
  const template = snapshot(source, saved?.template ?? source);
  const row = { ref, version: saved?.version ?? 0, template, dirty: true };
  if (saved?.format) {
    const { id, creation, modified, template: printed } = saved.format;
    if (!id || !creation || !modified || printed?.ref !== ref || printed.date !== source.date) invalid();
    row.format = { id, creation, modified, template: snapshot(source, printed) };
    row.dirty = !isDeepStrictEqual(template, row.format.template);
  }
  return row;
}

export function chequeTemplateStore({ masters, events, datasetKey, audit }) {
  const scope = mode => ({ ...datasetKey(mode), kind: 'chequeTemplate' });

  // Only active ledger events can expose a format. Voiding a template hides
  // its overlay, while the original data remains available in the backup.
  async function list(mode, sources) {
    if (!sources.length) return [];
    const records = await masters.find({ where: scope(mode), select: { code: true, payload: true } });
    const byRef = new Map(records.map(row => [row.code, JSON.parse(row.payload)]));
    return sources.map(source => project(source, byRef.get(source.ref)));
  }

  async function forIssue(mode, source) {
    if (!source) return;
    const saved = await masters.findOneBy({ ...scope(mode), code: source.ref });
    // With no overlay the original immutable event is already the snapshot.
    if (!saved) return;
    const row = project(source, JSON.parse(saved.payload));
    return row.format?.template ?? row.template;
  }

  // The same tenant write transaction serializes version checks, duplicate
  // name checks and issuance. The format is owned by its source, never by name.
  async function change(mode, body, actor) {
    const { action, version } = body;
    const ref = txt(body.ref, 'مرجع القالب', 80);
    if (!['save', 'publish'].includes(action) || !Number.isSafeInteger(version) || version < 0 ||
        (action === 'publish' && body.template !== undefined) ||
        Object.keys(body).some(key => !['action', 'ref', 'version', 'template', 'tenant', 'tenant_id', 'tenantId'].includes(key)))
      invalid();
    const entries = await events.find({
      where: { ...datasetKey(mode), type: 'cheque_template', voided: 0 }, select: { payload: true },
    });
    const active = await list(mode, entries.map(row => JSON.parse(row.payload)));
    const current = active.find(row => row.ref === ref);
    if (!current) fail('المستند غير موجود أو ملغى');
    if (current.version !== version) return null;
    const template = action === 'save' ? snapshot(current.template, body.template) : current.template;
    const saved = { ref, version: version + 1, template, format: current.format };
    if (action === 'publish') {
      const key = nameKey(template.name);
      if (active.some(row => row.ref !== ref && row.format && nameKey(row.format.template.name) === key))
        fail('اسم تنسيق طباعة الشيك مستخدم لقالب آخر.');
      const modified = new Date().toISOString();
      saved.format = {
        id: current.format?.id ?? randomUUID(), creation: current.format?.creation ?? modified, modified, template,
      };
    }
    await masters.upsert({ ...scope(mode), code: ref, payload: JSON.stringify(saved) },
      ['tenant_id', 'mode', 'kind', 'code']);
    await audit(mode, 'master', actor, ['chequeTemplate', action, ref, saved.version, saved.format?.id].filter(Boolean).join(' · '));
    return project(template, saved);
  }

  return { list, change, forIssue };
}
