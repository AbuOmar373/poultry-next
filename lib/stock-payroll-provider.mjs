import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const label=s=>typeof s==='string' && !!s && s.trim()===s && s.length<=140 && !/[\p{Cc}\p{Cf}]/u.test(s);
const credential=s=>typeof s==='string' && /^[!-~]{8,1024}$/.test(s) && !s.includes(':');

// Only the deployment can select endpoints and supply secrets. Neither
// URL nor authorization data belongs in a state, audit or batch record.
export function payrollConnection(tenant,mode) {
  if (!tenant || mode!=='live') return;
  try {
    const settings=JSON.parse(process.env.FARM_PAYROLL_CONNECTIONS || '[]');
    if (!Array.isArray(settings)) return;
    const entries=settings.filter(entry=>entry?.mode===mode);
    const matches=entries.filter(entry=>entry.tenant===tenant);
    if (matches.length!==1) return;
    const [entry]=matches;
    const {provider,environment,company,apiKey,apiSecret,token,activityType}=entry;
    if (!['erpnext','json'].includes(provider) || !['test','production'].includes(environment) || !label(company)) return;
    const erp=provider==='erpnext';
    const url=new URL(entry.url);
    const local=erp && environment==='test' && url.origin==='http://127.0.0.1:8080';
    if (url.protocol!=='https:' && !local || url.username || url.password || url.search || url.hash ||
        erp && url.pathname!=='/') return;
    const secrets=erp?[apiKey,apiSecret]:[token];
    if (!secrets.every(credential) || secrets.some(s=>company.includes(s)) ||
        entries.some(e=>e!==entry && (erp?e.apiKey===apiKey:e.token===token))) return;
    const correctiveActivityType=entry.correctiveActivityType ?? activityType;
    if (erp && (!label(activityType) || !label(correctiveActivityType))) return;
    const details={provider,environment,company};
    // Pin the tenant, destination and activity mapping, allowing a password
    // rotation without redirecting a retry to a different payroll system.
    const destination=hash([tenant,mode,details,url.href,...(erp?[activityType,correctiveActivityType]:[])]);
    return {details,destination,secrets,url:erp?url.origin+'/api/resource/Timesheet':url.href,
      authorization:erp?'token '+apiKey+':'+apiSecret:'Bearer '+token,
      ...(erp && {activityType,correctiveActivityType})};
  } catch {
    return;
  }
}

function invalid() { throw Error('Invalid payroll response'); }

function reference(value,connection) {
  if (!label(value) || connection.secrets.some(secret=>value.includes(secret))) invalid();
  return value;
}

async function request(connection,deadline,{query='',key,body}={}) {
  const response=await globalThis.fetch(connection.url+query,{
    method:body?'POST':'GET',redirect:'error',
    signal:AbortSignal.any([deadline,AbortSignal.timeout(15000)]),
    headers:{Authorization:connection.authorization,Accept:'application/json',
      ...(body && {'Content-Type':'application/json','Idempotency-Key':key})},
    ...(body && {body:JSON.stringify(body)}),
  });
  if (![200,201].includes(response.status) || !response.body) {
    await response.body?.cancel();
    invalid();
  }
  const chunks=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.byteLength;
    if (size>4*1024*1024) invalid();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const frappeStamp=value=>value.replace('T',' ')+':00';

async function timesheet(connection,deadline,batch,employeeCode,lines) {
  const {company}=connection.details;
  const employee=lines[0].payrollId;
  const key=hash([batch.idempotencyKey,employeeCode]);
  // The unique Data field must exist on Timesheet. A successful POST
  // whose response was lost is recovered by the next lookup, not reposted.
  const query='?'+new URLSearchParams({
    fields:JSON.stringify(['name','employee','company','custom_poultry_batch','docstatus']),
    filters:JSON.stringify([['custom_poultry_batch','=',key]]),
    limit_page_length:'2',
  });
  const {data}=await request(connection,deadline,{query});
  if (!Array.isArray(data) || data.length>1) invalid();
  let document=data[0];
  if (!data.length) {
    const time_logs=lines.map(line=>({
      activity_type:line.corrective?connection.correctiveActivityType:connection.activityType,
      from_time:frappeStamp(line.start),to_time:frappeStamp(line.end),hours:line.minutes/60,
      description:[line.order,line.card,line.operation,line.station].join(' · '),is_billable:0,
    }));
    const body={doctype:'Timesheet',docstatus:0,naming_series:'TS-.YYYY.-',company,employee,custom_poultry_batch:key,
      title:'Poultry · '+batch.code+' · '+batch.month,time_logs};
    document=(await request(connection,deadline,{key,body})).data;
  }
  if (document?.employee!==employee || document.company!==company || document.custom_poultry_batch!==key ||
      ![0,1].includes(document.docstatus)) invalid();
  return {employeeCode,ref:reference(document.name,connection)};
}

// Preserve confirmed receipts across partial failures. Unconfirmed requests
// always retry with the same key, company, mapping and immutable snapshot.
export async function pushPayroll(connection,batch) {
  const receipts=[...batch.receipts];
  const deadline=AbortSignal.timeout(90000);
  try {
    if (batch.provider==='erpnext') {
      const confirmed=new Set(receipts.map(r=>r.employeeCode));
      for (const [employeeCode,lines] of Map.groupBy(batch.lines,line=>line.employeeCode)) {
        if (!confirmed.has(employeeCode)) receipts.push(await timesheet(connection,deadline,batch,employeeCode,lines));
      }
    } else {
      const {idempotencyKey,company,month}=batch;
      const lines=batch.lines.map(({payrollId,card,order,operation,station,start,end,minutes,corrective})=>
        ({employee:payrollId,card,order,operation,station,start,end,minutes,corrective}));
      const output=await request(connection,deadline,{key:idempotencyKey,body:{idempotencyKey,company,month,lines}});
      receipts.push({ref:reference(output?.reference,connection)});
    }
    return {status:'sent',receipts};
  } catch {
    // Never persist or return the provider response, request, or trace.
    return {status:'failed',receipts};
  }
}
