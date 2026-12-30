// Offline diagnostics. Never send a request, start the signer, write to a
// database or log configuration values, paths, exception messages or tokens.
import {access,readFile,stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {bankConnections} from '../lib/bank-feed.mjs';
import {taxUnit} from '../lib/zatca-gateway.mjs';

async function checkEntries(key,verify) {
  let entries;
  try {
    entries = JSON.parse(process.env[key] || '[]');
    if (!Array.isArray(entries)) throw Error();
  } catch {
    console.error(key,'— يُتوقع إدخال مصفوفة JSON.');
    process.exitCode = 1;
    return;
  }
  if (!entries.length) console.log(key,'— غير مهيأ');
  for (const [i,entry] of entries.entries()) {
    const label = key+' ['+(i+1)+']';
    let message;
    try {
      if (!entry || typeof entry.tenant !== 'string' || !entry.tenant.trim() || entry.mode !== 'live')
        message = 'راجع رمز المزرعة وتأكد من أن قيمة mode هي live.';
      else message = await verify(entry);
    } catch {
      message = 'تعذّر فحص الإعدادات.';
    }
    if (message) {
      process.exitCode = 1;
      console.error(label,message);
    } else console.log(label,'— اجتاز الفحص المحلي');
  }
}
await checkEntries('FARM_BANK_CONNECTIONS',row=>{
  if (!bankConnections(row.tenant,row.mode).some(c =>
    c.provider === row.provider && c.cashAccount === row.cashAccount && c.fxAccount === row.fxAccount &&
    c.currency === row.currency && c.precision === row.precision))
    return 'راجع الحقول المطلوبة وتكرار الحسابات وعملة الحساب ودقتها.';
});
await checkEntries('FARM_ZATCA_UNITS',async row=>{
  const unit = taxUnit(row.tenant,row.mode);
  if (!unit) return 'راجع بيئة الجهاز وبياناته وتفرّد الشهادة ومسار التهيئة وتسلسل الفواتير.';
  const {sdk} = unit;
  try {
    if (!(await stat(sdk.command)).isFile()) throw Error();
    await access(sdk.command,constants.X_OK);
    if (sdk.home && !(await stat(sdk.home)).isDirectory()) throw Error();
    const file = await stat(sdk.config);
    if (!file.isFile() || file.size > 1024*1024) throw Error();
    const config = JSON.parse(await readFile(sdk.config,'utf8'));
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error();
  } catch {
    return 'تحقق من مجلد الأداة وصلاحية تشغيل الأمر وقراءة ملف التهيئة وبنيته.';
  }
});
console.log('فحص محلي فقط. لم تُختبر صلاحية الموافقة أو الشهادة أو الاتصال الخارجي.');
