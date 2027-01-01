import { EventDto } from '../../../common/event.js';

export class StockDocumentDto {
  kind!: `stock-${string}`;
  code!: string;
  version!: number;
  values!: Record<string, unknown>;
}

type CarrierAddress = Record<'name' | 'street1' | 'city' | 'country' | 'phone', string> &
  Partial<Record<'street2' | 'state' | 'zip' | 'email', string>>;

type CarrierParcel = Record<'length' | 'width' | 'height' | 'weight', string | number> & {
  customs?: Record<string, unknown>;
};

export class CarrierSettingsDto {
  version!: number;
  provider!: 'easypost';
  action!: 'save' | 'test' | 'disable';
  environment?: 'test' | 'production';
  apiKey?: string;
  autoTracking?: boolean;
  from?: CarrierAddress;
  confirm?: boolean;
}

export class RoutePlanDto {
  code!: string;
  version!: number;
  action!: 'preview' | 'save';
  source!: 'local' | 'road';
  route!: Record<string, unknown>;
  previewId?: string;
}

export class ShipmentNoticeDto {
  kind!: 'stock-shipment' | 'stock-trip';
  code!: string;
  version!: number;
  action!: 'preview' | 'send' | 'recipient';
  email?: string;
  recipients?: string[];
  confirm?: boolean;
}

export class PickupDto {
  code!: string;
  version!: number;
  provider!: 'easypost';
  environment!: 'test' | 'production';
  action!: 'quote' | 'buy' | 'sync' | 'cancel';
  shipmentId?: string;
  pickupDate?: string;
  pickupFrom?: string;
  pickupTo?: string;
  timeZone?: string;
  instructions?: string;
  isAccountAddress?: boolean;
  rateId?: string;
  confirm?: boolean;
}

export class PayrollDto {
  action!: 'prepare' | 'send' | 'export' | 'cancel';
  code!: string;
  version!: number;
  month?: string;
  employee?: string;
  reason?: string;
  confirm?: boolean;
  provider?: 'csv' | 'erpnext' | 'json';
}

export class CarrierDto {
  code!: string;
  version!: number;
  provider!: 'easypost';
  environment!: 'test' | 'production';
  action!: 'quote' | 'buy' | 'sync' | 'refund';
  address?: CarrierAddress;
  parcel?: CarrierParcel;
  parcels?: CarrierParcel[];
  shipmentId?: string;
  rateId?: string;
  confirm?: boolean;
}

// A submitted conversion is a precondition. The store snapshots the actual
// conversion and stock quantity using the current farm catalogue.
export abstract class StockEventDto extends EventDto {
  uom?: string;
  expectedFactor?: string | number;
  expectedFormula?: string;
  expectedRatio?: string;
}

export type StockUnitFields = Pick<StockEventDto, 'uom' | 'expectedFactor' | 'expectedFormula' | 'expectedRatio'>;

abstract class StockMovementDto extends StockEventDto {
  item!: string;
  location!: string;
  qty!: string | number;
}

export interface StockRequestLink { code: string; version: number; }

export class ConsumeDto extends StockMovementDto {
  stockRequest?: StockRequestLink;
  flock!: string;
}

export class TransferDto extends StockMovementDto {
  stockRequest?: StockRequestLink;
  to!: string;
}

export class WasteDto extends StockMovementDto {
  declare note: string;
}

export class MaterialIssueDto extends StockMovementDto {}
export class MaterialReceiptDto extends StockMovementDto {
  amount!: string | number;
}

export class AdjustDto extends StockMovementDto {
  declare note: string;
  price?: string | number;
}

export class OpenStockDto extends StockMovementDto {
  amount!: string | number;
}

export class AttachmentDto {
  action?: 'upload' | 'discard';
  id?: string;
  target?: string;
  field?: string;
  name?: string;
  data?: string;
}

export class FrappeSyncDto {
  action!: 'preview' | 'connect' | 'sync' | 'disable' | 'disconnect';
  version!: number;
  url?: string;
  apiKey?: string;
  apiSecret?: string;
  accountantRole?: string;
  targets?: string[];
  intervalMinutes?: number;
  token?: string;
  replace?: boolean;
}
