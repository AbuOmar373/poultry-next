export class MonthlyReportQueryDto {
  readonly month: string | null;
  readonly version: string | null;
  readonly format: string | null;

  constructor(params: URLSearchParams) {
    this.month = params.get('month');
    this.version = params.get('version');
    this.format = params.get('format');
  }
}

export class ReconstructMonthlyReportDto {
  month!: string;
  // The shared dialog can send a version. The archive chooses the next edition.
  version?: number | null;
}

export class RetryMonthlyReportDto {
  month!: string;
  version!: string | number;
}
