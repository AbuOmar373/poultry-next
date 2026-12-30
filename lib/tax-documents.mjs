import { randomUUID } from 'node:crypto';
import { LessThanOrEqual, MoreThan, Not } from 'typeorm';
import QRCode from 'qrcode';
import { compute, fail, monthEnd, today, txt } from './engine.mjs';
import { transact } from './database.mjs';
import { requireTaxUnit, submitTaxDocument, taxParty, taxUnit } from './zatca-gateway.mjs';
import { createZatcaXml, INITIAL_PIH, zatcaUnitPrice } from './zatca-xml.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { singleVat } from '../public/sales-tax-templates.js';
import { postedTemplates } from '../public/item-tax.js';

const unavailable = () => fail('المستند غير متاح لهذه العملية. حدّث سجل الفوترة.');
// This adapter writes tax totals in SAR from the ledger. A foreign invoice
// remains supported, but using a non-SAR ledger would mislabel its tax.
function checkBase(data) {
  if (baseCurrency(data) !== 'SAR') fail('لا تتوفر فوترة زاتكا إلا عندما تكون عملة الشركة الأساسية SAR.');
}
const now = () => new Date().toISOString();
const pending = row => Date.now() - Date.parse(row.updated) < 180000;
const key = uuid => txt(uuid,'المعرّف الفريد',36);
const confirmed = (body, mode, row) => {
  if (body.confirm !== true || body.environment !== (mode === 'live' ? 'core' : 'simulation') ||
    body.invoiceHash !== row.invoice_hash) unavailable();
};
const valid = ['reported','cleared'];
const requireAccepted = original => {
  if (!original || !valid.includes(original.status)) fail('أكمل اعتماد أو إبلاغ الفاتورة الأصلية أولًا.');
};
const matches = (row,expected) => row && Object.keys(expected).every(k=>JSON.stringify(expected[k]) === JSON.stringify(row[k]));
function fiscalFields(fields) {
  const unitCode = txt(fields?.unitCode,'الوحدة',3);
  if (!['PCE','KGM','GRM','LTR','EA','C62','H87','XBX','XPK','XBG','XCT','TNE'].includes(unitCode)) unavailable();
  return {unitCode,description:txt(fields.description,'البيان',127),
    exemptionCode:txt(fields.exemptionCode,'رمز الإعفاء',32,true),
    exemptionReason:txt(fields.exemptionReason,'سبب الإعفاء',500,true)};
}
function originalLine(parent,lineNo) {
  if (!parent.lines) return parent;
  const line = parent.lines[lineNo-1];
  if (!line || line.lineNo !== lineNo) unavailable();
  return line;
}

