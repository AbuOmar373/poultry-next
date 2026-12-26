// The dashboard snapshot is shared by every farm page for the selected month.
export function loadFarmState(api, month, options) {
  return api('state?month=' + encodeURIComponent(month), options);
}
