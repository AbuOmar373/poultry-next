// Apply these checks to new links only. Reports can still reference inactive centers.
export const enabledCenter = row => row?.type === 'cost_center' && !row.voided && !row.disabled && !row.mergedInto;
export const postingCenter = row => enabledCenter(row) && !row.isGroup;

export function centerLabel(row) {
  const number = row.centerNumber && row.centerNumber !== row.ref ? row.centerNumber + ' - ' : '';
  return number + row.name + ' · ' + row.ref;
}

export function postingCenterOptions(state) {
  return (state.setup ?? []).filter(postingCenter).map(row => [row.ref, centerLabel(row)]);
}
