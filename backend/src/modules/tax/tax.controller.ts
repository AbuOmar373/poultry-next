import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import {
  TaxDocumentQueryDto,
  PrepareTaxDocumentDto,
  DiscardTaxDraftDto,
  ConfirmTaxDocumentDto,
} from './dto/tax.dto.js';
import { TaxService } from './tax.service.js';

@Controller('api')
@FarmData()
export class TaxController {
  constructor(private readonly tax: TaxService) {}

  @Get('accounting/tax-document')
  details(@Context() ctx: FarmContext) {
    return this.tax.details(ctx, new TaxDocumentQueryDto(ctx.url.searchParams.get('uuid')));
  }

  @Post('accounting/tax-draft')
  prepare(@Context() ctx: FarmContext, @Body() body: PrepareTaxDocumentDto) {
    return this.tax.prepare(ctx, body);
  }

  @Post('accounting/tax-discard')
  discard(@Context() ctx: FarmContext, @Body() body: DiscardTaxDraftDto) {
    return this.tax.discard(ctx, body);
  }

  @Post('accounting/tax-sign')
  sign(@Context() ctx: FarmContext, @Body() body: ConfirmTaxDocumentDto) {
    return this.tax.sign(ctx, body);
  }

  @Post('accounting/tax-send')
  send(@Context() ctx: FarmContext, @Body() body: ConfirmTaxDocumentDto) {
    return this.tax.send(ctx, body);
  }
}
