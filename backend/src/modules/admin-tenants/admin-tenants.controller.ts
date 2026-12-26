import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type AdminContext } from '../../common/context.js';
import { AdminTenantsService } from './admin-tenants.service.js';
import {
  ChangeSubscriptionDto,
  CreateTenantDto,
  DeclineRenewalDto,
  TenantStatusDto,
} from './dto/admin-tenants.dto.js';

@Controller('api/admin')
export class AdminTenantsController {
  constructor(private readonly tenants: AdminTenantsService) {}

  @Get('tenants')
  list(@Context() ctx: AdminContext) {
    return this.tenants.list(ctx);
  }

  @Post('tenants')
  create(@Context() ctx: AdminContext, @Body() body: CreateTenantDto) {
    return this.tenants.create(ctx, body);
  }

  @Post('status')
  status(@Context() ctx: AdminContext, @Body() body: TenantStatusDto) {
    return this.tenants.status(ctx, body);
  }

  @Post('subscription')
  subscription(@Context() ctx: AdminContext, @Body() body: ChangeSubscriptionDto) {
    return this.tenants.subscription(ctx, body);
  }

  @Post('decline')
  decline(@Context() ctx: AdminContext, @Body() body: DeclineRenewalDto) {
    return this.tenants.decline(ctx, body);
  }
}
