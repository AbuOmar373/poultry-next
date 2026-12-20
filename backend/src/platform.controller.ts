import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiService } from './api.service.js';
import { platformActions } from '../../lib/admin-api.mjs';

@Controller('api/admin')
export class PlatformController {
  constructor(private readonly api: ApiService) {}

  @Post('setup')
  postSetup(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST setup']);
  }

  @Post('login')
  postLogin(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST login']);
  }

  @Post('logout')
  postLogout(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST logout']);
  }

  @Get('session')
  getSession(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET session']);
  }

  @Get('plans')
  getPlans(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET plans']);
  }

  @Post('plans')
  postPlans(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST plans']);
  }

  @Post('plans/status')
  postPlansStatus(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST plans/status']);
  }

  @Get('email-log')
  getEmailLog(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET email-log']);
  }

  @Post('email-log/resend')
  postEmailLogResend(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST email-log/resend']);
  }

  @Get('smtp')
  getSmtp(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET smtp']);
  }

  @Post('smtp')
  postSmtp(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST smtp']);
  }

  @Post('smtp/test')
  postSmtpTest(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST smtp/test']);
  }

  @Get('tenants')
  getTenants(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET tenants']);
  }

  @Get('renewals')
  getRenewals(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET renewals']);
  }

  @Get('renewal-history')
  getRenewalHistory(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET renewal-history']);
  }

  @Post('password')
  postPassword(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST password']);
  }

  @Post('language')
  postLanguage(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST language']);
  }

  @Post('tenants')
  postTenants(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST tenants']);
  }

  @Post('status')
  postStatus(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST status']);
  }

  @Post('subscription')
  postSubscription(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST subscription']);
  }

  @Post('decline')
  postDecline(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['POST decline']);
  }

  @Get('renewal-events')
  getRenewalEvents(@Req() req: Request, @Res() res: Response) {
    return this.api.platform(req, res, platformActions['GET renewal-events']);
  }
}
