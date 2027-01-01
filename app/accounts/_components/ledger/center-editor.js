import { centerLabel, enabledCenter } from '../../../../public/center-options.js';
import { centerScope } from './cost-centers.js';
import { centerExport, centerImport, centerImportPayload } from './center-transfer.js';
import { shareDocument } from './share-document.js';

const records = state => state.setup.filter(r=>r.type==='cost_center' && !r.mergedInto);
const options = rows => rows.map(row=>[row.ref,centerLabel(row)]);
const company = state => state.professional?.find(r=>r.kind==='company')?.name || state.name;
const version = row => row.centerVersion ?? 1;

function editor(ctx,row,copy,parent='') {
  const {state,tr,tf,sf,df,defaultDate,formHTML,newRef,dialog,noteField}=ctx;
  const id=row?'acc-cc-edit':'acc-setup-cost_center';
  const scope=row?centerScope(state,row.ref):new Set();
  const groups=records(state).filter(c=>c.isGroup && !scope.has(c.ref) &&
    (enabledCenter(c) || c.ref===row?.parentCenter) && (!row || c.date<=row.date));
  const name=company(state);
  const fields=[tf('name',tr('اسم مركز التكلفة'),row?.name || copy?.name || ''),
    {...tf('centerNumber',tr('رقم مركز التكلفة'),row?.centerNumber || '',false),maxLength:50},
    {...sf('parentCenter',tr('المجموعة الرئيسية'),options(groups),row?.parentCenter || parent || copy?.parentCenter,false),emptyLabel:name}];
  if (!row) fields.push(sf('isGroup',tr('النوع'),[['no',tr('مركز تكلفة')],['yes',tr('مجموعة')]],copy?.isGroup?'yes':'no'),
    df('date',tr('تاريخ الحركة'),defaultDate('cost_center')),
    {...tf('ref',tr('المرجع'),newRef('cost_center')),maxLength:80},noteField(false));
  const help='<p class="caption">'+ctx.E(tr('تستقبل المجموعة مراكز فرعية، ويُسجّل القيد على مركز ترحيل.'))+'</p>';
  dialog(row?tr('تعديل مركز التكلفة'):tr('إضافة مركز تكلفة'),row?centerLabel(row):name,formHTML(id,fields,help));
  if (row) {
    const form=document.getElementById(id);
    Object.assign(form.dataset,{version:version(row),ref:row.ref});
    // Preserve the stored source when the user only moved a translated label.
    form.originalCenterName=row.name;
    form.center=row;
  }
}

export function open(ctx,id,ref) {
  const {tr,E,dialog,state,isOwner,url,formHTML,tf,sf}=ctx;
  const rows=records(state);
  if (id==='acc-cc-import') return centerImport(ctx);
  if (id==='acc-cc-export') return centerExport(ctx,rows);
  if (id==='acc-setup-cost_center') return editor(ctx,null,null,ref);
  const row=rows.find(c=>c.ref===ref);
  if (!row) return;
  if (id==='acc-cc-edit') return editor(ctx,row);
  if (id==='acc-cc-copy') return editor(ctx,null,row);
  if (id==='acc-cc-share') return shareDocument(ctx,tr('مركز تكلفة')+' · '+row.name,
    new URL(url('cost-centers',{ccRef:ref,...(row.disabled && {ccAll:'1'})}),location.href).href);
  let title,help,targets=[];
  const fields=[];
  if (id==='acc-cc-convert') {
    title=row.isGroup?tr('تحويل إلى مركز ترحيل'):tr('تحويل إلى مجموعة');
    help=tr('لا يمكن تحويل مجموعة لها فروع أو مركز مرتبط بحركات أو توزيعات.');
  } else if (id==='acc-cc-toggle') {
    title=row.disabled?tr('تفعيل'):tr('تعطيل');
    help=row.disabled?tr('سيظهر المركز مجددًا في خيارات الإدخال.'):
      tr('تظل الحركات السابقة في التقارير ويتوقف استخدام المركز في الحركات الجديدة.');
  } else if (id==='acc-cc-merge' && isOwner) {
    title=tr('دمج مراكز التكلفة');
    help=tr('تنتقل الفروع والأرصدة إلى المركز المختار مع حفظ المراجع الأصلية للسندات. لا يمكن التراجع عن الدمج.');
    const scope=centerScope(state,ref);
    targets=rows.filter(c=>enabledCenter(c) && !!c.isGroup===!!row.isGroup && !scope.has(c.ref));
    fields.push({...sf('target',tr('الدمج في'),options(targets),''),full:true});
  } else if (id==='acc-cc-delete' && isOwner) {
    title=tr('حذف مركز التكلفة');
    help=tr('يُحذف المركز غير المستخدم من الدليل ويُحفظ سبب الإلغاء في سجل التدقيق.');
    fields.push({...tf('reason',tr('سبب الإلغاء')),full:true,maxLength:500});
  } else return;
  dialog(title,centerLabel(row),formHTML(id,fields,'<p>'+E(help)+'</p>'));
  const form=document.getElementById(id);
  Object.assign(form.dataset,{version:version(row),ref,centers:JSON.stringify(targets.map(r=>[r.ref,version(r)]))});
  form.center=row;
  const submit=form.querySelector('[type=submit]');
  submit.textContent=title;
  if (targets.length || id==='acc-cc-delete') submit.className='btn danger';
}

export function payload(form,raw) {
  if (form.id==='acc-cc-import') return centerImportPayload(form);
  if (form.id==='acc-setup-cost_center')
    return ['event',{event:{...raw,type:'cost_center',isGroup:raw.isGroup==='yes'}}];
  const body={action:'edit',ref:form.dataset.ref,version:Number(form.dataset.version)};
  switch (form.id) {
    case 'acc-cc-edit':
      body.values={centerNumber:raw.centerNumber,parentCenter:raw.parentCenter,
        ...(raw.name!==form.originalCenterName && {name:raw.name})};
      break;
    case 'acc-cc-convert': body.values={isGroup:!form.center.isGroup}; break;
    case 'acc-cc-toggle': body.values={disabled:!form.center.disabled}; break;
    case 'acc-cc-merge':
      body.action='merge';
      body.target=raw.target;
      body.targetVersion=new Map(JSON.parse(form.dataset.centers)).get(raw.target);
      break;
    case 'acc-cc-delete':
      body.action='delete';
      body.reason=raw.reason;
      break;
  }
  return ['accounting/cost-center',body];
}
