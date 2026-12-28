export function statementBooks(state,gl,flags,interactive=true) {
  const options=[];
  const defaultBook=state.professional?.find(r=>r.kind==='dimension' && r.code==='book' && !r.disabled)?.defaultRef;
  const hasBooks=state.setup?.some(row=>row.type==='finance_book');
  if (!interactive || flags.has('allBooks') || flags.has('onlyBook') && gl.book) options.push('allBooks');
  else if (hasBooks && !flags.has('noDefault') && (defaultBook || gl.book)) options.push('defaultBook');
  else {
    options.push('allBooks');
    if (hasBooks) options.push('commonBook');
  }
  return {options,hasBooks};
}
