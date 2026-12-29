import {normalizeSearch} from './search-text.js';

// A bank reference can also be a transfer ID. Only old payment methods
// without an explicit choice need the name fallback.
export function isChequeMode(method) {
  if (!method || method.modeType==='cash') return false;
  if (typeof method.isCheque==='boolean') return method.isCheque;
  if (method.modeType==='cheque') return true;
  const name=normalizeSearch(method.name);
  if (/تحويل|حواله|\b(?:transfer|wire|utr|neft|rtgs)\b|ट्रांसफर/u.test(name)) return false;
  return /(?:^|[^\p{L}\p{M}])(?:(?:ال|ب|بال)?شيك(?:ات)?|cheques?|checks?|chq|चेक)(?:$|[^\p{L}\p{M}])/u.test(name);
}
