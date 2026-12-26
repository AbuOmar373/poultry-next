import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext, type FarmStreamContext } from '../../common/context.js';
import { FarmData, FarmEntry } from '../../common/route.js';
import {
  EditTextDto,
  EditTranslationsDto,
} from './dto/translations.dto.js';
import { TranslationsService } from './translations.service.js';

@Controller('api')
export class TranslationsController {
  constructor(private readonly translations: TranslationsService) {}

  @Post('input-text')
  @FarmEntry()
  editText(@Context() ctx: FarmContext, @Body() body: EditTextDto) {
    return this.translations.editText(ctx, body);
  }

  @Get('translations')
  @FarmData()
  list(@Context() ctx: FarmContext) {
    return this.translations.list(ctx);
  }

  @Post('translations')
  @FarmEntry()
  edit(@Context() ctx: FarmContext, @Body() body: EditTranslationsDto) {
    return this.translations.edit(ctx, body);
  }

  @Get('language-events')
  events(@Context() ctx: FarmStreamContext) {
    return this.translations.events(ctx);
  }
}
