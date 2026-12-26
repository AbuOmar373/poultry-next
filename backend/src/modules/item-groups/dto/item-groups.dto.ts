export class SaveItemGroupDto {
  code?: string;
  originalCode?: string;
  modified?: string;
  name!: string;
  parent!: string;
  isGroup!: boolean;
  stockGroup?: 'feed' | 'medicine' | 'packing' | 'other';
  defaultLocation?: string;
  supplier?: string;
  supplierRef?: string;
  purchaseTaxCategory?: string;
  salesTaxCategory?: string;
}
