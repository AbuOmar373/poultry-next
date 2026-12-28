import {createRegister} from './register.js';
import {automationActions,openAutomation} from '../_components/journals/automation.js';
import {journalColumns,journalRegister,journalPreferences} from '../_components/journals/register.js';
import {journalResults} from '../_components/journals/list.js';
import {journalEditor} from '../_components/journals/editor.js';
import {journalSettings,journalPrint,journalDetails,journalBatch,quickEntry} from '../_components/journals/details.js';

function clearParams({params}) {
  const clear = {account:'',status:'',period:'',book:'',center:''};
  for (const name of params.keys()) if (name.startsWith('dimension-')) clear[name] = '';
  return clear;
}

export function createJournals(ui,context,openAccounting) {
  return createRegister(ui,context,openAccounting,{
    prefix:'journals',scope:'journal',desk:'je-desk',path:'/accounts/journal-entry',
    preferences:journalPreferences,columnsFor:journalColumns,register:journalRegister,results:journalResults,
    emptyActions:['new','quick','settings',...automationActions],clearParams,
    resetAfter:form=>['acc-journal','acc-journals-quick','acc-journals-submit','acc-journals-cancel','acc-reverse'].includes(form.id),
    open(ctx,name,rows,ref) {
      if (automationActions.includes(name) || name==='pair') return openAutomation(ctx,name,ref,rows[0]);
      if (name==='settings') return journalSettings(ctx);
      if (name==='quick') return quickEntry(ctx);
      if (['new','draft','copy','amend'].includes(name)) return journalEditor(ctx,name,rows[0],ref);
      if (name==='open') return journalDetails(ctx,rows[0]);
      if (name==='print') return journalPrint(ctx,rows);
      return journalBatch(ctx,name,rows);
    },
  });
}