export function taxDocumentStore({ db, tenant, load, latestMonth, audit }) {
  const documents = db.manager.getRepository('tax_documents');
  const scope = mode => ({tenant_id:tenant,mode});
  const read = async (mode,uuid) => (await documents.findOneBy({...scope(mode),uuid:key(uuid)})) ?? unavailable();
  const active = (mode,ref) => documents.findOneBy({...scope(mode),ref,status:Not('rejected')});
  const source = async (mode, ref) => {
    const data = await load(mode);
    checkBase(data);
    const event = data.events.find(e => e.ref === ref);
    if (!event || !['sale','return_item','credit_note','debit_note'].includes(event.type)) unavailable();
    const adjustment = event.type === 'credit_note' || event.type === 'debit_note';
    const originalRef = event.type === 'sale' ? undefined : event.invoice;
    const sale = originalRef ? data.events.find(e=>e.ref===originalRef) : event;
    if (sale?.type !== 'sale') unavailable();
    if (sale.postedWithholding?.tax)
      fail('لا يدعم تصدير الفوترة الإلكترونية هذا القالب المركب. راجع بنود الضرائب والرسوم.');
    // This XML adapter expects one VAT rate per line. Do not silently send
    // a delivery fee as VAT or use a tax-inclusive unit price as its net.
    const templates=postedTemplates(sale);
    const taxRate=line=>{
      const template=templates[(line.lineNo ?? 1)-1];
      return template ? singleVat(template) : line.taxRate ?? '0';
    };
    const netPrice=line=>{
      const template=templates[(line.lineNo ?? 1)-1];
      if (!template) return line.price;
      if (singleVat(template)===undefined)
        fail('لا يدعم تصدير الفوترة الإلكترونية هذا القالب المركب. راجع بنود الضرائب والرسوم.');
      return template.rows[0].includedInPrintRate ? undefined : line.price;
    };
    const ledger = compute(data,latestMonth(data));
    const bill = ledger.invoices.find(r=>r.ref===sale.ref);
    const row = originalRef ? (adjustment ? ledger.notes : ledger.returns).find(r=>r.ref===ref) : bill;
    if (bill?.side !== 'ar' || row?.side !== 'ar' || !row.total ||
        ledger.collections.electronic.some(r => r.invoice === ref)) unavailable();
    // Exclude mutable payment balances and later adjustments from the snapshot.
    const amounts = ({net,tax,total,foreign:f}) => {
      if (!!f !== !!bill.foreign) unavailable();
      const foreign = f ? {currency:f.currency,precision:f.precision,net:f.net,tax:f.tax,total:f.total,
        fxRate:bill.foreign.fxRate} : undefined;
      return {net,tax,total,foreign};
    };
    const values = {ref,originalRef,date:event.date,...amounts(row)};
    if (!originalRef && bill.lines) {
      values.lines = bill.lines.map(line => ({lineNo:line.lineNo,qty:line.qty,price:netPrice(line),
        taxRate:taxRate(line),...amounts(line)}));
    } else {
      const line = originalLine(sale,row.lineNo);
      if (originalRef && (sale.lines || adjustment)) values.lineNo = row.lineNo;
      if (originalRef) values.reason = event.note;
      if (adjustment) values.noteType = event.type;
      values.qty = adjustment ? '1' : event.qty;
      const price=netPrice(line);
      values.price = adjustment ? event.amount : price;
      values.taxRate = taxRate(line);
    }
    return {sale,values};
  };

  async function status(mode,month,currency) {
    const unit = currency === 'SAR' ? taxUnit(tenant,mode) : undefined;
    const rows = await documents.find({
      where:{...scope(mode),date:LessThanOrEqual(monthEnd(month))},
      select:{ref:true,uuid:true,kind:true,status:true,icv:true,date:true,updated:true,invoice_hash:true,response:true,payload:true},
      order:{updated:'DESC'},
    });
    return {
      configured:!!unit, issuer:unit?.issuer, environment:mode === 'live' ? 'core' : 'simulation',
      rows:rows.map(({invoice_hash,response,payload,...row})=>{
        const {issuedAt,originalRef,noteType,buyer} = JSON.parse(payload);
        const debit = noteType === 'debit_note';
        return {...row,invoiceHash:invoice_hash,issuedAt,credit:!!originalRef && !debit,debit,
          ...(buyer?.vat && {buyerTaxId:buyer.vat,buyerName:buyer.name}),
          messages:JSON.parse(response).messages ?? [], stale:!pending(row)};
      }),
    };
  }
  async function details(mode, uuid) {
    const row = await read(mode,uuid);
    const {qr,...record} = JSON.parse(row.payload);
    const showQR = row.status === 'cleared' || (row.kind === 'simplified' && row.icv > 0 && row.status !== 'rejected');
    if (record.lines) {
      for (const line of record.lines) line.price = zatcaUnitPrice(line,true);
    } else record.price = zatcaUnitPrice(record);
    return { ...record, status:row.status, invoiceHash:row.invoice_hash,
      xml:row.cleared_xml || row.xml, signedXml:row.cleared_xml ? row.xml : undefined,
      response:JSON.parse(row.response), qr:showQR && qr ? await QRCode.toDataURL(qr,{margin:4,width:340}) : '' };
  }

  // The chain advances at signature time, including documents later rejected.
  // Concurrent drafts do not consume an invoice counter or reserve a hash.
  async function sequence(mode, unit) {
    const last = await documents.findOne({where:{...scope(mode),icv:MoreThan(0)},order:{icv:'DESC'},
      select:{unit_id:true,icv:true,invoice_hash:true}});
    if (last && unit && last.unit_id !== unit.deviceId) fail('تغيّر جهاز الفوترة. راجع تسلسل الفواتير.');
    const counter = last?.icv ?? unit?.initialCounter ?? 0;
    return {icv:counter+1, pih:last?.invoice_hash ?? (counter ? unit.previousHash : INITIAL_PIH)};
  }
  async function prepare(mode,body,actor) {
    const ref = txt(body.ref,'المرجع',80);
    if (await active(mode,ref)) unavailable();
    const unit = taxUnit(tenant,mode);
    const {sale,values} = await source(mode,ref);
    const original = values.originalRef ? await active(mode,values.originalRef) : null;
    if (values.noteType) requireAccepted(original);
    if (values.originalRef && !original) unavailable();
    const prior = original && JSON.parse(original.payload);
    const kind = prior?.kind ?? body.kind;
    const issuer = prior?.issuer ?? unit?.issuer ?? taxParty(body.issuer);
    const buyer = prior?.buyer ?? (kind === 'standard' ? taxParty(body.buyer) : {name:sale.party});
    const doc = {
      ...values, uuid:randomUUID(), issuedAt:now(), ...await sequence(mode,unit), kind,issuer,buyer,
      paymentCode:txt(body.paymentCode,'طريقة دفع',2),
    };
    if (values.lines) {
      if (!Array.isArray(body.lines) || body.lines.length !== values.lines.length) unavailable();
      doc.lines = values.lines.map((line,index) => {
        if (body.lines[index]?.lineNo !== line.lineNo) unavailable();
        return {...line,...fiscalFields(body.lines[index])};
      });
    } else if (prior) {
      doc.originalUuid = prior.uuid;
      Object.assign(doc,fiscalFields(originalLine(prior,values.lineNo)));
    } else Object.assign(doc,fiscalFields(body));
    const draft = await createZatcaXml(doc);
    await documents.insert({...scope(mode),uuid:doc.uuid,ref,date:values.date,kind,status:'draft',icv:0,
      unit_id:'', invoice_hash:draft.invoiceHash,payload:JSON.stringify(doc),xml:draft.xml,cleared_xml:null,
      response:'{}',updated:now(),attempt:null});
    await audit(mode,'eInvoice',actor,ref+' · draft · '+doc.uuid);
    return {uuid:doc.uuid,status:'draft'};
  }
  async function discard(mode, body, actor) {
    const row = await read(mode,body.uuid);
    if (row.status !== 'draft' || row.icv !== 0) unavailable();
    await documents.delete({...scope(mode),uuid:row.uuid});
    await audit(mode,'eInvoice',actor,row.ref+' · discard · '+row.uuid);
    return {ok:true};
  }
  // Persist results even if the author signs out while the provider is
  // processing a request. The server, never the client, supplies this handle.
  function finalize(mode,row,attempt,actor) {
    const connection = db.runner.connection;
    return async changes => transact(async db => {
      const result = await db.manager.getRepository('tax_documents').update(
        {...scope(mode),uuid:row.uuid,attempt}, {...changes,updated:now(),attempt:null});
      if (result.affected !== 1) unavailable();
      await db.manager.getRepository('audit').insert({...scope(mode),action:'eInvoice',actor,time:now(),
        detail:row.ref+' · '+changes.status+' · '+row.uuid});
      return {uuid:row.uuid,status:changes.status};
    },true,tenant,connection);
  }

  async function sign(mode,body,actor) {
    const unit = requireTaxUnit(tenant,mode);
    const row = await read(mode,body.uuid);
    confirmed(body,mode,row);
    const signing = await documents.findOneBy({...scope(mode),status:'signing'});
    if (signing && (signing.uuid !== row.uuid || pending(signing))) fail('يوجد مستند قيد التوقيع. انتظر اكتماله.');
    if (row.icv || !['draft','signing'].includes(row.status)) unavailable();
    const doc = JSON.parse(row.payload);
    if (JSON.stringify(doc.issuer) !== JSON.stringify(unit.issuer) || (mode === 'live' && row.date > today()))
      fail('راجع بيانات البائع وتاريخ الفاتورة قبل التوقيع.');
    const {values:{lines,...header}} = await source(mode,row.ref);
    if (!matches(doc,header) || doc.lines?.length !== lines?.length ||
        lines?.some((line,index) => !matches(doc.lines[index],line))) unavailable();
    if (doc.originalRef) {
      const original = await active(mode,doc.originalRef);
      requireAccepted(original);
      const parent = JSON.parse(original.payload);
      const {kind,buyer,issuer} = parent;
      if ((doc.originalUuid && doc.originalUuid !== parent.uuid) ||
          !matches(doc,{kind,buyer,issuer,...fiscalFields(originalLine(parent,doc.lineNo))})) unavailable();
    }
    const attempt = randomUUID();
    Object.assign(doc,await sequence(mode,unit),{issuedAt:now()});
    await documents.update({...scope(mode),uuid:row.uuid},{status:'signing',attempt,updated:now()});
    await audit(mode,'eInvoice',actor,row.ref+' · signing · '+row.uuid);
    const finish = finalize(mode,row,attempt,actor);
    return async () => {
      let signed;
      try {
        signed = await createZatcaXml({...doc,sdk:unit.sdk});
        if (!signed.signed) unavailable();
      } catch (error) {
        await finish({status:'draft'});
        throw error;
      }
      return finish({status:'ready',unit_id:unit.deviceId,icv:doc.icv,xml:signed.xml,invoice_hash:signed.invoiceHash,
        payload:JSON.stringify({...doc,qr:signed.qr})});
    };
  }
  async function send(mode,body,actor) {
    const row = await read(mode,body.uuid);
    checkBase(await load(mode));
    const unit = requireTaxUnit(tenant,mode);
    confirmed(body,mode,row);
    if (!row.icv || unit.deviceId !== row.unit_id ||
        JSON.stringify(JSON.parse(row.payload).issuer) !== JSON.stringify(unit.issuer) ||
        !(row.status === 'ready' || row.status === 'unknown' || (row.status === 'sending' && !pending(row)))) unavailable();
    const attempt = randomUUID();
    await documents.update({...scope(mode),uuid:row.uuid},{status:'sending',attempt,updated:now()});
    await audit(mode,'eInvoice',actor,row.ref+' · sending · '+row.uuid);
    const finish = finalize(mode,row,attempt,actor);
    return async () => {
      const {status,clearedXml,qr,...response} = await submitTaxDocument(unit,row);
      return finish({status,cleared_xml:clearedXml ?? null,response:JSON.stringify(response),
        ...(qr ? {payload:JSON.stringify({...JSON.parse(row.payload),qr})} : {})});
    };
  }
  return { status, details, prepare, discard, sign, send };
}
