import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openBankFields, protectBankFields } from '../lib/bank-account-private.mjs';

const context={tenant:'bank-test',mode:'live',ref:'PRIMARY'};
const input={iban:'sa٠٣ ٨٠٠٠ ٠٠٠٠ ٦٠٨٠ ١٠١٦ ٧٥١٩',accountNumber:'۰۰٤٤ ٠٠٠٠ ٨٩٩٧',statementPassword:' Test secret!'};
const values={iban:'SA0380000000608010167519',accountNumber:'004400008997',statementPassword:input.statementPassword};

function isolated(t) {
  const previous={...process.env};
  const dir=mkdtempSync(path.join(tmpdir(),'poultry-bank-key-'));
  process.env.FARM_DATA_DIR=dir;
  delete process.env.FARM_BANK_ACCOUNT_KEY;
  t.after(()=>{
    for (const key of ['FARM_DATA_DIR','FARM_BANK_ACCOUNT_KEY']) {
      if (previous[key]===undefined) delete process.env[key];
      else process.env[key]=previous[key];
    }
    rmSync(dir,{force:true,recursive:true});
  });
  return path.join(dir,'bank-account.key');
}

test('يحفظ بيانات الحساب مشفرة ويعزلها حسب المزرعة ونطاق البيانات ومرجع الحساب',t=>{
  const file=isolated(t);
  const saved=protectBankFields(context,input);
  assert.equal(statSync(file).mode&0o777,0o600);
  assert.equal(Buffer.from(readFileSync(file,'utf8'),'base64').length,32);
  assert.equal(saved.ibanTail,'7519');
  assert.equal(saved.accountTail,'8997');
  assert(saved.hasStatementPassword && saved.hasAccountNumber && saved.hasIban);
  for (const value of Object.values(values)) assert(!JSON.stringify(saved).includes(value));
  assert.deepEqual(openBankFields(context,saved),values);
  assert.notEqual(protectBankFields(context,input).privateFields,saved.privateFields);
  for (const change of [{tenant:'other'},{mode:'demo'},{ref:'SECONDARY'}])
    assert.throws(()=>openBankFields({...context,...change},saved),/تعذّر فتح/);
  assert.throws(()=>openBankFields(context,{privateFields:saved.privateFields.slice(0,-8)}),/تعذّر فتح/);
});

test('تعديل جزئي ومسح صريح للبيانات الحساسة وتعديل اسم الحساب دون فتحها',t=>{
  const file=isolated(t);
  const legacy=protectBankFields(context,{accountTail:'١١٢٢'});
  assert.equal(legacy.accountTail,'1122');
  assert(!existsSync(file));
  process.env.FARM_BANK_ACCOUNT_KEY=randomBytes(32).toString('base64');
  const saved=protectBankFields(context,input,legacy);
  const updated=protectBankFields(context,{accountNumber:'AA-0199',iban:''},saved);
  assert.deepEqual(openBankFields(context,updated),{...values,iban:'',accountNumber:'AA-0199'});
  assert(!updated.hasIban && updated.hasStatementPassword && updated.accountTail==='0199');
  const empty=protectBankFields(context,{statementPassword:'',accountNumber:''},updated);
  assert(!empty.privateFields && !empty.accountTail && !empty.hasAccountNumber && !empty.hasStatementPassword);
  assert(!existsSync(file));
  delete process.env.FARM_BANK_ACCOUNT_KEY;
  assert.deepEqual(protectBankFields(context,{accountName:'New'},saved),saved);
  assert.throws(()=>openBankFields(context,saved),/تعذّر فتح/);
  assert.throws(()=>protectBankFields(context,{statementPassword:''},saved),/تعذّر فتح/);
  assert(!existsSync(file));
  process.env.FARM_BANK_ACCOUNT_KEY='invalid';
  assert.throws(()=>protectBankFields(context,input),/تعذّر تشفير/);
});

test('يرفض أرقام التحقق الخاطئة وبيانات الحساب غير الصالحة قبل إنشاء المفتاح',t=>{
  const file=isolated(t);
  for (const iban of ['SA0480000000608010167519','FR','SA03!80000000608010167519',5,null,'GB55'.padEnd(35,'A')])
    assert.throws(()=>protectBankFields(context,{iban}),/الآيبان/);
  for (const accountNumber of ['A'.repeat(31),'012','1-2-3','a\nbc12','A⚠️BCC',123,null])
    assert.throws(()=>protectBankFields(context,{accountNumber}),/حساب مصرفي/);
  for (const accountTail of ['111','12345',123,'Y000'])
    assert.throws(()=>protectBankFields(context,{accountTail}),/أرقام/);
  for (const statementPassword of ['p'.repeat(257),'x\ny',123,null])
    assert.throws(()=>protectBankFields(context,{statementPassword}),/مرور/);
  assert(!existsSync(file));
  const gb=protectBankFields(context,{iban:'GB82 WEST 1234 5698 7654 32'});
  assert.equal(openBankFields(context,gb).iban,'GB82WEST12345698765432');
});
