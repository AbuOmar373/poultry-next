import { Injectable } from '@nestjs/common';
import { sessionCookie } from '../../../../lib/session-policy.mjs';
import type { FarmContext, PublicContext } from '../../common/context.js';
import type { Session } from '../../database/farm-store.js';
import type {
  ChangeEmailDto, ChangeLanguageDto, ChangePasswordDto, ForgotPasswordDto,
  LoginDto, RegisterDto, ResetPasswordDto, SetupDto,
} from './dto/auth.dto.js';

function cookie(session?: Session) {
  return { 'Set-Cookie': sessionCookie('farm_session', '/', session) };
}

@Injectable()
export class AuthService {
  async session({ store, u, lang, json }: PublicContext) {
    if (!u) return json({ user: null, setup: await store.needsSetup() });
    const user = await store.displayUser(u, lang);
    return json({ user: { ...user, legacyDemo: await store.legacyDemo() }, setup: false });
  }

  async register({ store, lang, json }: PublicContext, body: RegisterDto) {
    const session = await store.register(body, lang);
    return json({ user: session.user }, 201, cookie(session));
  }

  async setup({ store, language, json }: PublicContext, body: SetupDto) {
    const session = await store.setup(body, language ?? 'ar');
    return json({ user: session.user }, 201, cookie(session));
  }

  async login({ store, language, context, lang, t, json }: PublicContext, body: LoginDto) {
    const result = await store.login(body, language ?? 'ar', context.signInEmail);
    if ('expiredSubscription' in result) {
      const { expiredSubscription } = result;
      const message = expiredSubscription.plan === 'trial'
        ? 'انتهت الفترة التجريبية المجانية.'
        : 'انتهى اشتراك المزرعة. تواصل مع مدير النظام للتجديد.';
      return json({ error: t(message), expiredSubscription }, 403);
    }
    const user = await store.displayUser(result.user, result.user.language ?? lang);
    return json({ user }, 200, cookie(result));
  }

  async forgotPassword({ store, lang, context, error, mailJob, json }: PublicContext, _body: ForgotPasswordDto) {
    const mail = await store.recoverySmtp();
    if (!mail) return error('إرسال البريد غير مهيأ. تواصل مع مدير النظام لتفعيل استعادة كلمة المرور.', 503);
    // The normalized address was resolved before acquiring the tenant lock.
    const reset = await store.requestReset(context.signInEmail!, lang);
    if (reset) mailJob.delivery = await store.beginEmail(mail, { ...reset, type: 'reset' });
    return json({ ok: true });
  }

  async resetPassword({ store, lang, context, error, mailJob, json }: PublicContext, body: ResetPasswordDto) {
    const account = await store.resetPassword(body, context.signInEmail!);
    if (!account) return error('رمز الاستعادة غير صالح أو انتهت صلاحيته.', 400);
    const mail = await store.recoverySmtp();
    if (mail) {
      mailJob.delivery = await store.beginEmail(mail, {
        type: 'changed', email: context.signInEmail, username: account.username, language: account.language || lang,
      });
    }
    return json({ ok: true });
  }

  async logout({ store, token, json }: PublicContext) {
    await store.logout(token);
    return json({ ok: true }, 200, cookie());
  }

  async changeLanguage({ store, u, json }: FarmContext, body: ChangeLanguageDto) {
    return json({ language: await store.changeLanguage(u.username, body.language) });
  }

  async changeEmail({ store, u, json }: FarmContext, body: ChangeEmailDto) {
    return json(await store.changeEmail(body, u));
  }

  async changePassword({ store, u, lang, json }: FarmContext, body: ChangePasswordDto) {
    const session = await store.changePassword(body, u);
    return json({ user: await store.displayUser(session.user, lang) }, 200, cookie(session));
  }
}
