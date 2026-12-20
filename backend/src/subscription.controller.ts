import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiService } from './api.service.js';
import { farmActions } from '../../lib/server.mjs';

@Controller('api')
export class SubscriptionController {
  constructor(private readonly api: ApiService) {}

  @Post('renewal-request')
  postRenewalRequest(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST renewal-request']);
  }

  @Post('expired-renewal')
  postExpiredRenewal(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST expired-renewal']);
  }

  @Get('subscription')
  getSubscription(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET subscription']);
  }

  @Get('renewal-history')
  getRenewalHistory(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET renewal-history']);
  }

  @Post('renewal-read')
  postRenewalRead(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST renewal-read']);
  }
}
