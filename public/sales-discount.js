// Both the editor and the posting engine discount the unit price first.
// Tax grouping and foreign-currency rounding then use that four-place rate.
function scaled(value, digits) {
  if (typeof value!=='string' || value.length>30 || !/^\d+(?:\.\d+)?$/.test(value)) return;
  const [whole,fraction=''] = value.split('.');
  if (fraction.length<=digits) return BigInt(whole+fraction.padEnd(digits,'0'));
}

export function discountedRate(listRate, discountRate) {
  const list = scaled(listRate,4);
  const percent = scaled(discountRate,2);
  if (list===undefined || percent===undefined || list>1000000000000n || percent>10000n) return;
  const rate = (list*(10000n-percent)+5000n)/10000n;
  const digits = String(rate).padStart(5,'0');
  return (digits.slice(0,-4)+'.'+digits.slice(-4)).replace(/\.?0+$/,'');
}
