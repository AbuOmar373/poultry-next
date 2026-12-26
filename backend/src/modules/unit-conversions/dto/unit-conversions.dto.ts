export class SaveUnitConversionDto {
  code?: string;
  originalCode?: string;
  modified?: string;
  categoryCode!: string;
  fromCode!: string;
  toCode!: string;
  value!: string | number;
}
