import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { FarmStore } from '../database/farm-store.js';

export type Mode = 'live' | 'demo';
export type Translate = (key: string, params?: Record<string, unknown>) => string;
export interface FarmUser {
  tenant: string;
  username: string;
  name: string;
  role: string;
  language?: string | null;
  email?: string;
}

interface Replies {
  json(value: unknown, status?: number, headers?: Record<string, string>): Response;
  error(message: string, status: number): Response;
}

// Valid for the duration of one transaction. Never keep these on a singleton service.
export interface FarmContext extends Replies {
  store: FarmStore;
  u: FarmUser;
  lang: string;
  language: string | null;
  t: Translate;
  mode: Mode;
  url: URL;
  token: string;
  context: { signInEmail?: string };
  mailJob: { delivery?: unknown };
}

export type PublicContext = Omit<FarmContext, 'u' | 'mode'> & { u: FarmUser | null };

export interface AdminContext extends Replies {
  db: unknown;
  req: Request;
  admin: { username: string; language?: string };
  token?: string;
  afterCommit: Set<string>;
  language: string | null;
  lang?: string;
  mailJob: { outgoing?: unknown };
  provision(body: object, actor: string, language?: string): Promise<void>;
  signedIn(session: unknown, status?: number): Response;
}

// A stream must re-check the session outside the original request transaction.
export interface AdminStreamContext extends Pick<Replies, 'error'> {
  req: Request;
  token?: string;
  connection?: DataSource;
}
export interface FarmStreamContext extends AdminStreamContext {
  token: string;
  wrongFarm(account: FarmUser): boolean;
  mismatch(): Response;
}

export const operationContext = Symbol('operationContext');
export const Context = createParamDecorator((_: unknown, execution: ExecutionContext) =>
  execution.switchToHttp().getRequest()[operationContext],
);
