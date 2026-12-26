export class TaxDocumentQueryDto {
  constructor(readonly uuid: string | null) {}
}

class TaxPartyDto {
  name!: string;
  vat!: string;
  crn?: string;
  street!: string;
  building!: string;
  district!: string;
  city!: string;
  postalCode!: string;
}

class FiscalLineDto {
  unitCode!: string;
  description!: string;
  exemptionCode?: string;
  exemptionReason?: string;
}

export class PrepareTaxDocumentDto {
  ref!: string;
  kind?: 'standard' | 'simplified' | 'credit' | 'debit';
  issuer?: Partial<TaxPartyDto>;
  buyer?: Partial<TaxPartyDto>;
  paymentCode!: string;
  lines?: (FiscalLineDto & { lineNo: number })[];
  unitCode?: string;
  description?: string;
  exemptionCode?: string;
  exemptionReason?: string;
}

export class DiscardTaxDraftDto {
  uuid!: string;
  confirm?: boolean;
  environment?: 'core' | 'simulation';
  invoiceHash?: string;
}

export class ConfirmTaxDocumentDto {
  uuid!: string;
  confirm!: true;
  environment!: 'core' | 'simulation';
  invoiceHash!: string;
}
