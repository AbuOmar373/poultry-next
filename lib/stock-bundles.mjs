import { bundleComponents, fail } from './engine.mjs';
import { checkMovementItem } from './items.mjs';
import { unitIndex } from './units.mjs';

const invalid = () => fail('راجع مكوّنات الحزمة ووحدة البيع والمستودع.');
const changed = () => fail('تغيّرت حزمة المنتجات. راجع مكوّناتها قبل الترحيل.');

// Used for new sales, audit corrections and returns. Replaying an earlier
// sale never consults the current recipe or the current status of its SKUs.
export function checkBundleComponents(line, date, data) {
  const lookup = unitIndex(data.units);
  for (const part of bundleComponents(line)) {
    // Component sales flags apply to selling loose items only. A part can
    // legitimately be consumed in a kit without being sold individually.
    const item = checkMovementItem({item:part.item,date},data);
    const unit = lookup(item.unit);
    if (!unit?.enabled || unit.code !== part.unit ||
        (item.linkedToFlock && ['eggs','manure'].includes(item.flockProduct))) invalid();
    if ((item.wholeUnit || unit.wholeUnit) && part.units % 1000)
      fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
  }
}

export function snapshotSaleBundles(event, raw, data) {
  if (event.lines && (raw.postedBundle !== undefined || raw.expectedBundleVersion !== undefined)) invalid();
  for (const [index,line] of (event.lines ?? [event]).entries()) {
    const input = raw.lines?.[index] ?? raw;
    if (input.postedBundle !== undefined) invalid();
    const record = line.item && data.professional.find(r=>r.kind==='stock-product' && r.code===line.item);
    if (input.expectedBundleVersion !== undefined &&
        (!record || !['string','number'].includes(typeof input.expectedBundleVersion) ||
         String(input.expectedBundleVersion)!==String(record.version))) changed();
    if (!record) continue;
    // Older farms may already have a report-only kit with a colliding SKU.
    // Keep their inventory item usable until the kit has a distinct code.
    if (data.items.some(item=>item.code===line.item)) {
      if (input.expectedBundleVersion !== undefined) invalid();
      continue;
    }
    if (record.disabled) changed();
    if (line.product!=='item' || line.flock || line.uom || input.packaging ||
        input.unitCode && input.unitCode!=='bundle' ||
        input.expectedFormula || input.expectedRatio ||
        input.expectedFactor!==undefined && String(input.expectedFactor)!=='1') invalid();
    line.postedBundle = {name:record.name, version:record.version,
      lines:record.lines.map(({item,qty,unit})=>({item,qty,unit}))};
    line.stockQty=line.qty;
    line.factor='1';
    checkBundleComponents(line,event.date,data);
  }
}
