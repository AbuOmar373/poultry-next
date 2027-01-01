// Shared ESM modules are also used by the migration and maintenance commands.
// Only the domain layer constructs the authenticated operation context.
declare module '*/lib/database.mjs' {
  import type { DataSource, DataSourceOptions } from 'typeorm';
  export function ormOptions(): DataSourceOptions;
  export function getDataSource(options?: DataSourceOptions): Promise<DataSource>;
}

declare module '*/lib/store.mjs' {
  export function tenantCode(value: unknown): string;
  export function withPlatform<T>(work: (db: unknown) => Promise<T>, write: boolean, onTranslation?: undefined, connection?: import('typeorm').DataSource): Promise<T>;
  export function withStore<T>(
    work: (store: unknown, user: import('./common/context.js').FarmUser | null) => T,
    write: boolean, onTranslation: undefined, context: {token: string}, connection?: import('typeorm').DataSource,
  ): Promise<T>;
  export function ensureStore(connection: import('typeorm').DataSource): Promise<void>;
  export function runBankSchedules(connection: import('typeorm').DataSource): Promise<void>;
  export function runJournalSchedules(connection: import('typeorm').DataSource): Promise<void>;
  export function runRateSchedules(connection: import('typeorm').DataSource): Promise<void>;
}

declare module '*/lib/server-locales.mjs' {
  export function displayAudit(rows: unknown, mode: string, t: import('./common/context.js').Translate): unknown;
  export function displayItem(row: unknown, t: import('./common/context.js').Translate): unknown;
  export function translator(language?: string): (text: string) => string;
}

declare module '*/scripts/preview.mjs' {
  import type { Request, Response } from 'express';
  export function servePreview(request: Request, response: Response): Promise<void>;
}

declare module '*/lib/server.mjs' {
  export function executeOperation(
    request: Request,
    route: import('./common/route.js').Route,
    action: (context: {body?: object}) => Promise<unknown>,
    connection?: import('typeorm').DataSource,
    defer?: (send: () => Promise<void>) => void,
  ): Promise<Response>;
}

declare module '*/lib/session-policy.mjs' {
  export function sessionCookie(name: string, path: string, session?: {token: string; maxAge?: number | null}): string;
}

declare module '*/lib/language-events.mjs' {
  export function renewalEvents(signal: AbortSignal, isActive: () => Promise<boolean>): Response;
  export function languageEvents(user: import('./common/context.js').FarmUser, signal: AbortSignal, isActive: () => Promise<boolean>, canManageUsers: boolean): Response;
}

declare module '*/lib/engine.mjs' {
  export const TYPES: Record<string, string>;
  export function fail(message: string, params?: Record<string, unknown>): never;
  export function today(): string;
  export function compute(data: unknown, month: string, t: import('./common/context.js').Translate): {
    baseCurrency: string;
    fx: {accounts: unknown[]};
    banking: {templates: unknown[]};
  };
}

declare module '*/lib/units.mjs' {
  export function displayUnit(row: unknown, t: import('./common/context.js').Translate): unknown;
  export function displayUnitCategory(row: unknown, t: import('./common/context.js').Translate): unknown;
}

declare module '*/lib/item-groups.mjs' {
  export function displayItemGroup(row: unknown, t: import('./common/context.js').Translate): unknown;
}

declare module '*/lib/farm-state.mjs' {
  export function budgetVarianceProjection(
    data: unknown, totals: unknown, params: URLSearchParams, t: import('./common/context.js').Translate,
  ): {from: string; to: string; journal: unknown[]; setup: unknown[]} | undefined;
  export function bankClearanceProjection(
    data: unknown, totals: unknown, t: import('./common/context.js').Translate,
  ): {clearances?: unknown[]; movements?: unknown[]; cheques?: unknown[]};
  export function safeState(
    data: unknown, result: unknown, user: import('./common/context.js').FarmUser, allowed: string[], financial: boolean,
  ): Record<string, unknown>;
}
