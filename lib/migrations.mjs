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
