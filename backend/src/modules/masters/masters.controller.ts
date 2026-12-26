import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { SaveMasterDto } from './dto/save-master.dto.js';
import { MastersService } from './masters.service.js';

@Controller('api')
@FarmEntry()
export class MastersController {
  constructor(private readonly masters: MastersService) {}

  @Post('master')
  save(@Context() ctx: FarmContext, @Body() body: SaveMasterDto) {
    return this.masters.save(ctx, body);
  }
}
