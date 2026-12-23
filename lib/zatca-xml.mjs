// Saudi XML Implementation Standard v1.2, domestic UBL 2.1 invoices,
// credit and debit notes. Keys are read by the offline Fatoora SDK only.
import { createHash } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { date, divRound, fail, scale } from './engine.mjs';
import { signWithFatoora } from './zatca-sdk.mjs';

const ns = {
  invoice: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2',
  ext: 'urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2',
  ds: 'http://www.w3.org/2000/09/xmldsig#',
};
const digest = text => createHash('sha256').update(text, 'utf8').digest('base64');
// BR-KSA-26 defines this one special value using the hexadecimal text.
export const INITIAL_PIH = Buffer.from(createHash('sha256').update('0').digest('hex')).toString('base64');
const invalid = () => fail('راجع بيانات الفاتورة الإلكترونية وتاريخها ورقمها التسلسلي.');
const invalidTotals = () => fail('راجع تطابق قيم الفاتورة والضريبة مع عملة المستند والريال.');
const invalidStamp = () => fail('تعذّر التحقق من هوية مستند الفاتورة الإلكترونية وبصمته ورمز الاستجابة.');
const escapeXml = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\r','&#xD;');
const text = (s, max = 127) => {
  if (typeof s !== 'string' || !s.trim() || s.length > max || /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(s)) invalid();
  return escapeXml(s.trim());
};
const tag = (name, value, attrs = '') => `<cbc:${name}${attrs}>${value}</cbc:${name}>`;
const group = (name, ...parts) => `<cac:${name}>${parts.join('')}</cac:${name}>`;
const vatScheme = group('TaxScheme',tag('ID','VAT'));
const documentRef = (id,body) => group('AdditionalDocumentReference', tag('ID',id), body);
const vatId = /^3\d{13}3$/;
function party(p, supplier, simplified) {
  const optional = simplified && !supplier;
  if (!optional && (!p?.name || !(p.vat || p.crn) || !p.street || !p.district || !p.city ||
      !/^\d{4}$/.test(p.building) || !/^\d{5}$/.test(p.postalCode)))
    fail('أكمل الاسم والعنوان الوطني وبيانات التسجيل للبائع والمشتري.');
  if ((supplier && (!p.vat || !p.crn)) || (p?.vat && !vatId.test(p.vat)) ||
      (p?.crn && !/^[a-zA-Z0-9]{1,30}$/.test(p.crn)))
    fail('راجع السجل التجاري والرقم الضريبي المكوّن من 15 رقمًا ويبدأ وينتهي بالرقم 3.');
  return group(supplier ? 'AccountingSupplierParty' : 'AccountingCustomerParty',group('Party',
    p?.crn ? group('PartyIdentification',tag('ID',text(p.crn),' schemeID="CRN"')) : '',
    optional ? '' : group('PostalAddress',tag('StreetName',text(p.street)),tag('BuildingNumber',text(p.building)),
      tag('CitySubdivisionName',text(p.district)),tag('CityName',text(p.city)),tag('PostalZone',text(p.postalCode)),
      group('Country',tag('IdentificationCode','SA'))),
    p?.vat ? group('PartyTaxScheme',tag('CompanyID',text(p.vat)),vatScheme) : '',
    p?.name ? group('PartyLegalEntity', tag('RegistrationName',text(p.name))) : ''));
}

const currencies = new Set(Intl.supportedValuesOf('currency'));
function amounts(doc, allocated = false) {
  const valid = ({net,tax,total}) => [net,tax,total].every(Number.isSafeInteger) &&
    net > 0 && tax >= 0 && net + tax === total;
  if (!valid(doc)) invalidTotals();
  const f = doc.foreign;
  if (!f) return {currency:'SAR', net:doc.net, tax:doc.tax, total:doc.total};
  if (!valid(f) || !currencies.has(f.currency) || f.currency === 'SAR' || ![0,1,2,3].includes(f.precision))
    invalidTotals();
  const fx = scale(f.fxRate,6,'سعر الصرف',false);
  const denominator = 10n ** BigInt(f.precision);
  const cents = field => {
    const v = BigInt(f[field]) * 100n;
    // No silent rounding from a 3-decimal currency into UBL totals.
    // Line allocations are checked cumulatively in invoiceLines.
    if (v % denominator || (!allocated && divRound(v*BigInt(fx), denominator*1000000n) !== doc[field]))
      invalidTotals();
    return divRound(v,denominator);
  };
  const net = cents('net'), tax = cents('tax');
  if (!Number.isSafeInteger(net + tax)) invalidTotals();
  return {currency:f.currency, net, tax, total:net + tax};
}

