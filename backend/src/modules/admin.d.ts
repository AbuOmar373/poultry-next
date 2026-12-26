declare module '*/lib/admin-auth.mjs' {
  type Admin = import('../common/context.js').AdminContext['admin'];
  interface Session {
    admin: Admin;
    token: string;
    maxAge: number | null;
  }
  export function adminSession(db: unknown, token?: string): Promise<Admin | null>;
  export function needsAdminSetup(db: unknown): Promise<boolean>;
  export function setupAdmin(
    db: unknown, body: import('./admin-auth/dto/admin-auth.dto.js').SetupAdminDto, language: string,
  ): Promise<Session>;
  export function loginAdmin(db: unknown, body: import('./admin-auth/dto/admin-auth.dto.js').LoginAdminDto): Promise<Session>;
  export function logoutAdmin(db: unknown, token?: string): Promise<void>;
  export function changeAdminPassword(
    db: unknown, admin: Admin, body: import('./admin-auth/dto/admin-auth.dto.js').ChangeAdminPasswordDto,
  ): Promise<Session>;
  export function changeAdminLanguage(db: unknown, admin: Admin, language: string): Promise<Admin>;
}

declare module '*/lib/plans.mjs' {
  type SavePlan = import('./admin-plans/dto/admin-plans.dto.js').SavePlanDto;
  type PlanStatus = import('./admin-plans/dto/admin-plans.dto.js').PlanStatusDto;
  export function listPlans(db: unknown, options?: { admin?: boolean; language?: string }): Promise<unknown[]>;
  export function savePlan(
    db: unknown, body: SavePlan | PlanStatus, actor: string, afterCommit: Set<string>, statusOnly: boolean,
  ): Promise<unknown>;
}

declare module '*/lib/subscriptions.mjs' {
  type Change =
    | import('./admin-tenants/dto/admin-tenants.dto.js').TenantStatusDto
    | import('./admin-tenants/dto/admin-tenants.dto.js').ChangeSubscriptionDto
    | import('./admin-tenants/dto/admin-tenants.dto.js').DeclineRenewalDto;
  export function platformOverview(db: unknown, language?: string): Promise<unknown>;
  export function updateSubscription(
    db: unknown, tenant: string, action: 'status' | 'subscription' | 'decline',
    body: Change, actor: string, afterCommit: Set<string>,
  ): Promise<boolean>;
  export function pendingRenewals(db: unknown): Promise<unknown[]>;
  export function renewalHistory(
    db: unknown, params: URLSearchParams, options: { tenant: string | null; admin?: boolean; language?: string },
  ): Promise<{ format?: 'pdf' | 'xlsx'; rows: unknown[] }>;
}

declare module '*/lib/account-email.mjs' {
  export function normalizeEmail(value: unknown): string;
}

declare module '*/lib/smtp-settings.mjs' {
  type SmtpSettings = import('./admin-mail/dto/admin-mail.dto.js').SmtpSettingsDto;
  export type SmtpDraft = Required<SmtpSettings>;
  export function publicSmtp(db: unknown): Promise<unknown>;
  export function smtpDraft(db: unknown, body: SmtpSettings): Promise<SmtpDraft | undefined>;
  export function saveSmtp(db: unknown, draft: SmtpDraft): Promise<unknown>;
}

declare module '*/lib/email-log.mjs' {
  interface OutgoingEmail {
    id: number;
    settings: unknown;
    message: unknown;
    error?: never;
  }
  export function emailLog(db: unknown, params: URLSearchParams, language?: string): Promise<unknown>;
  export function resendEmail(
    db: unknown, afterCommit: Set<string>, body: import('./admin-mail/dto/admin-mail.dto.js').ResendEmailDto,
  ): Promise<OutgoingEmail | { error: string; status: number }>;
  export function beginEmail(
    db: unknown, afterCommit: Set<string>, draft: import('*/lib/smtp-settings.mjs').SmtpDraft,
    message: { type: 'test'; email: string; language?: string },
  ): Promise<OutgoingEmail>;
}
