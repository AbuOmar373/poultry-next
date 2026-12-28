export function ruleRequest(form,raw) {
  const {id,version,month,from}=form.dataset;
  const action=form.id.slice('acc-feed-rule-'.length);
  const body={version:Number(version),action,...(id && {id})};
  if (action==='save') {
    const {name,description,direction,min,max,kind}=raw;
    const checks=Array.from(form.querySelectorAll('[data-rule-check]'),line=>{
      const i=line.dataset.ruleCheck;
      return {check:raw['check'+i],value:raw['value'+i]?.trim()};
    });
    const rule={name,description,direction,min,max,checks,kind};
    if (kind==='payment') rule.partyRef=raw.partyRef;
    else if (kind==='transfer') rule.account=raw.toAccount;
    else if (raw.split==='multiple') {
      rule.lines=Array.from(form.querySelectorAll('[data-rule-line]'),line=>{
        const i=line.dataset.ruleLine;
        return {account:raw['account'+i],center:raw['center'+i],remark:raw['remark'+i],
          debit:raw['debit'+i]?.trim() || '',credit:raw['credit'+i]?.trim() || ''};
      });
    } else rule.account=raw.account;
    body.rule=rule;
  } else if (action==='preferences') {
    const {automatic,partyMatching,fuzzy}=form.elements;
    body.preferences={transferDays:Number(raw.transferDays),automatic:automatic.checked,
      partyMatching:partyMatching.checked,fuzzy:partyMatching.checked && fuzzy.checked};
  } else if (action==='move') body.priority=Number(raw.priority);
  else if (action==='run') Object.assign(body,{month,from});
  return ['accounting/bank-rules',body];
}
