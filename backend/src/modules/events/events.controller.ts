import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  SaveEventDto,
} from './dto/events.dto.js';
import { EventsService } from './events.service.js';

@Controller('api')
@FarmEntry()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Post('event')
  save(@Context() ctx: FarmContext, @Body() body: SaveEventDto) {
    return this.events.save(ctx, body);
  }
}
