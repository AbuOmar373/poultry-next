import { LoginDto } from '../../auth/dto/auth.dto.js';

export class RenewalRequestDto {
  version!: number;
  plan?: string;
  planVersion?: number;
}

export class ExpiredRenewalDto extends LoginDto implements RenewalRequestDto {
  version!: number;
  plan!: string;
  planVersion?: number;
}

export class ReadRenewalDto {
  requestId!: number;
}
