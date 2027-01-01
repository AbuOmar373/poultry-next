import { fail, normalizeEvent, txt } from './engine.mjs';
import { checkDefinitionRemoval } from './professional-accounting.mjs';
import { enabledCenter } from '../public/center-options.js';

const invalid = () => fail('تعريف غير صالح');
const key = value => value.normalize('NFKC').trim().toLowerCase();
const duplicate = () => fail('تحقق من اسم المركز ورقمه ومرجعه وتأكد من عدم تكرارها.');
const cycle = () => fail('لا يمكن ربط المركز بنفسه أو بأحد فروعه.');
const parentError = () => fail('اختر مجموعة رئيسية نشطة وسارية في تاريخ المركز.');
const isCenter = e => e.type === 'cost_center' && !e.voided;
const fields = ['name','centerNumber','parentCenter','disabled','isGroup'];

function only(object, keys) {
  if (!object || typeof object !== 'object' || Array.isArray(object) ||
      Object.keys(object).some(k => !keys.includes(k))) invalid();
}

export function checkCenterIdentity(events, row, prior) {
  if (/[\p{Cc}\uFFFD]/u.test(row.ref + row.name + (row.centerNumber || ''))) invalid();
  const number = key(row.centerNumber || '');
  const name = key(row.name);
  for (const other of events) {
    if (other === prior || !isCenter(other)) continue;
    if (key(other.ref) === key(row.ref)) duplicate();
    if (other.mergedInto) continue;
    if (number ? number === key(other.centerNumber || '') : !other.centerNumber && key(other.name) === name)
      duplicate();
  }
}

function checkParent(map, row, previous) {
  if (!row.parentCenter) return;
  const parent = map.get(row.parentCenter);
  if (!parent?.isGroup || parent.date > row.date || parent.mergedInto ||
      (!enabledCenter(parent) && !(row.disabled && previous?.parentCenter === parent.ref))) parentError();
  const seen = new Set([row.ref]);
  for (let node = parent; node; node = map.get(node.parentCenter)) {
    if (seen.has(node.ref)) cycle();
    seen.add(node.ref);
  }
}

export function centerImportRows(data, rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100)
    fail('راجع أعمدة مراكز التكلفة وأدخل من مركز واحد إلى 100 مركز.');
  const existing = data.events.filter(isCenter);
  const reserved = new Set(data.events.map(e => key(e.ref)));
  const map = new Map(existing.map(row => [row.ref,row]));
  const imported = rows.map(raw => {
    only(raw, [...fields,'ref','date']);
    const row = normalizeEvent({...raw,type:'cost_center'}, data.baseCurrency);
    if (reserved.has(key(row.ref))) duplicate();
    checkCenterIdentity(existing,row);
    existing.push(row);
    map.set(row.ref,row);
    return row;
  });
  const batch = new Set(imported.map(row=>row.ref));
  for (const row of imported) {
    // A full directory export can include an entirely disabled branch.
    checkParent(map,row,row.disabled && batch.has(row.parentCenter) ? row : undefined);
  }
  return imported;
}

function linked(row,ref) {
  return row.center === ref || row.centerAllocation?.some(t => t.center === ref) ||
    row.lines?.some(line => linked(line,ref)) || row.postedCompanyAccounts?.depreciationCostCenter === ref;
}

function checkLinks(data, row, preserveHistory) {
  // Historical splits are immutable. They can still be read under a disabled
  // center, but a live allocation, default, branch or plan needs a new target.
  checkDefinitionRemoval(preserveHistory ? {...data,events:[]} : data, row);
  if ([...data.salesDrafts,...data.purchaseDrafts,...data.journalDrafts,...data.paymentDrafts]
      .some(d => linked(d.event ?? d,row.ref)))
    fail('المركز مرتبط بمسودة. عدّل المسودة أولًا.');
  if (!preserveHistory && data.events.some(e => linked(e,row.ref) || e.mergedInto === row.ref))
    fail('لا يمكن تحويل أو حذف مركز مرتبط بحركات أو مراكز مدمجة.');
}

export function checkCenterRemoval(data, row) {
  if (row.mergedInto || data.events.some(e => isCenter(e) && e.parentCenter === row.ref))
    fail('لا يمكن تعديل مركز مدمج أو حذف مجموعة لها فروع.');
  checkLinks(data,row,false);
}

// Keep the public reference stable when changing a number or label. Merging
// archives the source and re-parents its children, never rewriting vouchers.
export function centerChanges(data, body) {
  const {action,ref,version,values,target,targetVersion} = body;
  const map = new Map(data.events.filter(isCenter).map(row => [row.ref,row]));
  const row = map.get(txt(ref,'المرجع',80));
  if (!row || row.mergedInto || (row.centerVersion ?? 1) !== version) return null;
  const children = [...map.values()].filter(e => e.parentCenter === row.ref);
  const changes = [];
  function update(old,patch) {
    const {seq,author,created,voided,voidReason,...record} = old;
    const next = normalizeEvent({...record,...patch},data.baseCurrency);
    next.centerVersion = (old.centerVersion ?? 1) + 1;
    if (patch.mergedInto) next.mergedInto = patch.mergedInto;
    changes.push(next);
    return next;
  }
  if (action === 'merge') {
    only(body,['action','ref','version','target','targetVersion']);
    const into = map.get(target);
    if (!enabledCenter(into) || !!into.isGroup !== !!row.isGroup || row === into)
      fail('اختر مركزًا آخر نشطًا من النوع نفسه للدمج.');
    if ((into.centerVersion ?? 1) !== targetVersion) return null;
    checkLinks(data,row,true);
    for (let e = into; e; e = map.get(e.parentCenter)) if (e === row) cycle();
    for (const child of children) {
      if (child.date < into.date) parentError();
      update(child,{parentCenter:into.ref});
    }
    update(row,{disabled:true,mergedInto:into.ref,parentCenter:''});
    update(into,{});
  } else if (action === 'edit') {
    only(body,['action','ref','version','values']);
    only(values,fields);
    const next = update(row,values);
    if (next.name !== row.name || next.centerNumber !== row.centerNumber)
      checkCenterIdentity(data.events,next,row);
    checkParent(map,next,row);
    if (!!next.isGroup !== !!row.isGroup) checkCenterRemoval(data,row);
    if (next.disabled && !row.disabled) {
      if (children.some(enabledCenter)) fail('عطّل المراكز الفرعية النشطة أو انقلها أولًا.');
      checkLinks(data,row,true);
    }
  } else invalid();
  return changes;
}
