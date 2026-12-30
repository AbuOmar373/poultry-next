// Adopt both existing deployments and empty installations. Never infer
// destructive schema changes from TypeORM metadata at application startup.
export class BayyadBaseline1797552000000 {
  async up(runner) {
    const { unitOfWork } = await import('./database.mjs');
    const { initializeSchema } = await import('./tenant-schema.mjs');
    const { initializeAdmins } = await import('./admin-auth.mjs');
    const { initializeSubscriptions } = await import('./subscriptions.mjs');
    const { initializeEmail } = await import('./account-email.mjs');
    const { initializeSmtp } = await import('./smtp-settings.mjs');
    const { initializeEmailLog } = await import('./email-log.mjs');
    const db = unitOfWork(runner);
    const { legacy } = await initializeSchema(db);
    if (legacy) {
      const { initializeLegacyFarm } = await import('./store.mjs');
      await initializeLegacyFarm(db);
    }
    await initializeAdmins(db);
    await initializeSubscriptions(db);
    await initializeEmail(db);
    await initializeSmtp(db);
    await initializeEmailLog(db);
  }
  async down() {
    throw new Error('Restore the pre-migration backup to roll back the baseline without deleting farm data.');
  }
}

// The existing primary key starts with tenant_id. Sign-in by username needs
// a separate, non-unique index that can be used before the tenant is known.
export class FarmUsernameLookup1797724800000 {
  async up(runner) {
    await runner.query('CREATE INDEX IF NOT EXISTS users_login_username ON users (username, active)');
  }

  async down(runner) {
    await runner.query('DROP INDEX IF EXISTS users_login_username');
  }
}

// Both tables contain business records only. Access tokens and SDK credentials
// never enter a farm's data, exported archive or audit log.
export class AccountingConnections1798051200000 {
  async up(runner) {
    await runner.query(`CREATE TABLE bank_feed (
      tenant_id TEXT NOT NULL, mode TEXT NOT NULL, connection_id TEXT NOT NULL, row_id TEXT NOT NULL,
      cash_account TEXT NOT NULL, date TEXT NOT NULL, amount TEXT NOT NULL, description TEXT NOT NULL,
      clearance_ref TEXT, PRIMARY KEY (tenant_id,mode,connection_id,row_id),
      FOREIGN KEY (tenant_id,mode) REFERENCES datasets(tenant_id,mode)
    )`);
    await runner.query('CREATE INDEX feed_by_month ON bank_feed(tenant_id,mode,date)');
    await runner.query(`CREATE TABLE tax_documents (
      tenant_id TEXT NOT NULL, mode TEXT NOT NULL, uuid TEXT NOT NULL, ref TEXT NOT NULL,
      date TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, icv INTEGER NOT NULL,
      unit_id TEXT NOT NULL, invoice_hash TEXT NOT NULL, payload TEXT NOT NULL, xml TEXT NOT NULL,
      cleared_xml TEXT, response TEXT NOT NULL, updated TEXT NOT NULL, attempt TEXT,
      PRIMARY KEY (tenant_id,mode,uuid),
      FOREIGN KEY (tenant_id,mode,ref) REFERENCES events(tenant_id,mode,ref)
    )`);
    await runner.query('CREATE UNIQUE INDEX tax_sequence ON tax_documents(tenant_id,mode,icv) WHERE icv > 0');
    await runner.query("CREATE UNIQUE INDEX tax_source ON tax_documents(tenant_id,mode,ref) WHERE status <> 'rejected'");
  }
  async down() {
    throw new Error('Keep archived tax documents and bank transactions. Restore a verified backup before rollback.');
  }
}

// Additive only. Existing account codes remain SAR and retain their
// connection and clearance references. Old readers ignore the empty cash
// code on rows belonging to the separate foreign currency subledger.
export class ForeignBankFeeds1798137600000 {
  async up(runner) {
    await runner.query('ALTER TABLE bank_feed ADD COLUMN fx_account TEXT');
    await runner.query("ALTER TABLE bank_feed ADD COLUMN currency TEXT NOT NULL DEFAULT 'SAR'");
    await runner.query('ALTER TABLE bank_feed ADD COLUMN currency_precision INTEGER NOT NULL DEFAULT 2');
    await runner.query('CREATE INDEX feed_by_wallet ON bank_feed(tenant_id,mode,fx_account,date)');
  }
  async down() {
    throw new Error('Restore the verified pre-migration backup to preserve foreign bank transactions.');
  }
}

