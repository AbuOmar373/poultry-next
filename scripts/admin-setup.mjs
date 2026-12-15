import { randomUUID } from 'node:crypto';
import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { initializeAdmins, issueAdminSetup } from '../lib/admin-auth.mjs';
import { transact } from '../lib/database.mjs';
import { FarmError } from '../lib/engine.mjs';

const output = path.resolve('.admin-setup.txt');
try {
  await transact(async (db) => {
    await initializeAdmins(db);
    const code = await issueAdminSetup(db);
    // A fresh private inode prevents following a symlink or preserving
    // permissive file modes from a previous issuance.
    const temporary = output + '.' + randomUUID();
    writeFileSync(temporary, code + '\n', { flag: 'wx', mode: 0o600 });
    try {
      renameSync(temporary, output);
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
  });
  console.log('حُفظ رمز إعداد مدير النظام في ' + output);
  console.log('استخدمه في /admin خلال 24 ساعة ثم احذف الملف. الرمز صالح لمرة واحدة.');
} catch (error) {
  console.error(
    error instanceof FarmError ? error.message : 'تعذّر إصدار الرمز. تحقق من اتصال القاعدة وصلاحيات الكتابة.',
  );
  process.exitCode = 1;
}
