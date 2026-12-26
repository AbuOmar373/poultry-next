import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type {
  TaxDocumentQueryDto,
  PrepareTaxDocumentDto,
  DiscardTaxDraftDto,
  ConfirmTaxDocumentDto,
} from './dto/tax.dto.js';

@Injectable()
export class TaxService {
  async details({ store, u, mode, json }: FarmContext, query: TaxDocumentQueryDto) {
    requireRole(finance(u));
    return json(await store.tax.details(mode, query.uuid));
  }

  async prepare({ store, u, mode, json }: FarmContext, body: PrepareTaxDocumentDto) {
    requireRole(finance(u));
    return json(await store.tax.prepare(mode, body, u.username), 201);
  }

  async discard({ store, u, mode, json }: FarmContext, body: DiscardTaxDraftDto) {
    requireRole(finance(u));
    return json(await store.tax.discard(mode, body, u.username));
  }

  async sign({ store, u, mode }: FarmContext, body: ConfirmTaxDocumentDto) {
    requireRole(owner(u));
    return store.tax.sign(mode, body, u.username);
  }

  async send({ store, u, mode }: FarmContext, body: ConfirmTaxDocumentDto) {
    requireRole(owner(u));
    return store.tax.send(mode, body, u.username);
  }
}
