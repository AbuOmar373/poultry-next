import { readFileSync } from 'node:fs';
import { transact } from '../../lib/database.mjs';
import { normalizeEvent } from '../../lib/engine.mjs';

// Only the historical accounting tests use this populated training dataset.
// Fresh tenants contain no purchases, birds, documents or opening balances.
export async function loadReferenceFarm() {
  const data = JSON.parse(readFileSync(new URL('./demo.json', import.meta.url), 'utf8'));
  await transact(async (db) => {
    const now = new Date().toISOString();
    await db
      .prepare("UPDATE datasets SET start=?,name=? WHERE tenant_id='main' AND mode='demo'")
      .run(data.start, data.name);
    // Restore the original legacy payloads even for codes in today's starter catalog.
    const master = db.prepare(`INSERT INTO masters(tenant_id,mode,kind,code,payload)
      VALUES('main','demo',?,?,?) ON CONFLICT(tenant_id,mode,kind,code) DO UPDATE SET payload=excluded.payload`);
    for (const kind of ['barn', 'location', 'item'])
      for (const entry of data[kind + 's']) await master.run(kind, entry.code, JSON.stringify(entry));
    const event = db.prepare(`INSERT INTO events(tenant_id,mode,ref,date,type,payload,author,created)
      VALUES('main','demo',?,?,?,?,'المثال التعليمي',?)`);
    for (const raw of data.events) {
      const e = normalizeEvent(raw);
      await event.run(e.ref, e.date, e.type, JSON.stringify(e), now);
    }
    await db
      .prepare(
        `INSERT INTO audit(tenant_id,mode,action,actor,time,detail)
      VALUES('main','demo','seed','النظام',?,'تم استيراد حركات المثال من ملف الإكسل الأصلي')`,
      )
      .run(now);
  });
}
