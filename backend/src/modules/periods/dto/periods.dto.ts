export class ClosePeriodDto {
  month!: string;
  confirmed!: true;
  previousVersion?: number | null;
}

export class ReopenPeriodDto {
  reason!: string;
  closedThrough?: string;
  closedVersion?: number | null;
}
