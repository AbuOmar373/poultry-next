// Both short and non-calendar years use inclusive accounting months.
// Disabled years still define the range for historical reports.
export function fiscalYearAt(data, month) {
  return data.professional?.find(row =>
    row.kind === 'fiscal-year' && row.from <= month && month <= row.to);
}
