export class SaveUnitDto {
  code?: string;
  originalCode?: string;
  modified?: string;
  name!: string;
  symbol?: string;
  commonCode?: string;
  description?: string;
  categoryCode?: string;
  category?: string;
  enabled?: boolean;
  wholeUnit?: boolean;
  defaultForItems?: boolean;
  expectedDefaultItemUnitCode?: string;
  linkedConversion?: { toCode: string; value: string | number };
}
