import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { BarnsService } from './barns.service.js';
import { CreateBarnDto } from './dto/barns.dto.js';

@Controller('api')
@FarmEntry()
export class BarnsController {
  constructor(private readonly barns: BarnsService) {}

  @Post('barns')
  create(@Context() ctx: FarmContext, @Body() body: CreateBarnDto) {
    return this.barns.create(ctx, body);
  }
}
