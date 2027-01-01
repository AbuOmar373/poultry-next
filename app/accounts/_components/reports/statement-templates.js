// A dated template stores stable category codes. Resolve the current membership
// once per report and follow merge aliases without rewriting the source event.
export function statementTemplates(state) {
  const byCode=new Map();
  for (const row of state.professional ?? []) {
    if (row.kind!=='account-category' || row.disabled || row.deleted) continue;
    byCode.set(row.code,row);
    for (const alias of row.aliases ?? []) byCode.set(alias,row);
  }
  return (state.setup ?? []).filter(t=>t.type==='statement_template' && !t.disabled).map(template=>{
    if (!template.categories?.length) return template;
    const linked=new Set(template.categories.map(code=>byCode.get(code)));
    // Never render a partial statement if an expected link is missing.
    if (linked.has(undefined)) return {...template,accounts:[],unavailable:true};
    const accounts=new Set(template.accounts);
    for (const row of linked) for (const id of row.accounts) accounts.add(id);
    return {...template,accounts:[...accounts],linked:[...linked]};
  });
}
