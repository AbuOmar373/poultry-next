import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  CreateFlockDto,
  OpeningFlockDto,
  StartProductionDto,
  MortalityDto,
  DisposeFlockDto,
} from './dto/flocks.dto.js';
import { FlocksService } from './flocks.service.js';

@Controller('api')
@FarmEntry()
export class FlocksController {
  constructor(private readonly flocks: FlocksService) {}

  @Post('flocks')
  create(@Context() ctx: FarmContext, @Body() body: CreateFlockDto) {
    return this.flocks.create(ctx, body);
  }

  @Post('flocks/opening')
  opening(@Context() ctx: FarmContext, @Body() body: OpeningFlockDto) {
    return this.flocks.opening(ctx, body);
  }

  @Post('flocks/ready')
  startProduction(@Context() ctx: FarmContext, @Body() body: StartProductionDto) {
    return this.flocks.startProduction(ctx, body);
  }

  @Post('flocks/mortality')
  mortality(@Context() ctx: FarmContext, @Body() body: MortalityDto) {
    return this.flocks.mortality(ctx, body);
  }

  @Post('flocks/dispose')
  dispose(@Context() ctx: FarmContext, @Body() body: DisposeFlockDto) {
    return this.flocks.dispose(ctx, body);
  }
}
