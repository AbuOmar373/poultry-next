import type { FarmUser, Mode, Translate } from '../common/context.js';
import type { FinanceStore, ProviderJob } from '../modules/finance-store.js';
import type { CarrierDto, StockDocumentDto } from '../modules/inventory/dto/inventory.dto.js';

export interface Session {
  token: string;
  maxAge?: number | null;
  user: FarmUser;
}

interface Expired {
  expiredSubscription: { plan: string };
}

// The store is a transaction-bound port. Its implementation also serves the
// CLI and background jobs, which must not bootstrap Nest or open a second DB.
export interface FarmStore extends FinanceStore {
  register(body: object, lang: string): Promise<Session>;
  setup(body: object, lang: string): Promise<Session>;
  login(body: object, lang: string, email?: string): Promise<Session | Expired>;
  logout(token: string): Promise<void>;
  displayUser(user: FarmUser, lang: string): Promise<FarmUser>;
  needsSetup(): Promise<boolean>;
  recoverySmtp(): Promise<unknown>;
  requestReset(email: string, lang: string): Promise<object | undefined>;
  beginEmail(smtp: unknown, message: object): Promise<unknown>;
  resetPassword(body: object, email: string): Promise<FarmUser | undefined>;
  changeEmail(body: object, user: FarmUser): Promise<unknown>;
  changePassword(body: object, user: FarmUser): Promise<Session>;
  changeLanguage(username: string, language: string): Promise<string>;
  listUsers(lang: string): Promise<unknown[]>;
  createUser(body: object, actor: string, lang: string): Promise<unknown>;
  changeUserLanguage(body: object, actor: string): Promise<unknown>;
  changeUser(body: object, actor: string): Promise<unknown>;
  subscription(username: string, lang: string | null): Promise<unknown>;
  requestRenewal(actor: string, version: number, plan?: string, planVersion?: number): Promise<unknown>;
  requestExpiredRenewal(body: object, email?: string): Promise<unknown>;
  readRenewal(actor: string, requestId: number): Promise<boolean>;
  renewalHistory(query: URLSearchParams, lang: string): Promise<{ format?: string }>;
  editText(mode: Mode, kind: string, key: string, fields: object, lang: string, actor: string): Promise<unknown>;
  listTranslations(mode: Mode, owner: boolean): Promise<unknown[]>;
  editTranslations(mode: Mode, body: object, actor: string): Promise<boolean>;
  localizedData(mode: Mode, lang: string, t: Translate): Promise<{ start: string; closedThrough?: string }>;
  saveMaster(mode: Mode, kind: string, value: unknown, actor: string, lang: string, originalCode?: string): Promise<unknown>;
  saveStockDocument(mode: Mode, body: StockDocumentDto, actor: string, lang: string): Promise<object | null>;
  carriers: {
    begin(mode: Mode, body: CarrierDto, actor: string): Promise<ProviderJob | null>;
  };
  saveEvent(mode: Mode, event: object, actor: string, lang: string): Promise<{ ref: string; alreadySaved: boolean }>;
}
