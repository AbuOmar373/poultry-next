import { latinDigits } from '../../public/digits.js';

// These identifiers can contain letters, leading zeros or punctuation.
// Keep their text keyboards and normalize digits only.
const identifiers = new Set([
  'accountNumber', 'iban', 'phone', 'contactPhone', 'barcode',
  'ref', 'reference', 'referenceNo', 'billNo', 'supplierBill', 'purchaseOrder', 'customerOrder',
  'registration', 'taxId', 'supplierTaxId', 'ageingRange', 'arRanges',
  'sellervat', 'sellercrn', 'sellerbuilding', 'sellerpostalCode',
  'buyervat', 'buyercrn', 'buyerbuilding', 'buyerpostalCode',
]);

const directionMarks = /[\u061c\u200e\u200f]/gu;
export function numericText(text) {
  const value = latinDigits(text).replaceAll('٫', '.').replaceAll('−', '-').replace(directionMarks, '');
  // Only remove thousands separators from complete, correctly grouped values.
  return /^[+-]?\d{1,3}(?:٬\d{3})+(?:\.\d*)?$/.test(value) ? value.replaceAll('٬', '') : value;
}

function insertNumber(event) {
  const input = event.target;
  if (input.type !== 'number' || input.readOnly || input.disabled || event.defaultPrevented ||
      !event.cancelable || event.isComposing) return;
  const text = event.type === 'paste' ? event.clipboardData?.getData('text/plain') : event.data;
  if (!text) return;
  const value = numericText(text);
  if (value === text) return;
  // Browsers filter non-ASCII digits before firing input on number controls.
  // These controls expose no selection range. Native insertion preserves the
  // caret, undo history, partial decimals and the usual input/change events.
  const doc = input.ownerDocument;
  if (doc.activeElement !== input || !doc.execCommand) return;
  event.preventDefault();
  const token = value.trim();
  if (token && /^[+-]?\d*\.?\d*(?:[eE][+-]?\d*)?$/.test(token))
    doc.execCommand('insertText', false, token);
}

function normalizeText(event) {
  const input = event.target;
  if (input.tagName !== 'INPUT' || !['text', 'tel'].includes(input.type) ||
      input.readOnly || input.disabled || event.isComposing) return;
  const decimal = input.inputMode === 'decimal' || input.id === 'calculator-quantity' || input.id === 'conversion-value';
  if (!decimal && input.type !== 'tel' && !['numeric', 'tel'].includes(input.inputMode) &&
      !identifiers.has(input.name) && !input.matches(
        '#acc-account [name=code], #acc-coa-rename [name=code], #linked-master-form [name=number], [data-cp-account] input',
      )) return;
  const previous = input.value;
  const value = decimal ? numericText(previous) : latinDigits(previous);
  if (value === previous) return;
  const { selectionStart, selectionEnd, selectionDirection } = input;
  const position = index => {
    if (value.length === previous.length) return index;
    const prefix = previous.slice(0, index).replace(directionMarks, '');
    return value.includes('٬') ? prefix.length : prefix.replaceAll('٬', '').length;
  };
  input.value = value;
  input.setSelectionRange(position(selectionStart), position(selectionEnd), selectionDirection);
}

export function installNumberInput(root, signal) {
  const options = { capture: true, signal };
  root.addEventListener('beforeinput', insertNumber, options);
  root.addEventListener('paste', insertNumber, options);
  root.addEventListener('input', normalizeText, options);
  root.addEventListener('compositionend', normalizeText, options);
}
