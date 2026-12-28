// Same selection, keyboard controls, compact cards and print markup across accounting registers.
export function registerContent(ctx,report,{s,scope,prefix,labels,sort,states,value,rowActions,total}) {
  function choice(ctx,row) {
    const {E,tr} = ctx;
    const liked = s.stars.includes(row.ref);
    return '<input type="checkbox" data-'+scope+'-pick="'+E(row.ref)+'" aria-label="'+E(tr('تحديد')+' '+row.ref)+'"'+
      (s.selection.has(row.ref)?' checked':'')+'>'+
      '<button type="button" class="si-star" data-action="acc-'+prefix+'-star" data-value="'+E(row.ref)+
      '" aria-pressed="'+liked+'" aria-label="'+E(tr('المفضلة')+' '+row.ref)+'">'+(liked?'★':'☆')+'</button>';
  }

  function resultTable(ctx,report) {
    const {tr,E,I} = ctx;
    const keys = s.view==='report' ? Object.keys(labels) : s.columns;
    const all = report.visible.every(row=>s.selection.has(row.ref));
    const headers = keys.map(key=>{
      const active = s.sort===key;
      return '<th scope="col"'+(active?' aria-sort="'+(s.desc?'descending':'ascending')+'"':'')+'>'+
        (sort[key] ? '<button type="button" class="si-sort" data-action="acc-'+prefix+'-sort" data-value="'+key+'">'+
        E(labels[key])+(active?I(s.desc?'sortDown':'sortUp'):'')+'</button>' : E(labels[key]))+'</th>';
    });
    return '<div class="table-wrap si-wrap"><table class="compact"><thead><tr><th><input type="checkbox" data-'+scope+'-all'+
      (all?' checked':'')+' aria-label="'+E(tr('تحديد الكل'))+'"></th>'+headers.join('')+'<th>'+E(tr('الإجراءات'))+
      '</th></tr></thead><tbody>'+report.visible.map(row=>'<tr data-'+scope+'-ref="'+E(row.ref)+'"'+
        (s.selection.has(row.ref)?' class="si-checked"':'')+'><td>'+choice(ctx,row)+'</td>'+
        keys.map(key=>'<td data-col="'+key+'" data-title="'+E(labels[key])+'">'+value(ctx,row,key)+'</td>').join('')+
        '<td class="si-row-actions">'+rowActions(ctx,row)+'</td></tr>').join('')+'</tbody></table></div>';
  }

  function board(ctx,report) {
    const {tr,E} = ctx;
    const groups = new Map();
    for (const r of report.visible) {
      if (!groups.has(r.badge)) groups.set(r.badge,[]);
      groups.get(r.badge).push(r);
    }
    return '<div class="si-board">'+[...groups].map(([status,items])=>'<section><h3>'+E(states[status])+
      ' · '+items.length+'</h3>'+items.map(r=>'<article data-'+scope+'-ref="'+E(r.ref)+'"><div>'+choice(ctx,r)+
        value(ctx,r,'ref')+'</div>'+value(ctx,r,'party')+'<p>'+E(r.date)+'</p>'+value(ctx,r,total)+
        '<div class="si-row-actions">'+rowActions(ctx,r)+'</div></article>').join('')+'</section>').join('')+'</div>';
  }

  return s.view==='board' ? board(ctx,report) : resultTable(ctx,report);
}
