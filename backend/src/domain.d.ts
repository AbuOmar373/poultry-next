// Shared ESM modules are also used by the migration and maintenance commands.
// Only the domain layer constructs the authenticated operation context.
declare module '*/lib/database.mjs' {
  import type { DataSource, DataSourceOptions } from 'typeorm';
  export function ormOptions(): DataSourceOptions;
  export function getDataSource(options?: DataSourceOptions): Promise<DataSource>;
}

declare module '*/lib/store.mjs' {
  export function ensureStore(connection: import('typeorm').DataSource): Promise<void>;
  export function runBankSchedules(connection: import('typeorm').DataSource): Promise<void>;
  export function runRateSchedules(connection: import('typeorm').DataSource): Promise<void>;
}

declare module '*/lib/server.mjs' {
  export type Operation = (context: Record<string, unknown>) => Promise<unknown>;
  export const farmActions: Record<`${'GET' | 'POST'} ${string}`, Operation>;
  export function executeOperation(
    request: Request,
    platform: boolean,
    action: Operation,
    connection: import('typeorm').DataSource,
    defer: (send: () => Promise<void>) => void,
  ): Promise<Response>;
}

declare module '*/lib/admin-api.mjs' {
  export const platformActions: Record<`${'GET' | 'POST'} ${string}`, import('*/lib/server.mjs').Operation>;
}

declare module '*/lib/server-locales.mjs' {
  export function translator(language?: string): (text: string) => string;
}

declare module '*/scripts/preview.mjs' {
  import type { Request, Response } from 'express';
  export function servePreview(request: Request, response: Response): Promise<void>;
}
