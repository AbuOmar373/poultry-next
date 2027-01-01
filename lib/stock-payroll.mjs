import {randomUUID} from 'node:crypto';
import {code,fail,monthEnd,txt} from './engine.mjs';
import {payrollPreview} from '../public/stock-payroll.js';
import {payrollConnection,pushPayroll} from './stock-payroll-provider.mjs';

const kind='stock-payroll';
const find=(records,id)=>records.find(row=>row.kind===kind && row.code===id);
const invalid=()=>fail('راجع حالة دفعة الرواتب وأكّد العملية المطلوبة.');
const unavailable=()=>fail('راجع إعدادات ربط الرواتب وبيئة التشغيل لهذه المزرعة.');
const retryDelay=180000;

function snapshot(id,body,records,connection) {
  const {month}=body;
  monthEnd(month);
  const employee=body.employee===undefined || body.employee===''?'':code(body.employee);
  const provider=connection?.details.provider ?? 'csv';
  if (body.provider!==provider) unavailable();
  // Recalculate under the tenant lock. No rates, times, employee IDs or
  // receipts from the client can enter the payroll record.
  const {lines}=payrollPreview(records,month,employee);
  if (!lines.length) fail('لا توجد ساعات عمل مكتملة وغير محجوزة للرواتب ضمن الاختيار.');
  if (connection && lines.some(line=>!line.payrollId))
    fail('أدخل معرّف الرواتب لكل موظف مشمول بالدفعة قبل الإرسال الخارجي.');
  const totalMinutes=lines.reduce((sum,line)=>sum+line.minutes,0);
  return {kind,code:id,version:0,date:month+'-01',month,employee,status:'prepared',lines,totalMinutes,
    provider,receipts:[],...(connection && {...connection.details,destination:connection.destination,
      idempotencyKey:randomUUID()})};
}

export function stockPayrollStore({tenant,load,masters,datasetKey,audit,editedScopes,sessionRole}) {
  const authorize=()=>{
    if (!['owner','accountant'].includes(sessionRole)) fail('ليست لديك صلاحية لهذه العملية');
  };
  function status(mode) {
    authorize();
    return payrollConnection(tenant,mode)?.details ?? {provider:'csv'};
  }
  async function save(mode,row,actor) {
    const record={...row,version:row.version+1,updatedBy:actor,updatedAt:new Date().toISOString()};
    const key=kind+':'+row.code;
    await masters.upsert({...datasetKey(mode),kind:'professional',code:key,payload:JSON.stringify(record)},
      ['tenant_id','mode','kind','code']);
    await audit(mode,'master',actor,[key,record.status,record.version].join(' · '));
    editedScopes.add(mode);
    return record;
  }
  async function request(mode,body,actor) {
    authorize();
    if (!body || typeof body!=='object' || Array.isArray(body)) invalid();
    const {action,version}=body;
    const id=code(body.code);
    if (!Number.isSafeInteger(version) || version<0) invalid();
    const {professional}=await load(mode);
    const row=find(professional,id);
    if ((row?.version ?? 0)!==version) return null;
    if (action==='prepare' && !row)
      return save(mode,snapshot(id,body,professional,payrollConnection(tenant,mode)),actor);
    if (!row || body.confirm!==true) invalid();
    if (row.status==='prepared') {
      if (action==='cancel')
        return save(mode,{...row,status:'cancelled',reason:txt(body.reason,'السبب',500)},actor);
      if (action==='export') return save(mode,{...row,status:'exported'},actor);
    }
    // Once an external attempt begins, even a timeout may mean delivery.
    // Permit only a retry of the same batch, never release or re-export it.
    const stale=row.status==='sending' && Date.now()-Date.parse(row.updatedAt)>=retryDelay;
    if (action!=='send' || !stale && !['prepared','failed'].includes(row.status)) invalid();
    const connection=payrollConnection(tenant,mode);
    if (!connection || row.destination!==connection.destination || row.provider!==connection.details.provider)
      unavailable();
    const base=await save(mode,{...row,status:'sending',attempts:(row.attempts ?? 0)+1},actor);
    // Reserve before commit. Network I/O is outside the writer transaction.
    // Resume authenticates the same tenant and finance role once more.
    return async resume=>{
      const result=await pushPayroll(connection,base);
      return resume((store,user)=>store.payroll.finish(mode,base,result,user.username));
    };
  }
  async function finish(mode,base,result,actor) {
    authorize();
    const {professional}=await load(mode);
    const row=find(professional,base.code);
    if (row?.status!=='sending' || row.version!==base.version || row.idempotencyKey!==base.idempotencyKey)
      fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
    return save(mode,{...row,status:result.status,receipts:result.receipts},actor);
  }
  return {status,request,finish};
}
