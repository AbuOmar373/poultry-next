// The dashboard snapshot is shared by every farm page for the selected month.
export function loadFarmState(api, month, options, bankFrom, clearanceSummary=false, varianceQuery='') {
  return api('state?month=' + encodeURIComponent(month) + (bankFrom?'&bankFrom='+encodeURIComponent(bankFrom):'')+
    (clearanceSummary?'&clearanceSummary=1':'')+(varianceQuery?'&'+varianceQuery:''), options);
}
