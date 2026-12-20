import { closeDatabase, runMigrations } from '../lib/database.mjs';

try {
  const applied = await runMigrations();
  console.log(applied.length ? applied.map((step) => step.name).join('\n') : 'قاعدة البيانات محدّثة.');
} catch (error) {
  console.error('تعذر تطبيق ترحيلات TypeORM', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
