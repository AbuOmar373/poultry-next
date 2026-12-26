type Translations<T> = Partial<Record<'ar' | 'en' | 'hi', T>>;

export class SavePlanDto {
  id?: string;
  version?: number;
  names!: Translations<string>;
  features!: Translations<string[]>;
  price!: string | number;
  duration!: number;
  unit!: 'day' | 'month' | 'year';
  active!: boolean;
}

export class PlanStatusDto {
  id!: string;
  version!: number;
  active!: boolean;
}