function category(doc) {
  const rate = scale(doc.taxRate ?? 0,2,'نسبة الضريبة');
  let code, reason = '';
  if (rate) {
    if (![500,1500].includes(rate) || doc.exemptionCode || doc.exemptionReason) invalidTotals();
    code = 'S';
  } else {
    const key = doc.exemptionCode;
    if (key === 'VATEX-SA-OOS') code = 'O';
    else if (['VATEX-SA-29','VATEX-SA-29-7','VATEX-SA-30'].includes(key)) code = 'E';
    else if (['VATEX-SA-35','VATEX-SA-36'].includes(key)) code = 'Z';
    if (!code || !doc.exemptionReason) fail('حدّد رمز وسبب الإعفاء أو عدم الخضوع أو النسبة الصفرية.');
    reason = tag('TaxExemptionReasonCode',key) + tag('TaxExemptionReason',text(doc.exemptionReason,1000));
  }
  const common = tag('ID',code) + tag('Percent',decimal(rate));
  return {
    code, rate,
    breakdown:group('TaxCategory',common,reason,vatScheme),
    item:group('ClassifiedTaxCategory',common,vatScheme),
  };
}

function decimal(scaled, digits = 2) {
  const s = scaled.toString().padStart(digits + 1,'0');
  return s.slice(0,-digits) + '.' + s.slice(-digits);
}

// Preserve the invoiced unit price, including sub-cent precision. A partial
// credit can receive the final cent from several earlier rounded returns.
// Only then use the exact allocated net divided by the credited quantity.
export function zatcaUnitPrice(doc, allocated = false) {
  const {net} = amounts(doc, allocated);
  return unitPrice(doc,net);
}

function unitPrice(doc,net) {
  const qty = BigInt(scale(doc.qty,3,'الكمية',false));
  if (doc.price != null) {
    const price = scale(doc.price,4,'سعر الوحدة');
    if (divRound(qty*BigInt(price),100000n) === net)
      return decimal(price,4).replace(/0+$/,'').replace(/\.$/,'');
    if (doc.noteType || (!doc.originalRef && !(doc.foreign?.precision < 2))) invalidTotals();
  }
  const derived = (BigInt(net)*10000000000000n + qty/2n)/qty;
  return decimal(derived,12).replace(/0+$/,'').replace(/\.$/,'');
}

// §§8.4, 10. Group by VAT code and numeric rate, so 15 and 15.00 share
// one taxable base. The ledger allocates cumulative rounding to each line.
function invoiceLines(doc, totals, amount) {
  const lines = doc.lines ?? [doc];
  if (!Array.isArray(lines) || !lines.length || lines.length > 50) invalid();
  const groups = new Map();
  const fx = doc.foreign && BigInt(scale(doc.foreign.fxRate,6,'سعر الصرف',false));
  let net = 0, tax = 0, sarNet = 0, sarTax = 0;
  const items = lines.map((line,index) => {
    if (!line || (doc.lines && line.lineNo !== index + 1)) invalid();
    const {unitCode = 'PCE'} = line;
    if (!/^[A-Z0-9]{2,3}$/.test(unitCode)) invalid();
    const a = amounts(line,!!doc.lines);
    if (a.currency !== totals.currency || line.foreign?.precision !== doc.foreign?.precision ||
        line.foreign?.fxRate !== doc.foreign?.fxRate) invalidTotals();
    const vat = category(line);
    const key = vat.code + vat.rate;
    const groupAmounts = groups.get(key) ?? {net:0,tax:0,breakdown:vat.breakdown};
    if (groupAmounts.breakdown !== vat.breakdown)
      fail('وحّد رمز وسبب الإعفاء للبنود من الفئة الضريبية نفسها.');
    groupAmounts.net += a.net;
    groupAmounts.tax += a.tax;
    if (divRound(BigInt(groupAmounts.net)*BigInt(vat.rate),10000n) !== groupAmounts.tax) invalidTotals();
    groups.set(key,groupAmounts);
    net += a.net;
    tax += a.tax;
    sarNet += line.net;
    sarTax += line.tax;
    if (fx && (divRound(BigInt(net)*fx,1000000n) !== sarNet ||
               divRound(BigInt(tax)*fx,1000000n) !== sarTax)) invalidTotals();
    const qty = scale(line.qty,3,'الكمية',false);
    const price = unitPrice(line,a.net);
    return group('InvoiceLine',tag('ID',index + 1),tag('InvoicedQuantity',decimal(qty,3),` unitCode="${unitCode}"`),
      amount('LineExtensionAmount',a.net),group('TaxTotal',amount('TaxAmount',a.tax),amount('RoundingAmount',a.total)),
      group('Item',tag('Name',text(line.description,1000)),vat.item),
      group('Price',tag('PriceAmount',price,` currencyID="${a.currency}"`)));
  });
  if (net !== totals.net || tax !== totals.tax || sarNet !== doc.net || sarTax !== doc.tax) invalidTotals();
  const subtotals = Array.from(groups.values(),g => group('TaxSubtotal',
    amount('TaxableAmount',g.net),amount('TaxAmount',g.tax),g.breakdown));
  return {items,subtotals};
}

