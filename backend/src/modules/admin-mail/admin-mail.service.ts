import { Injectable } from '@nestjs/common';
import { normalizeEmail } from '../../../../lib/account-email.mjs';
import { beginEmail, emailLog, resendEmail } from '../../../../lib/email-log.mjs';
import { publicSmtp, saveSmtp, smtpDraft } from '../../../../lib/smtp-settings.mjs';
import type { AdminContext } from '../../common/context.js';
import { EmailLogQueryDto, type ResendEmailDto, type SmtpSettingsDto, type TestSmtpDto } from './dto/admin-mail.dto.js';

const smtpConflict = 'تغيّرت إعدادات البريد. حدّث الشاشة وراجع القيم الجديدة.';

@Injectable()
export class AdminMailService {
  async log({ db, req, lang, json }: AdminContext) {
    const params = new EmailLogQueryDto(new URL(req.url).search);
    return json(await emailLog(db, params, lang));
  }

  async resend({ db, afterCommit, error, mailJob }: AdminContext, body: ResendEmailDto) {
    const result = await resendEmail(db, afterCommit, body);
    if (result.error) return error(result.error, result.status);
    mailJob.outgoing = result;
  }

  async settings({ db, json }: AdminContext) {
    return json({ settings: await publicSmtp(db) });
  }

  async save({ db, json, error }: AdminContext, body: SmtpSettingsDto) {
    const draft = await smtpDraft(db, body);
    if (!draft) return error(smtpConflict, 409);
    return json({ settings: await saveSmtp(db, draft) });
  }

  async test({ db, afterCommit, lang, error, mailJob }: AdminContext, body: TestSmtpDto) {
    const draft = await smtpDraft(db, body);
    if (!draft) return error(smtpConflict, 409);
    mailJob.outgoing = await beginEmail(db, afterCommit, draft, {
      type: 'test',
      email: normalizeEmail(body.recipient),
      language: lang,
    });
  }
}
