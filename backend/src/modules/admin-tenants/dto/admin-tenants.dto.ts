class PlanSelectionDto {
  plan?: string;
  planVersion?: number;
  start?: string;
  end?: string;
}

export class CreateTenantDto extends PlanSelectionDto {
  tenant!: string;
  farmName!: string;
  name!: string;
  username!: string;
  email!: string;
  password!: string;
  language?: 'ar' | 'en' | 'hi';
}

export class TenantStatusDto {
  tenant!: string;
  version!: number;
  active!: boolean;
}

export class ChangeSubscriptionDto extends PlanSelectionDto {
  tenant!: string;
  version!: number;
  cancelled!: boolean;
  renew?: boolean;
  requestId?: number;
  reason?: string;
}

export class DeclineRenewalDto {
  tenant!: string;
  version!: number;
  requestId!: number;
  reason?: string;
}
