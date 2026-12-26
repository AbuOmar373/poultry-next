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

  @Get('accounting/tax-document')
  taxDocument(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET accounting/tax-document']);
  }

  @Post('accounting/tax-draft')
  prepareTaxDocument(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/tax-draft']);
  }

  @Post('accounting/tax-discard')
  discardTaxDraft(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/tax-discard']);
  }

  @Post('accounting/tax-sign')
  signTaxDocument(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/tax-sign']);
  }

  @Post('accounting/tax-send')
  sendTaxDocument(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/tax-send']);
  }

  @Post('accounting/rate-sync')
  syncRates(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/rate-sync']);
  }

  @Post('accounting/rate-settings')
  rateSettings(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/rate-settings']);
  }

  @Post('accounting/bank-auto')
  autoMatchBank(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/bank-auto']);
  }

  @Post('accounting/bank-schedule')
  scheduleBank(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/bank-schedule']);
  }

  @Post('accounting/bank-sync')
  syncBank(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/bank-sync']);
  }

  @Post('accounting/bank-match')
  matchBank(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/bank-match']);
  }

  @Post('accounting/import')
  importAccounting(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/import']);
  }

  @Post('accounting/budget')
  saveBudget(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/budget']);
  }

  @Post('accounting/reconcile')
  reconcilePayments(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/reconcile']);
  }

  @Post('accounting/clearances')
  saveClearances(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/clearances']);
  }

  @Post('settings')
  postSettings(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST settings']);
  }

  @Post('accounting/settings')
  saveAccountingSettings(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST accounting/settings']);
  }

  @Post('void')
  postVoid(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST void']);
  }

  @Get('monthly-reports')
  monthlyReports(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET monthly-reports']);
  }

  @Get('monthly-report')
  monthlyReport(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET monthly-report']);
  }

  @Get('monthly-report/pdf')
  monthlyReportPdf(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET monthly-report/pdf']);
  }

  @Post('monthly-report/reconstruct')
  reconstructMonthlyReport(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST monthly-report/reconstruct']);
  }

  @Post('monthly-report/retry')
  retryMonthlyPdf(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST monthly-report/retry']);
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