// Additive for both databases. A close and its immutable financial payload
// commit together. Rendering and subsequent lifecycle changes touch only
// the PDF and archive columns, never the saved snapshot.
export class MonthlyReports1798224000000 {
  async up(runner) {
    await runner.query(`CREATE TABLE monthly_reports (
      tenant_id TEXT NOT NULL, mode TEXT NOT NULL, month TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version > 0), farm TEXT NOT NULL,
      created_at TEXT NOT NULL, closed_at TEXT, closed_by TEXT,
      reconstructed INTEGER NOT NULL CHECK (reconstructed IN (0,1)),
      snapshot TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('current','reopened','superseded')),
      reopened_at TEXT, reopened_by TEXT, reopen_reason TEXT,
      pdf_status TEXT NOT NULL CHECK (pdf_status IN ('pending','ready','failed')), pdf_base64 TEXT,
      CHECK ((pdf_status = 'ready') = (pdf_base64 IS NOT NULL)),
      PRIMARY KEY (tenant_id,mode,month,version),
      FOREIGN KEY (tenant_id,mode) REFERENCES datasets(tenant_id,mode)
    )`);
    await runner.query(`CREATE UNIQUE INDEX current_monthly_report
      ON monthly_reports (tenant_id,mode,month) WHERE status='current'`);
  }
  async down() {
    throw new Error('Retain the monthly archive. Restore a verified backup before removing reports.');
  }
}

// Seed both modes without replaying any transactions or touching archived
// reports. A retry must preserve renamed and disabled entries.
export class CostItems1798329600000 {
  async up(runner) {
    const { defaultCostItems } = await import('./cost-items.mjs');
    for (const item of defaultCostItems()) {
      await runner.manager.sql`
        INSERT INTO masters (tenant_id, mode, kind, code, payload)
        SELECT tenant_id, mode, 'costItem', ${item.code}, ${JSON.stringify(item)}
        FROM datasets WHERE 1=1
        ON CONFLICT (tenant_id, mode, kind, code) DO NOTHING`;
    }
  }
  async down() {
    throw new Error('Retain cost items referenced by farm documents. Older releases ignore this master kind.');
  }
}

// Replace the two former hard-coded sale choices with editable catalog
// entries. Do not alter existing items, historical sales or flock balances.
export class FlockSaleItems1798416000000 {
  async up(runner) {
    const { flockSaleItems } = await import('./starter-items.mjs');
    const { normalizeItem } = await import('./items.mjs');
    const { itemGroups } = await import('./item-groups.mjs');
    const { unitCatalog } = await import('./units.mjs');
    const defaults = { items: [], itemGroups: itemGroups([]), units: unitCatalog([], []) };
    for (const fields of flockSaleItems) {
      const item = normalizeItem(fields, defaults, true);
      item.created = item.modified;
      await runner.manager.sql`
        INSERT INTO masters (tenant_id, mode, kind, code, payload)
        SELECT tenant_id, mode, 'item', ${item.code}, ${JSON.stringify(item)}
        FROM datasets WHERE 1=1
        ON CONFLICT (tenant_id, mode, kind, code) DO NOTHING`;
    }
  }
  async down() {
    throw new Error('Retain flock sale items and any links to posted sales.');
  }
}

// Keep the live scope in composite keys, foreign keys and encrypted payload
// identities. Only user translations belong to the separate global scope.
export class RemoveTrainingData1798502400000 {
  async up(runner) {
    const pg = runner.connection.options.type === 'postgres';
    // Children must be removed before events and datasets. Some older tables
    // have no dataset FK, so remove their training rows independently too.
    const tables = ['tax_documents', 'bank_feed', 'monthly_reports', 'input_texts', 'audit', 'masters', 'events', 'datasets'];
    for (const table of tables) {
      const row = pg ? '' : 'NEW.';
      const allowed = table === 'input_texts'
        ? `CASE WHEN ${row}kind = 'user' THEN 'global' ELSE 'live' END`
        : "'live'";
      if (pg) {
        // Lock out new writes before deletion, preserving historical audit
        // scopes without scanning every table a second time.
        await runner.query(`ALTER TABLE ${table} ADD CONSTRAINT ${table}_live_only CHECK (mode = ${allowed}) NOT VALID`);
      } else {
        // SQLite cannot add a CHECK in place. Guard both write paths without
        // rebuilding the archive or renumbering the audit and event streams.
        for (const action of ['INSERT', 'UPDATE']) {
          await runner.query(`CREATE TRIGGER ${table}_live_only_${action}
            BEFORE ${action} ON ${table} WHEN NEW.mode <> ${allowed}
            BEGIN SELECT RAISE(ABORT, 'live_only'); END`);
        }
      }
      await runner.query(`DELETE FROM ${table} WHERE mode = 'demo'`);
      const remaining = await runner.query(`SELECT 1 FROM ${table} WHERE mode = 'demo' LIMIT 1`);
      if (remaining.length) throw new Error(`Incomplete removal in ${table}`);
    }
  }

  async down() {
    throw new Error('Removing training data is irreversible. Restore a verified pre-migration backup for rollback.');
  }
}
