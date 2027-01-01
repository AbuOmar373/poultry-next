import { fail } from './engine.mjs';
import { checkCenterSelection } from './center-guards.mjs';
import { invoiceOrganizationStore } from './sales-organization.mjs';

// Both payment and journal documents reserve the event ID while in draft.
// Each command executes in the existing farm transaction. Draft version
// conflicts must be detected before the first mutation of a batch.
export function entryCommands(type,deps,{editable,invalid,available,checkAmendment,cancel,post,weight,limit}) {
  const {masters,events,datasetKey,load,audit} = deps;
  const kind = type+'Draft', draftsKey = kind+'s';
  const organization = invoiceOrganizationStore(type,deps);
  const key = (mode,code) => ({...datasetKey(mode),kind,code});
  const duplicate = ref => fail('رقم المستند مستخدم مسبقًا: {ref}',{ref});
  return async function save(mode,body,actor,language,snapshot) {
    const {action,drafts} = body ?? {};
    if (!['save','submit','delete','cancel','organize'].includes(action)) invalid();
    // A server-generated batch of new drafts shares the locked farm snapshot.
    const data = snapshot ?? await load(mode);
    if (action === 'organize') return organization.save(mode,body,actor,available(data));
    if (action === 'cancel') return cancel(mode,data,body,actor,language);
    const bulk = drafts !== undefined;
    if (bulk && (action === 'save' || body.event !== undefined || body.originalRef !== undefined ||
        body.version !== undefined || !Array.isArray(drafts) || !drafts.length || drafts.length > 50)) invalid();
    const work = [];
    const selected = new Set();
    // Check all optimistic versions before writing. A normal conflict response
    // commits the transaction; only a thrown validation error rolls it back.
    for (const request of bulk ? drafts : [body]) {
      const {originalRef,version} = request ?? {};
      const fresh = originalRef === undefined;
      if (!Number.isSafeInteger(version) || (fresh && (bulk || version || !body.event || action === 'delete'))) invalid();
      if (!fresh && (typeof originalRef !== 'string' || !originalRef || selected.has(originalRef))) invalid();
      selected.add(originalRef);
      const old = fresh ? null : data[draftsKey].find(d => d.ref === originalRef);
      if (!fresh && (!old || old.version !== version)) return null;
      work.push(old);
    }
    if (bulk && action === 'submit' && work.reduce((sum,d) => sum+weight(d),0) > limit) invalid();
    const results = [];
    for (const old of work) {
      if (action === 'delete') {
        await masters.delete(key(mode,old.ref));
        await organization.move(mode,old.ref);
        await audit(mode,'master',actor,kind+' '+old.ref+' · حذف');
        results.push({ref:old.ref,removed:true});
        continue;
      }
      const event = editable(body.event ?? old);
      const {ref} = event;
      if (old && old.amendedFrom !== event.amendedFrom) invalid();
      if (action === 'save') {
        checkCenterSelection(data.events,event);
        const reserved = [...data.paymentDrafts,...data.journalDrafts,...data.salesDrafts,...data.purchaseDrafts];
        if (reserved.some(d => d !== old && d.ref === ref) || await events.existsBy({...datasetKey(mode),ref})) duplicate(ref);
        await checkAmendment(mode,data,event,old);
        const {time,id} = await audit(mode,'master',actor,kind+' '+ref+(old ? ' · تعديل' : ''));
        const draft = {...event,author:old?.author ?? actor,version:Number(id),modified:time,modifiedBy:actor,language};
        if (old) {
          await masters.delete(key(mode,old.ref));
          await organization.move(mode,old.ref,ref);
        }
        await masters.insert({...key(mode,ref),payload:JSON.stringify(draft)});
        return draft;
      }
      // Refresh the reservation cache after releasing the draft. A later
      // failure, including the advance leg, restores it in this transaction.
      if (old) await masters.delete(key(mode,old.ref));
      const result = await post(mode,old ? await load(mode) : data,event,old,actor,body.event ? language : old.language);
      if (old) await organization.move(mode,old.ref,ref);
      results.push(result);
    }
    return bulk ? {count:results.length,refs:results.map(r => r.ref)} : results[0];
  };
}
