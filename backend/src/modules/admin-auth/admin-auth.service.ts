import { Injectable } from '@nestjs/common';
import {
  changeAdminLanguage,
  changeAdminPassword,
  loginAdmin,
  logoutAdmin,
  needsAdminSetup,
  setupAdmin,
} from '../../../../lib/admin-auth.mjs';
import { sessionCookie } from '../../../../lib/session-policy.mjs';
import type { AdminContext } from '../../common/context.js';
import type {
  ChangeAdminLanguageDto,
  ChangeAdminPasswordDto,
  LoginAdminDto,
  SetupAdminDto,
} from './dto/admin-auth.dto.js';

@Injectable()
export class AdminAuthService {
  async setup({ db, language, signedIn }: AdminContext, body: SetupAdminDto) {
    return signedIn(await setupAdmin(db, body, language ?? 'ar'), 201);
  }

  async login({ db, signedIn }: AdminContext, body: LoginAdminDto) {
    return signedIn(await loginAdmin(db, body));
  }

  async logout({ db, token, json }: AdminContext) {
    await logoutAdmin(db, token);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('bayyad_admin', '/api/admin') });
  }

  async session({ admin, db, json }: AdminContext) {
    return json({ admin, setup: !admin && (await needsAdminSetup(db)) });
  }

  async password({ db, admin, signedIn }: AdminContext, body: ChangeAdminPasswordDto) {
    return signedIn(await changeAdminPassword(db, admin, body));
  }

  async language({ db, admin, json }: AdminContext, body: ChangeAdminLanguageDto) {
    return json({ admin: await changeAdminLanguage(db, admin, body.language) });
  }
}
