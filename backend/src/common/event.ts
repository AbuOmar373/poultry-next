import { fail } from '../../../lib/engine.mjs';
import type { FarmContext } from './context.js';
import { allowedTypes, finance, requireRole } from './permissions.js';

export abstract class EventDto {
  tracking?: Array<{ item?: string; batch?: string; qty?: string | number; serials?: string | string[] }>;
  date!: string;
  ref!: string;
  note?: string;
  center?: string;
  book?: string;
  project?: string;
  dimensions?: Record<string, string>;
  termRef?: string;
  taxTemplate?: string;
  itemTaxTemplate?: string;
  itemTaxRevision?: string;
  paymentMode?: string;
  journalTemplate?: string;
  noticeType?: string;
}

const financialFields = [
  'center', 'book', 'project', 'termRef', 'taxTemplate', 'itemTaxTemplate', 'itemTaxRevision', 'paymentMode', 'journalTemplate', 'noticeType',
  'amendedFrom', 'listRate', 'discountRate', 'purchaseOrder', 'supplierBill', 'billDate',
  'billingAddress', 'shippingAddress', 'contactName', 'contactPhone', 'terms', 'branch',
  'customerGroup', 'supplierGroup', 'taxCategory', 'useForShoppingCart', 'taxRevision', 'taxRule', 'withholdingCategory', 'withholdingGroup',
  'billingCity', 'billingCounty', 'billingState', 'billingZipcode', 'billingCountry',
  'shippingCity', 'shippingCounty', 'shippingState', 'shippingZipcode', 'shippingCountry',
  'invoiceRateRef', 'settlementRateRef', 'paymentRateRef', 'fxAccount', 'lines', 'partyRef',
] as const;

// Both HTTP contracts enter the same permission check and tenant transaction.
// saveEvent normalizes the raw amounts once, then replays and checks the ledger.
export async function saveEvent(ctx: FarmContext, type: string, dto: EventDto) {
  requireRole(allowedTypes(ctx.u).includes(type));
  if ('type' in dto && dto.type !== type) fail('نوع حركة غير مدعوم');
  if (financialFields.some(key => Reflect.get(dto, key))) requireRole(finance(ctx.u));
  if (dto.dimensions !== undefined && type !== 'purchase') requireRole(finance(ctx.u));
  const result = await ctx.store.saveEvent(ctx.mode, { ...dto, type }, ctx.u.username, ctx.lang);
  return ctx.json(result, 201);
}
