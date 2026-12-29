import { Injectable } from '@nestjs/common';
import { renderReportHtml } from '../../../../lib/monthly-report-pdf.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { MonthlyReportQueryDto, ReconstructMonthlyReportDto, RetryMonthlyReportDto } from './dto/monthly-reports.dto.js';

@Injectable()
export class MonthlyReportsService {
  async list({ store, u, mode, json }: FarmContext, query: MonthlyReportQueryDto) {
    requireRole(finance(u));
    return json({ reports: await store.monthly.list(mode, query.month) });
  }

  async read({ store, u, mode, json }: FarmContext, query: MonthlyReportQueryDto) {
    requireRole(finance(u));
    const { report, snapshot } = await store.monthly.read(mode, query.month, query.version);
    const html = renderReportHtml(snapshot, report?.status ?? 'draft');
    if (query.format !== 'html') return json({ report, snapshot, html });
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  async download({ store, u, mode }: FarmContext, query: MonthlyReportQueryDto) {
    requireRole(finance(u));
    const { bytes, name } = await store.monthly.download(mode, query.month, query.version);
    return new Response(bytes, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  async reconstruct({ store, u, mode }: FarmContext, body: ReconstructMonthlyReportDto) {
    requireRole(finance(u));
    return store.monthly.reconstruct(mode, body.month, u.username);
  }

  async retry({ store, u, mode }: FarmContext, body: RetryMonthlyReportDto) {
    requireRole(finance(u));
    return store.monthly.retry(mode, body.month, body.version);
  }
}
