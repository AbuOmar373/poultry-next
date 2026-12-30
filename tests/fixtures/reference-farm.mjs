import { readFileSync } from 'node:fs';
import { transact } from '../../lib/database.mjs';
import { normalizeEvent } from '../../lib/engine.mjs';

// Only the historical accounting tests use this reference ledger.
// Fresh tenants contain no purchases, birds, documents or opening balances.
export async function loadReferenceFarm(tenant = 'main') {
  const data = JSON.parse(readFileSync(new URL('./reference-ledger.json', import.meta.url), 'utf8'));
  await transact(async (db) => {
    const now = new Date().toISOString();
    await db
      .prepare("UPDATE datasets SET start=?,name=? WHERE tenant_id=? AND mode='live'")
      .run(data.start, data.name, tenant);
    // Restore the original legacy payloads even for codes in today's starter catalog.
    const master = db.prepare(`INSERT INTO masters(tenant_id,mode,kind,code,payload)
      VALUES(?,'live',?,?,?) ON CONFLICT(tenant_id,mode,kind,code) DO UPDATE SET payload=excluded.payload`);
    for (const kind of ['barn', 'location', 'item'])
      for (const entry of data[kind + 's']) await master.run(tenant, kind, entry.code, JSON.stringify(entry));
    const event = db.prepare(`INSERT INTO events(tenant_id,mode,ref,date,type,payload,author,created)
      VALUES(?,'live',?,?,?,?,'reference',?)`);
    for (const raw of data.events) {
      const e = normalizeEvent(raw);
      await event.run(tenant, e.ref, e.date, e.type, JSON.stringify(e), now);
    }
    await db
      .prepare(
        `INSERT INTO audit(tenant_id,mode,action,actor,time,detail)
      VALUES(?,'live','reference','النظام',?,'مرجع محاسبي')`,
      )
      .run(tenant, now);
  });
}
