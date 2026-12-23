import { isAbsolute } from 'node:path';
import { fail } from './engine.mjs';

const secret = s => typeof s === 'string' && s.length > 0 && s.length <= 16384 && !/\s/.test(s);
const absolute = s => typeof s === 'string' && isAbsolute(s) && !s.includes('\0');
const issuerFields = ['name','vat','crn','street','building','district','city','postalCode'];

export function taxParty(input) {
  return Object.fromEntries(issuerFields.map(k => [k, typeof input?.[k] === 'string' ? input[k].trim() : '']));
}

// One EGS per farm and dataset. Routes and credentials are never read from
// request fields. Different credentials and signing profiles are required for
// simulation and production, even when the tax number is the same.
export function taxUnit(tenant, mode) {
  let units;
  try { units = JSON.parse(process.env.FARM_ZATCA_UNITS || '[]'); } catch { return null; }
  if (!Array.isArray(units)) return null;
  const unit = units.find(u => u && u.tenant === tenant && u.mode === mode);
  const environment = mode === 'live' ? 'core' : 'simulation';
  if (!unit || unit.environment !== environment || !secret(unit.deviceId) ||
      !absolute(unit.sdk?.command) || !absolute(unit.sdk?.config) ||
      (unit.sdk.home && !absolute(unit.sdk.home)) ||
      !secret(unit.binarySecurityToken) || !secret(unit.secret) ||
      !issuerFields.every(k => typeof unit.issuer?.[k] === 'string' && unit.issuer[k].trim()) ||
      units.some(u => u && u !== unit && ((u.tenant === tenant && u.mode === mode) ||
        u.deviceId === unit.deviceId || u.binarySecurityToken === unit.binarySecurityToken ||
        u.sdk?.config === unit.sdk.config))) return null;
  const initialCounter = unit.initialCounter;
  if (!Number.isInteger(initialCounter) || initialCounter < 0 || initialCounter > 2147483646 ||
      (initialCounter > 0 && (typeof unit.previousHash !== 'string' ||
        !/^[A-Za-z0-9+/]{43}=$/.test(unit.previousHash)))) return null;
  return { ...unit, issuer:taxParty(unit.issuer) };
}

export function requireTaxUnit(tenant, mode) {
  return taxUnit(tenant,mode) ?? fail('راجع إعدادات جهاز الفوترة والشهادة على الخادم.');
}

async function readBody(res) {
  if (!res.body) throw Error();
  const parts = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 2_000_000) throw Error();
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

// Never assume acceptance from the HTTP code alone. A timeout or an
// ambiguous response leaves the signed invoice available for investigation.
export async function submitTaxDocument(unit, row, fetcher = globalThis.fetch) {
  const standard = row.kind === 'standard';
  const path = standard ? 'clearance' : 'reporting';
  const unknown = {status:'unknown', messages:[]};
  const auth = Buffer.from(unit.binarySecurityToken+':'+unit.secret).toString('base64');
  const redact = message => [unit.binarySecurityToken,unit.secret,auth]
    .reduce((s,token)=>s.replaceAll(token,'***'),message);
  try {
    const res = await fetcher('https://gw-fatoora.zatca.gov.sa/e-invoicing/' + unit.environment +
      '/invoices/' + path + '/single', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(30000),
      headers:{
        'Content-Type':'application/json', Accept:'application/json', 'Accept-Version':'V2',
        'Accept-Language':'en', 'Clearance-Status':standard ? '1' : '0',
        Authorization:'Basic ' + auth,
      },
      body:JSON.stringify({invoiceHash:row.invoice_hash, uuid:row.uuid, invoice:Buffer.from(row.xml).toString('base64')}),
    });
    const body = await readBody(res);
    const validation = body?.validationResults;
    const issues = [...(validation?.errorMessages ?? []), ...(validation?.warningMessages ?? [])];
    const messages = issues.slice(0,20).map(m =>
      redact([m.code,m.message].filter(v=>typeof v === 'string').join(' · ')).replace(/[\x00-\x1f]/g,' ').slice(0,600));
    const result = {http:res.status, messages};
    // The platform may already hold the first transmission. Never open a new
    // sequence or invite a second submission after a duplicate response.
    const duplicate = [208,409].includes(res.status) ||
      issues.some(m => /duplicate|already[ _-]?(?:been[ _-]?)?(reported|submitted|cleared)/i.test([m.code,m.category,m.message].join(' ')));
    if (duplicate && !(standard && body.clearanceStatus === 'CLEARED' && body.clearedInvoice))
      return {...result,status:'review'};
    if (res.status === 400 && (standard ? body.clearanceStatus === 'NOT_CLEARED' : body.reportingStatus === 'NOT_REPORTED') &&
        validation?.status === 'ERROR') return {...result,status:'rejected'};
    if (![200,202,208].includes(res.status) || !['PASS','WARNING'].includes(validation?.status) ||
        validation?.errorMessages?.length) return {...result,status:'unknown'};
    if (!standard && body.reportingStatus === 'REPORTED') return {...result,status:'reported'};
    if (standard && body.clearanceStatus === 'CLEARED' && typeof body.clearedInvoice === 'string') {
      const {readClearedXml} = await import('./zatca-xml.mjs');
      const clearedXml = Buffer.from(body.clearedInvoice,'base64').toString('utf8');
      const {qr} = await readClearedXml(clearedXml,{uuid:row.uuid,invoiceHash:row.invoice_hash});
      if (qr) return {...result,status:'cleared',clearedXml,qr};
    }
    return {...result,status:'unknown'};
  } catch {
    return unknown;
  }
}
