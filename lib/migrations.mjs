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