function invoiceXml(doc) {
  const {kind, issuedAt, uuid, icv, pih, issuer, buyer, originalRef, paymentCode = '10', noteType} = doc;
  const simplified = kind === 'simplified';
  if ((!simplified && kind !== 'standard') || !Number.isSafeInteger(icv) || icv < 1 ||
      !(icv === 1 ? pih === INITIAL_PIH : typeof pih === 'string' &&
          Buffer.from(pih,'base64').length === 32 && Buffer.from(pih,'base64').toString('base64') === pih) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid) ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/.test(issuedAt) ||
      !['1','10','30','42','48'].includes(paymentCode)) invalid();
  const issueDate = date(issuedAt.slice(0,10)), issueTime = issuedAt.slice(11,19)+'Z';
  const a = amounts(doc);
  const amount = (name, v, currency = a.currency) => tag(name, decimal(v), ` currencyID="${currency}"`);
  const note = originalRef !== undefined && originalRef !== null && originalRef !== '';
  if ((note && (doc.lines || originalRef === doc.ref)) ||
      (noteType !== undefined && (!note || !['debit_note','credit_note'].includes(noteType) ||
        scale(doc.qty,3,'الكمية',false) !== 1000))) invalid();
  const {items,subtotals} = invoiceLines(doc,a,amount);
  const content = [
    tag('ProfileID','reporting:1.0'),tag('ID',text(doc.ref,80)),tag('UUID',uuid),
    tag('IssueDate',issueDate), tag('IssueTime',issueTime),
    tag('InvoiceTypeCode', noteType === 'debit_note' ? '383' : note ? '381' : '388',` name="${simplified?'0200000':'0100000'}"`),
    tag('DocumentCurrencyCode',a.currency), tag('TaxCurrencyCode','SAR'),
    note ? group('BillingReference',group('InvoiceDocumentReference',tag('ID',text(originalRef,80)))) : '',
    documentRef('ICV',tag('UUID',icv)),
    documentRef('PIH',group('Attachment',tag('EmbeddedDocumentBinaryObject',pih,' mimeCode="text/plain"'))),
    party(issuer,true,simplified), party(buyer,false,simplified),
    group('Delivery',tag('ActualDeliveryDate',date(doc.date))),
    group('PaymentMeans',tag('PaymentMeansCode',paymentCode),note ? tag('InstructionNote',text(doc.reason,500)) : ''),
    group('TaxTotal',amount('TaxAmount',doc.tax,'SAR')),
    group('TaxTotal',amount('TaxAmount',a.tax),...subtotals),
    group('LegalMonetaryTotal',amount('LineExtensionAmount',a.net),amount('TaxExclusiveAmount',a.net),
      amount('TaxInclusiveAmount',a.total),amount('PayableAmount',a.total)),
    ...items,
  ];
  return `<Invoice xmlns="${ns.invoice}" xmlns:cac="${ns.cac}" xmlns:cbc="${ns.cbc}" xmlns:ext="${ns.ext}">${content.join('')}</Invoice>`;
}

// Verification accepts only the restricted XML shape produced above. In this
// profile there are no inherited xml:* attributes, namespace rebindings or
// prefixed attributes. The C14N 1.1 representation therefore has the root
// namespace declarations in prefix order and unqualified attributes by name.
function canonical(node, compact = false) {
  if (node.nodeType === 3) return compact && !node.data.trim() ? '' : escapeXml(node.data);
  if (node.nodeType !== 1 || ![ns.invoice,ns.cac,ns.cbc].includes(node.namespaceURI)) invalidStamp();
  const attrs = Array.from(node.attributes);
  if (attrs.some(a => (a.namespaceURI && a.namespaceURI !== 'http://www.w3.org/2000/xmlns/') ||
      !/^[a-zA-Z0-9:._/+-]+$/.test(a.value))) invalidStamp();
  const key = attr => (attr.name.startsWith('xmlns') ? '0' : '1') + attr.name;
  attrs.sort((a,b) => key(a) < key(b) ? -1 : 1);
  const attributes = attrs.map(a=>` ${a.name}="${a.value}"`).join('');
  const children = Array.from(node.childNodes).map(c=>canonical(c,compact)).join('');
  return `<${node.nodeName}${attributes}>${children}</${node.nodeName}>`;
}

