declare module '*/lib/stock-notifications.mjs' {
  export function runShippingNotifications(
    connection: import('typeorm').DataSource,
    signal?: AbortSignal,
  ): Promise<void>;
}

declare module '*/lib/stock-tracking-jobs.mjs' {
  export function runShippingSchedules(
    connection: import('typeorm').DataSource,
    now?: Date,
    signal?: AbortSignal,
  ): Promise<void>;
}

declare module '*/lib/stock-frappe-sync.mjs' {
  export function runFrappeSchedules(
    connection: import('typeorm').DataSource,
    now?: Date,
    signal?: AbortSignal,
  ): Promise<void>;
}
