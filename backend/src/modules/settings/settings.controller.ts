import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { FarmSettingsDto } from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';

@Controller('api')
@FarmEntry()
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Post('settings')
  update(@Context() ctx: FarmContext, @Body() body: FarmSettingsDto) {
    return this.settings.update(ctx, body);
  }
}
