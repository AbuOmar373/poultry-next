import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiService } from './api.service.js';
import { farmActions } from '../../lib/server.mjs';

@Controller('api')
export class FarmController {
  constructor(private readonly api: ApiService) {}

  @Get('state')
  getState(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET state']);
  }

  @Post('input-text')
  postInputText(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST input-text']);
  }

  @Get('translations')
  getTranslations(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET translations']);
  }

  @Post('translations')
  postTranslations(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST translations']);
  }

  @Post('event')
  postEvent(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST event']);
  }

  @Post('master')
  postMaster(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST master']);
  }

  @Post('settings')
  postSettings(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST settings']);
  }

  @Post('void')
  postVoid(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST void']);
  }

  @Post('close')
  postClose(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST close']);
  }

  @Post('reopen')
  postReopen(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST reopen']);
  }

  @Get('audit')
  getAudit(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET audit']);
  }

  @Get('backup')
  getBackup(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET backup']);
  }

  @Get('language-events')
  getLanguageEvents(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET language-events']);
  }
}
