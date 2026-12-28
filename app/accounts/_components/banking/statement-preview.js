import {columnFields,inferFormats,inferHeader,inferMapping,statementPreview,stagedMovement} from './statement-import.js';
import {readStatementFile,StatementFileError} from './statement-files.js';
import {mountRegion} from './statement-region.js';

// A saved mapping holds column positions and formats, never transaction
// data. Only restore it for this profile, account and exact column sequence.
async function preferenceKey({tenant,sessionKey,state},account,header) {
  if (!tenant || !sessionKey?.username || !header || !globalThis.crypto?.subtle) return '';
  const fields=[tenant,sessionKey.username,state.mode,account.key,account.currency,header];
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(fields)));
  return 'bayyad.statement.'+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export function mountStatementPreview(ctx,form,{current,from,to,existing,accept,update}) {
  const {tr,E,F}=ctx;
  const file=form.querySelector('#local-bank-file');
  const root=form.querySelector('[data-statement-preview]');
  const error=form.querySelector('.form-error');
  const password=form.querySelector('[data-import-password]');
  const saved=form.querySelector('[data-import-saved-password]');
  const savedOption=form.querySelector('[data-saved-password-option]');
  const profile=c=>c && ctx.state.bankDirectory?.accounts?.find(a=>a.isCompanyAccount && !a.disabled &&
    a.hasStatementPassword && (c.fxAccount?c.fxAccount===a.fxAccount:!a.fxAccount && c.cashAccount===a.cashAccount));
  function resetPassword() {
    password.value='';
    password.disabled=saved.checked=false;
    savedOption.hidden=!profile(current());
  }
  saved.onchange=()=>{
    password.value='';
    password.disabled=saved.checked;
  };
  resetPassword();
  const names={'':tr('تجاهل'),date:tr('التاريخ'),reference:tr('مرجع كشف البنك'),description:tr('البيان'),
    amount:tr('المبلغ'),withdrawal:tr('سحب'),deposit:tr('إيداع'),direction:tr('مدين / دائن'),
    balance:tr('الرصيد'),currency:tr('العملة')};
  const select=(attr,title,choices,value)=>'<label class="field"><span>'+E(title)+'</span>'+
    '<select class="select-top" '+attr+'>'+choices.map(([id,text])=>
      '<option value="'+E(id)+'"'+(value===id?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const button=(attr,title,style='')=>'<button type="button" class="btn small '+style+'" '+attr+'>'+E(title)+'</button>';
  let session;
  function close() {
    session=null;
    resetPassword();
    root.replaceChildren();
    root.hidden=true;
    update();
  }
  function show(tables,c) {
    let tab=0, header, rows, map, storageKey, dateFormat, decimal;
    function refresh() {
      const result=root.querySelector('[data-import-result]');
      const options={header,map,dateFormat,decimal,account:c,from:from(c),to,existing:existing(c)};
      let items;
      try { items=statementPreview(rows,options,tr); }
      catch(err) { result.textContent=err.message; return; }
      const money=n=>n==null?'':F(n/10**c.precision,c.precision);
      const available=items.filter(item=>!item.error);
      const checked=new Set(available.slice(0,100));
      const columns=[tr('التاريخ'),tr('مرجع كشف البنك'),tr('البيان'),tr('قبض'),tr('دفع')];
      if (map.includes('balance')) columns.push(tr('الرصيد'));
      columns.push(tr('الحالة'));
      result.innerHTML='<div class="table-wrap"><table class="compact"><thead><tr><th><input type="checkbox" data-import-all aria-label="'+
        E(tr('تحديد الكل'))+'"></th>'+columns.map(s=>'<th>'+E(s)+'</th>').join('')+'</tr></thead><tbody>'+
        items.map((item,i)=>{
          const values=[item.date,item.reference,item.memo,item.amount>0?money(item.amount):'',item.amount<0?money(-item.amount):''];
          if (map.includes('balance')) values.push(money(item.balance));
          return '<tr><td><input type="checkbox" data-import-pick="'+i+'" aria-label="'+E(tr('السطر')+' '+(item.index+1))+'"'+
            (item.error?' disabled':checked.has(item)?' checked':'')+'></td>'+
            values.map(s=>'<td>'+E(s)+'</td>').join('')+'<td class="bad">'+E(item.error || '')+'</td></tr>';
        }).join('')+'</tbody></table></div>'+
        '<div class="acc-line-totals" data-import-totals role="status"></div>'+
        button('data-import-apply',tr('إضافة المحدد للمراجعة'),'primary');
      const all=result.querySelector('[data-import-all]');
      const apply=result.querySelector('[data-import-apply]');
      const totals=result.querySelector('[data-import-totals]');
      function count() {
        all.disabled=!available.length;
        all.indeterminate=checked.size>0 && checked.size!==available.length;
        all.checked=!!checked.size && checked.size===available.length;
        const dates=[...checked].map(r=>r.date).sort();
        const sum=incoming=>[...checked].reduce((n,r)=>(r.amount>0)===incoming?n+Math.abs(r.amount):n,0);
        const incoming=sum(true),outgoing=sum(false);
        const tooLarge=![incoming,outgoing].every(Number.isSafeInteger);
        apply.disabled=tooLarge || !checked.size || checked.size>100;
        totals.textContent=tooLarge?tr('تجاوز مجموع الأرصدة دقة الحساب.'):
          [tr('الحركات')+' '+checked.size+' / '+items.length,
            dates.length && dates[0]+' – '+dates.at(-1),tr('قبض')+' '+money(incoming)+' '+c.currency,
            tr('دفع')+' '+money(outgoing)+' '+c.currency,checked.size>100?tr('اختر من حركة واحدة إلى 100 حركة للمطابقة.'):''].filter(Boolean).join(' · ');
      }
      result.onchange=e=>{
        const field=e.target;
        if (field===all) {
          for (const input of result.querySelectorAll('[data-import-pick]:enabled')) input.checked=all.checked;
          checked.clear();
          if (all.checked) for (const item of available) checked.add(item);
        } else if (field.hasAttribute('data-import-pick')) {
          const item=items[field.dataset.importPick];
          if (!item.error) checked[field.checked?'add':'delete'](item);
        }
        count();
      };
      apply.onclick=()=>{
        if (!form.isConnected || c!==current() || apply.disabled) return;
        const staged=items.filter(item=>checked.has(item)).map(item=>stagedMovement(item,c.precision));
        if (!accept(staged)) return;
        if (storageKey) {
          try {
            if (root.querySelector('[data-import-save]').checked)
              localStorage.setItem(storageKey,JSON.stringify({map,dateFormat,decimal}));
            else localStorage.removeItem(storageKey);
          } catch { /* Storage may be unavailable in private browsing. */ }
        }
        close();
        root.closest('details').open=false;
      };
      count();
    }
    function render(saved) {
      const optionRows=rows.map((row,i)=>[i,(i+1)+' · '+row.filter(Boolean).join(' / ').slice(0,80)]);
      const choices=[[-1,tr('دون عناوين')],...optionRows];
      const columnOptions=Object.entries(names);
      root.innerHTML='<div class="actions"><strong>'+E(tr('معاينة الكشف')+' · '+c.currency)+'</strong>'+
        button('data-import-dismiss',tr('إلغاء'))+'</div><div class="bank-map">'+
        (tables.length>1?select('data-import-tab',tr('الجدول'),tables.map((t,i)=>[i,t.name]),tab):'')+
        select('data-import-header',tr('صف العناوين'),choices,header)+
        select('data-import-format',tr('تنسيق التاريخ'),[['dmy','DD/MM/YYYY · YYYY-MM-DD'],['mdy','MM/DD/YYYY · YYYY-MM-DD']],dateFormat)+
        select('data-import-decimal',tr('تنسيق المبلغ'),[['.','1,234.56 · ١٬٢٣٤٫٥٦'],[',','1.234,56']],decimal)+'</div>'+
        '<div class="bank-map">'+map.map((value,i)=>select('data-import-column="'+i+'"',
          (i+1)+' · '+(rows[header]?.[i] || rows[header+1]?.[i] || '—').slice(0,64),columnOptions,value)).join('')+'</div>'+
        (storageKey?'<label class="checkbox-row"><input type="checkbox" data-import-save'+(saved?' checked':'')+'>'+
          E(tr('تذكّر ربط الأعمدة لهذا الحساب على الجهاز'))+'</label>':'')+
        '<div data-bank-region></div><details><summary>'+E(tr('بيانات الملف'))+'</summary><div class="table-wrap"><table class="compact"><tbody>'+
        rows.map((row,i)=>'<tr><th>'+(i+1)+'</th>'+row.map(cell=>'<td>'+E(cell)+'</td>').join('')+'</tr>').join('')+
        '</tbody></table></div></details><div data-import-result></div>';
      root.querySelector('[data-import-dismiss]').onclick=close;
      if (tables[tab].page) mountRegion(root.querySelector('[data-bank-region]'),tables[tab],ctx,(selected,region)=>{
        Object.assign(tables[tab],{rows:selected,region});
        if (tables.length>1) tables[0].rows=tables.slice(1).flatMap(table=>table.rows);
        configure(tab);
      });
      root.querySelector('[data-import-header]').onchange=e=>configure(tab,Number(e.target.value));
      const picker=root.querySelector('[data-import-tab]');
      if (picker) picker.onchange=e=>configure(Number(e.target.value));
      root.querySelector('[data-import-format]').onchange=e=>{dateFormat=e.target.value;refresh();};
      root.querySelector('[data-import-decimal]').onchange=e=>{decimal=e.target.value;refresh();};
      for (const field of root.querySelectorAll('[data-import-column]')) field.onchange=()=>{
        const index=Number(field.dataset.importColumn);
        const previous=map.indexOf(field.value);
        if (field.value && previous!==-1 && previous!==index) {
          map[previous]='';
          root.querySelector('[data-import-column="'+previous+'"]').value='';
        }
        map[index]=field.value;
        refresh();
      };
      refresh();
    }
    async function configure(index,rowIndex) {
      const active=session={};
      tab=index;
      rows=tables[tab].rows;
      header=rowIndex ?? inferHeader(rows);
      const width=header<0?Math.max(...rows.map(row=>row.length)):rows[header].length;
      map=header<0?Array(width).fill(''):inferMapping(rows[header]);
      if (header===-1 && width===3) map=['date','reference','amount'];
      ({dateFormat,decimal}=inferFormats(rows.slice(header+1),map));
      const key=await preferenceKey(ctx,c,rows[header]);
      if (active!==session || !form.isConnected || current()!==c) return;
      storageKey=key;
      let pref;
      if (key) try { pref=JSON.parse(localStorage.getItem(key)); } catch { /* fallback to detected columns */ }
      const saved=Array.isArray(pref?.map) && pref.map.length===width &&
        pref.map.every(k=>k==='' || columnFields.includes(k)) &&
        ['mdy','dmy'].includes(pref.dateFormat) && [',','.'].includes(pref.decimal);
      if (saved) ({map,dateFormat,decimal}=pref);
      render(saved);
    }
    return configure(0);
  }
  file.onchange=async()=>{
    const upload=file.files[0],c=current();
    if (!upload || !c) return;
    const job=session={};
    file.disabled=true;
    root.hidden=false;
    root.textContent=tr('جارٍ قراءة الكشف…');
    error.textContent='';
    update();
    try {
      // Fetch only on an actual password challenge for the selected account.
      // Never place the saved password into the DOM, draft or mapping cache.
      const account=saved.checked && /\.pdf$/i.test(upload.name) && profile(c);
      const active=()=>form.isConnected && current()===c && session===job && (!ctx.isCurrent || ctx.isCurrent());
      let tables;
      try {
        tables=await readStatementFile(upload,tr,password.value);
      } catch (err) {
        if (!account || err.name!=='PasswordException' || !active() || !saved.checked) throw err;
        const query=new URLSearchParams({ref:account.ref,version:String(account.version)});
        const result=await ctx.api('accounting/bank-account-password?'+query)
          .catch(()=>{ throw new StatementFileError(tr('تعذّر استرجاع كلمة مرور الكشف. حدّث الحساب أو أدخلها يدويًا.')); });
        if (!active() || !saved.checked) throw err;
        tables=await readStatementFile(upload,tr,result.statementPassword);
      }
      if (!form.isConnected || current()!==c || session!==job) return;
      await show(tables,c);
    } catch(err) {
      if (form.isConnected && current()===c && job===session) {
        close();
        error.textContent=err.name==='PasswordException'?tr('راجع كلمة مرور PDF وأعد اختيار الملف.'):
          err instanceof StatementFileError ? err.message : tr('تعذّرت قراءة جدول الكشف. راجع نوع الملف وتنسيقه.');
      }
    } finally {
      resetPassword();
      file.disabled=false;
      file.value='';
      update();
    }
  };
  return close;
}
