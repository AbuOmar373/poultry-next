export class EditTextDto {
  kind!: string;
  key!: string;
  fields!: Record<string, string>;
}

export class EditTranslationsDto {
  kind!: string;
  key!: string;
  field!: string;
  values!: Record<string, string>;
  version!: string;
}
