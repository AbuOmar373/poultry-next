import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dataDir } from './database.mjs';
import { fail } from './engine.mjs';

// The key is independent of SMTP and stays outside database backups.
// Deployments with multiple application servers share FARM_BANK_ACCOUNT_KEY.
function bankKey(create) {
  let encoded=process.env.FARM_BANK_ACCOUNT_KEY?.trim();
  if (!encoded) {
    const file=path.join(dataDir(),'bank-account.key');
    try {
      encoded=readFileSync(file,'utf8').trim();
    } catch (error) {
      if (!create || error.code!=='ENOENT') throw error;
      mkdirSync(dataDir(),{recursive:true,mode:0o700});
      encoded=randomBytes(32).toString('base64');
      try {
        writeFileSync(file,encoded+'\n',{flag:'wx',mode:0o600});
      } catch (err) {
        if (err.code!=='EEXIST') throw err;
        encoded=readFileSync(file,'utf8').trim();
      }
    }
  }
  const key=Buffer.from(encoded,'base64');
  if (key.length!==32 || key.toString('base64')!==encoded) throw Error('Invalid bank key');
  return key;
}

function identity({tenant,mode,ref}) {
  if (!tenant || !mode || !ref) throw Error('Missing bank account identity');
  return Buffer.from(JSON.stringify(['bank-account',1,tenant,mode,ref]));
}

function seal(context,fields) {
  if (!fields.iban && !fields.accountNumber && !fields.statementPassword) return '';
  try {
    const iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',bankKey(true),iv);
    cipher.setAAD(identity(context));
    const encrypted=Buffer.concat([cipher.update(JSON.stringify(fields),'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64');
  } catch {
    fail('تعذّر تشفير بيانات الحساب المصرفي. راجع مفتاح التشفير وصلاحيات مجلد البيانات.');
  }
}

export function openBankFields(context,account) {
  if (!account.privateFields) return {iban:'',accountNumber:'',statementPassword:''};
  try {
    const raw=Buffer.from(account.privateFields,'base64');
    if (raw.toString('base64')!==account.privateFields) throw Error('Invalid bank data');
    const decipher=createDecipheriv('aes-256-gcm',bankKey(false),raw.subarray(0,12));
    decipher.setAAD(identity(context));
    decipher.setAuthTag(raw.subarray(12,28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]).toString('utf8'));
  } catch {
    fail('تعذّر فتح بيانات الحساب المصرفي المحفوظة. تحقّق من مفتاح التشفير.');
  }
}

const digits=value=>value.replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15));
const invalidIban=()=>fail('راجع رقم الآيبان ورقمي التحقق.');
function normalizeIban(value) {
  if (typeof value!=='string' || value.length>80) invalidIban();
  const iban=digits(value).replace(/\p{Zs}/gu,'');
  if (!iban) return '';
  if (!/^[a-z]{2}\d{2}[a-z0-9]{11,30}$/i.test(iban)) invalidIban();
  const code=iban.toUpperCase();
  if (code.startsWith('SA') && !/^SA\d{4}[A-Z0-9]{18}$/.test(code)) invalidIban();
  // Stream the rearranged IBAN as decimal digits to avoid rounding long numbers.
  let mod=0;
  for (const ch of code.slice(4)+code.slice(0,4)) {
    const n=parseInt(ch,36);
    mod=(mod*(n<10?10:100)+n)%97;
  }
  const check=Number(code.slice(2,4));
  if (mod!==1 || check<2 || check>98) invalidIban();
  return code;
}

function normalizeNumber(value) {
  const invalid=()=>fail('أدخل رقم حساب مصرفي من 4 إلى 30 حرفًا أو رقمًا.');
  if (typeof value!=='string' || value.length>64) invalid();
  const number=digits(value).replace(/\p{Zs}/gu,'');
  if (number && (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(number) || number.length>30 ||
      number.replaceAll('-','').length<4)) invalid();
  return number;
}

function suffix(value) {
  if (typeof value!=='string' || value && !/^\d{4}$/.test(digits(value)))
    fail('أدخل آخر أربعة أرقام فقط من الحساب.');
  return digits(value);
}

// Omission retains a value. A submitted empty field explicitly clears it.
// Updating public metadata alone never opens the encrypted payload.
export function protectBankFields(context,input,previous={}) {
  const {iban,accountNumber,statementPassword,accountTail}=input;
  if (iban===undefined && accountNumber===undefined && statementPassword===undefined) {
    return {privateFields:previous.privateFields || '',ibanTail:previous.ibanTail || '',
      hasIban:!!previous.hasIban,hasAccountNumber:!!previous.hasAccountNumber,
      hasStatementPassword:!!previous.hasStatementPassword,
      accountTail:!previous.hasAccountNumber && accountTail!==undefined?suffix(accountTail):previous.accountTail || ''};
  }
  const fields=openBankFields(context,previous);
  if (iban!==undefined) fields.iban=normalizeIban(iban);
  if (accountNumber!==undefined) fields.accountNumber=normalizeNumber(accountNumber);
  if (statementPassword!==undefined) {
    if (typeof statementPassword!=='string' || statementPassword.length>256 || /[\r\n\0]/.test(statementPassword))
      fail('راجع كلمة مرور كشف الحساب. الحد الأقصى 256 حرفًا.');
    fields.statementPassword=statementPassword;
  }
  const tail=fields.accountNumber?fields.accountNumber.replaceAll('-','').slice(-4):
    accountTail!==undefined?suffix(accountTail):previous.hasAccountNumber?'':previous.accountTail || '';
  return {privateFields:seal(context,fields),ibanTail:fields.iban.slice(-4),accountTail:tail,
    hasIban:!!fields.iban,hasAccountNumber:!!fields.accountNumber,hasStatementPassword:!!fields.statementPassword};
}