function one(nodes) {
  if (nodes.length !== 1) invalidStamp();
  return nodes[0];
}
const direct = (node,space,name) => Array.from(node.childNodes).filter(n => n.namespaceURI === space && n.localName === name);
const ds = (node,name) => one(node.getElementsByTagNameNS(ns.ds,name));
const basic = (node,name) => one(direct(node,ns.cbc,name)).textContent;
function readQr(qr,hash,simplified) {
  if (!qr || qr.length > 700) invalidStamp();
  const raw = Buffer.from(qr,'base64');
  if (raw.toString('base64') !== qr) invalidStamp();
  let tag = 0;
  for (let i = 0; i < raw.length;) {
    if (raw[i++] !== ++tag) invalidStamp();
    const len = raw[i++];
    if (!len || i + len > raw.length) invalidStamp();
    const bytes = raw.subarray(i,i+len);
    if (tag === 6 && bytes.toString('base64') !== hash && bytes.toString('utf8') !== hash) invalidStamp();
    i += len;
  }
  if (tag < (simplified ? 9 : 8) || tag > 9) invalidStamp();
  return qr;
}

function inspect(xml, uuid, clearing = false) {
  if (typeof xml !== 'string' || xml.length > 512*1024 || /<!/u.test(xml)) invalidStamp();
  const root = new DOMParser({onError:invalidStamp}).parseFromString(xml,'application/xml').documentElement;
  if (root?.namespaceURI !== ns.invoice || root.localName !== 'Invoice' || basic(root,'UUID') !== uuid) invalidStamp();
  const extensions = one(direct(root,ns.ext,'UBLExtensions'));
  const signature = ds(extensions,'Signature');
  const reference = one(direct(ds(signature,'SignedInfo'),ns.ds,'Reference').filter(n=>n.getAttribute('URI') === ''));
  const hash = ds(reference,'DigestValue').textContent.trim();
  if (!ds(signature,'SignatureValue').textContent.trim() || !ds(signature,'X509Certificate').textContent.trim()) invalidStamp();
  const stamp = one(direct(root,ns.cac,'Signature'));
  const codes = direct(root,ns.cac,'AdditionalDocumentReference').filter(n=>basic(n,'ID') === 'QR');
  const simplified = one(direct(root,ns.cbc,'InvoiceTypeCode')).getAttribute('name') === '0200000';
  const qrNode = codes.length || simplified || clearing ? one(codes) : null;
  const qr = qrNode ? readQr(basic(one(direct(qrNode,ns.cac,'Attachment')),'EmbeddedDocumentBinaryObject').trim(),hash,simplified) : '';
  // BR-KSA-26. Preserve inter-element whitespace when verifying the digest.
  for (const node of [extensions,stamp,qrNode]) if (node) root.removeChild(node);
  if (digest(canonical(root)) !== hash) invalidStamp();
  return { invoiceHash:hash, qr, content:canonical(root,true), simplified };
}

// Bind a clearance response from the authenticated gateway to the archived
// XML. Certificate trust and signature validation remain the SDK's job.
export function readClearedXml(xml,{uuid,invoiceHash}) {
  try {
    const result = inspect(xml,uuid,true);
    if (result.simplified || result.invoiceHash !== invoiceHash) invalidStamp();
    return {qr:result.qr};
  } catch {
    invalidStamp();
  }
}

export async function createZatcaXml(doc) {
  const content = invoiceXml(doc);
  const xml = '<?xml version="1.0" encoding="UTF-8"?>' + content;
  const {uuid} = doc;
  if (!doc.sdk) return {uuid,xml,invoiceHash:digest(content),qr:'',signed:false};
  const signed = await signWithFatoora(xml,doc.sdk,doc.pih);
  try {
    const result = inspect(signed,uuid);
    if (result.content !== content) invalidStamp();
    // Only the clearance response contains the distributable standard QR.
    return {uuid,xml:signed,invoiceHash:result.invoiceHash,qr:result.simplified ? result.qr : '',signed:true};
  } catch {
    invalidStamp();
  }
}
