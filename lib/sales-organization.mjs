import { In } from 'typeorm';
import { fail } from './engine.mjs';

const invalid = () => fail('راجع وسوم الفواتير والمستخدم المكلّف والفواتير المحددة.');
function field(value, limit) {
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value.trim();
}

// Tags and assignment have their own revision. They never change a posted
// ledger entry, or invalidate a draft being edited by another accountant.
export function invoiceOrganizationStore(type,{ masters, events, datasetKey, audit, salesAssignees }) {
  const kind = type === 'purchase' ? 'purchaseOrganization' : 'salesOrganization';
  const draft = type === 'purchase' ? 'purchaseDraft' : 'salesDraft';
  const key = (mode, code) => ({ ...datasetKey(mode), kind, code });
  async function save(mode, body, actor) {
    const { entries, tags, assignee } = body ?? {};
    if (!Array.isArray(entries) || !entries.length || entries.length > 100 ||
        (tags === undefined && assignee === undefined)) invalid();
    const patch = {};
    if (tags !== undefined) patch.tags = field(tags, 160);
    if (assignee !== undefined) {
      patch.assignee = field(assignee, 40);
      if (patch.assignee && !(await salesAssignees()).some(u => u.username === patch.assignee)) invalid();
    }
    const selected = new Map();
    for (const entry of entries) {
      const ref = field(entry?.ref, 80);
      if (!ref || selected.has(ref) || !Number.isSafeInteger(entry.version) || entry.version < 0) invalid();
      selected.set(ref, entry.version);
    }
    const refs = In([...selected.keys()]);
    const invoices = await events.find({
      where: { ...datasetKey(mode), ref: refs, type, voided: 0 }, select: { ref: true },
    });
    const available = new Set(invoices.map(e => e.ref));
    const rows = await masters.find({
      where: { ...datasetKey(mode), code: refs, kind: In([draft, kind]) },
      select: { code: true, kind: true, payload: true },
    });
    const previous = new Map();
    for (const row of rows) {
      if (row.kind === draft) available.add(row.code);
      else previous.set(row.code, JSON.parse(row.payload));
    }
    // Check the entire selection before returning a conflict. A normal return
    // from the request commits the transaction, including any prior writes.
    for (const [ref, version] of selected) {
      if (!available.has(ref)) invalid();
      if ((previous.get(ref)?.version ?? 0) !== version) return null;
    }
    const updates = [];
    for (const ref of selected.keys()) {
      const { id } = await audit(mode, 'master', actor, kind + ' ' + ref + ' · ' + JSON.stringify(patch));
      const record = { ref, tags: '', assignee: '', ...previous.get(ref), ...patch, version: Number(id) };
      updates.push({ ...key(mode, ref), payload: JSON.stringify(record) });
    }
    await masters.upsert(updates, ['tenant_id', 'mode', 'kind', 'code']);
    return { count: updates.length };
  }

  async function move(mode, from, to) {
    if (from === to) return;
    const source = key(mode, from);
    const row = to && await masters.findOneBy(source);
    await masters.delete(source);
    if (row) {
      const record = { ...JSON.parse(row.payload), ref: to };
      await masters.insert({ ...key(mode, to), payload: JSON.stringify(record) });
    }
  }
  return { save, move };
}
