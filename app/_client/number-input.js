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

const stepLabels = {
  ar: ['إنقاص القيمة', 'زيادة القيمة'],
  en: ['Decrease value', 'Increase value'],
  hi: ['मान घटाएँ', 'मान बढ़ाएँ'],
};

function addStepper(input) {
  if (input.parentElement?.classList.contains('number-stepper')) return;
  const doc = input.ownerDocument;
  const labels = stepLabels[doc.documentElement.lang] ?? stepLabels.ar;
  const field = input.getAttribute('aria-label') || input.labels?.[0]?.textContent.trim();
  const group = doc.createElement('span');
  group.className = 'number-stepper';
  input.before(group);
  // Some forms focus a freshly inserted field or restore an active draft.
  // Keep the original control, its listeners and its implicit label.
  const focused = doc.activeElement === input;
  if (focused && group.moveBefore) group.moveBefore(input, null);
  else {
    group.append(input);
    if (focused) input.focus({ preventScroll: true });
  }
  for (const [index, direction] of ['down', 'up'].entries()) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.step = direction;
    button.title = labels[index];
    button.setAttribute('aria-label', field ? labels[index] + ' · ' + field : labels[index]);
    if (input.id) button.setAttribute('aria-controls', input.id);
    // The spinbutton already supports both directions with the arrow keys.
    button.tabIndex = -1;
    group.append(button);
  }
}

function stepNumber(event) {
  const button = event.target.closest('.number-stepper > button[data-step]');
  if (!button) return;
  event.preventDefault();
  const input = button.parentElement.querySelector('input[type=number]');
  if (!input || input.matches(':disabled, [readonly], [hidden], [step="any" i]')) return;
  const previous = input.value;
  // Use the current step, min and max, including currency or unit changes.
  if (button.dataset.step === 'up') input.stepUp();
  else input.stepDown();
  if (input.value === previous) return;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function installNumberInput(root, signal) {
  const options = { capture: true, signal };
  root.addEventListener('beforeinput', insertNumber, options);
  root.addEventListener('paste', insertNumber, options);
  root.addEventListener('input', normalizeText, options);
  root.addEventListener('compositionend', normalizeText, options);
  // Only a focused number input can step on wheel. Let the browser scroll
  // the surrounding page, dialog or table normally, including on trackpads.
  root.addEventListener('wheel', ({ target, deltaY }) => {
    if (deltaY && target.type === 'number' && target === target.ownerDocument.activeElement) target.blur();
  }, { ...options, passive: true });
  root.addEventListener('click', stepNumber, { signal });

  if (!root.querySelectorAll) return;
  const selector = 'input[type=number]';
  root.querySelectorAll(selector).forEach(addStepper);
  const observer = new MutationObserver(changes => {
    for (const { addedNodes } of changes) for (const node of addedNodes) {
      if (node.nodeType !== 1 || !root.contains(node) || node.matches('.number-stepper')) continue;
      if (node.matches(selector)) addStepper(node);
      else node.querySelectorAll(selector).forEach(addStepper);
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}
