import { backfillTranslations } from '../lib/backfill.mjs';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--dry-run')) {
  console.error('pnpm translation:backfill [--dry-run]');
  process.exitCode = 1;
} else {
  const dryRun = args.includes('--dry-run');
  const stats = await backfillTranslations({ dryRun });
  console.log(dryRun ? 'معاينة دون حفظ' : 'استكمال الترجمات');
  console.log(
    `الحقول المطلوب استكمالها ${stats.fields}، النصوص الأصلية غير المسجلة ${stats.sources}، الترجمات الناقصة ${stats.missing}`,
  );
  if (!dryRun) {
    console.log(`أُضيفت ${stats.inserted} ترجمة، تعذرت ترجمة ${stats.failed}`);
    if (stats.failed) process.exitCode = 1;
  }
}
