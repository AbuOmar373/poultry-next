import { Injectable } from '@nestjs/common';
import { languageEvents } from '../../../../lib/language-events.mjs';
import { withStore } from '../../../../lib/store.mjs';
import type { FarmContext, FarmStreamContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type { EditTextDto, EditTranslationsDto } from './dto/translations.dto.js';

@Injectable()
export class TranslationsService {
  async editText({ store, u, lang, mode, json }: FarmContext, body: EditTextDto) {
    requireRole(body.kind === 'user' ? owner(u) : finance(u));
    return json(await store.editText(mode, body.kind, body.key, body.fields, lang, u.username));
  }

  async list({ store, u, mode, json }: FarmContext) {
    requireRole(finance(u));
    return json({ rows: await store.listTranslations(mode, owner(u)) });
  }

  async edit({ store, u, mode, error, json }: FarmContext, body: EditTranslationsDto) {
    requireRole(finance(u));
    if (body.kind === 'user' || body.kind === 'farm') requireRole(owner(u));
    if (!await store.editTranslations(mode, body, u.username))
      return error('تغيّر النص منذ فتحه. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
    return json({ ok: true });
  }

  async events({ token, connection, error, wrongFarm, mismatch, req }: FarmStreamContext) {
    const session = () => withStore((_, account) => account, false, undefined, { token }, connection);
    const account = await session();
    if (!account) return error('يرجى تسجيل الدخول', 401);
    if (wrongFarm(account)) return mismatch();
    const isActive = async () => {
      // Keep the Request alive for the stream. Node forwards aborts through a weak reference.
      if (req.signal.aborted) return false;
      const current = await session();
      return current?.tenant === account.tenant && current.username === account.username && current.role === account.role;
    };
    return languageEvents(account, req.signal, isActive, owner(account));
  }
}
