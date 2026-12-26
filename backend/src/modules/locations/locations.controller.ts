import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { LocationsService } from './locations.service.js';
import { CreateLocationDto } from './dto/locations.dto.js';

@Controller('api')
@FarmEntry()
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Post('locations')
  create(@Context() ctx: FarmContext, @Body() body: CreateLocationDto) {
    return this.locations.create(ctx, body);
  }
}
