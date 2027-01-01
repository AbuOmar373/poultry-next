import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { fail, FarmError } from './engine.mjs';
import { permittedAddress } from './smtp-settings.mjs';

const copy = {
  ar: {
    subject: 'بيّاض | استعادة كلمة المرور',
    intro: 'استخدم هذا الرمز لإعادة تعيين كلمة مرور حسابك في بيّاض.',
    expires: 'ينتهي الرمز بعد 10 دقائق. لا تشاركه مع أحد. إذا لم تطلبه فتجاهل هذه الرسالة.',
    changed: 'تم تغيير كلمة مرور حسابك في بيّاض',
    notice:
      'أُعيد تعيين كلمة مرورك وأُغلقت جلساتك السابقة. إذا لم تفعل ذلك، استعد كلمة المرور فورًا وتواصل مع مدير النظام.',
  },
  en: {
    subject: 'Bayyad | Password reset',
    intro: 'Use this code to reset your Bayyad account password.',
    expires: 'It expires in 10 minutes. Never share it. If you did not request it, ignore this message.',
    changed: 'Your Bayyad password has changed',
    notice:
      'Your password was reset and previous sessions were closed. If you did not do this, reset your password immediately and contact the system administrator.',
  },
  hi: {
    subject: 'बय्याद | पासवर्ड रीसेट',
    intro: 'अपने बय्याद खाते का पासवर्ड रीसेट करने के लिए इस कोड का उपयोग करें।',
    expires:
      'यह कोड 10 मिनट में समाप्त हो जाएगा। इसे किसी से साझा न करें। अगर आपने यह अनुरोध नहीं किया है तो इस संदेश को अनदेखा करें।',
    changed: 'आपके बय्याद खाते का पासवर्ड बदल गया है',
    notice:
      'आपका पासवर्ड रीसेट हो गया है और सभी पुराने सत्र बंद कर दिए गए हैं। अगर आपने ऐसा नहीं किया है तो तुरंत अपना पासवर्ड रीसेट करें और सिस्टम प्रशासक से संपर्क करें।',
  },
};

const testCopy = {
  ar: [
    'بيّاض | رسالة تجريبية',
    'وصلتك هذه الرسالة من لوحة مدير نظام بيّاض للتحقق من إعدادات البريد الإلكتروني. لا تحتوي هذه الرسالة على رمز استعادة.',
  ],
  en: [
    'Bayyad | Test email',
    'This message was sent from the Bayyad administration dashboard to test email delivery. It does not contain a password reset code.',
  ],
  hi: [
    'बय्याद | परीक्षण ईमेल',
    'यह ईमेल बय्याद के व्यवस्थापक पैनल से ईमेल सेटिंग जाँचने के लिए भेजा गया है। इसमें कोई पासवर्ड रीसेट कोड नहीं है।',
  ],
};

async function send(settings, email, subject, text, attachments) {
  const { host, port, secure, user, password, from } = settings;
  // Resolve once and connect to the checked IP. Preserve the original server
  // name for TLS certificate verification, including STARTTLS upgrades.
  const address = isIP(host) ? host : (await lookup(host, { order: 'ipv4first' })).address;
  if (!permittedAddress(address, settings)) fail('عنوان خادم البريد غير مسموح به على هذا الخادم.');
  const local = ['127.0.0.1', '::1', 'localhost'].includes(host);
  const { default: nodemailer } = await import('nodemailer');
  const client = nodemailer.createTransport({
    host: address,
    port,
    secure,
    requireTLS: !secure && !local,
    ...(!isIP(host) && { tls: { servername: host } }),
    ...(user && { auth: { user, pass: password } }),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const result = await client.sendMail({ from, to: { address: email, name: '' }, subject, text, attachments });
  if (!result.accepted?.length) throw new Error('SMTP did not accept the recipient');
}

// Store only a fixed classification, never the provider response (which may
// contain authentication data, addresses or even the message itself).
const failures = {
  auth: 'رفض خادم البريد تسجيل الدخول. راجع اسم المستخدم وكلمة المرور.',
  recipient: 'رفض خادم البريد عنوان المرسل أو المستلم. راجع العنوانين.',
  connection: 'تعذّر الاتصال بخادم البريد. راجع العنوان والمنفذ ونوع التشفير.',
  blocked: 'عنوان خادم البريد غير مسموح به على هذا الخادم.',
  rejected: 'رفض خادم البريد محتوى الرسالة.',
  unknown: 'تعذّر إرسال الرسالة. راجع إعدادات البريد وحاول مجددًا.',
  interrupted: 'تعذّر تأكيد نتيجة الإرسال. تحقّق من وصول الرسالة قبل إعادة المحاولة.',
};

export function emailFailure(key) {
  return Object.hasOwn(failures, key) ? failures[key] : failures.unknown;
}

function message({ type, language, code, retryOf, originalAt }) {
  if (type === 'test') return testCopy[language] ?? testCopy.ar;
  const text = copy[language] ?? copy.ar;
  if (type === 'reset') return [text.subject, [text.intro, code, text.expires].join('\n\n')];
  if (!retryOf) return [text.changed, text.notice];
  // A duplicate security notice should not imply a new password change.
  const stamp = new Intl.DateTimeFormat(language, {
    dateStyle: 'long',
    timeStyle: 'short',
    calendar: 'gregory',
    timeZone: 'Asia/Riyadh',
  }).format(new Date(originalAt));
  const duplicate = {
    ar: ['بيّاض | نسخة من إشعار تغيير كلمة المرور', `هذا تذكير بتغيير كلمة المرور بتاريخ ${stamp} بتوقيت الرياض.`],
    en: [
      'Bayyad | Copy of password change notice',
      `This is a copy of the notice for the password change on ${stamp} (Riyadh time).`,
    ],
    hi: [
      'बय्याद | पासवर्ड बदलने की सूचना की प्रति',
      `यह ${stamp} (रियाद समय) को पासवर्ड बदलने की सूचना की प्रति है।`,
    ],
  }[language];
  return [duplicate[0], duplicate[1] + '\n\n' + text.notice];
}

export async function sendEmail(settings, delivery) {
  try {
    await send(settings, delivery.email, ...message(delivery));
    return null;
  } catch (error) {
    if (error instanceof FarmError) return 'blocked';
    if (error.code === 'EAUTH') return 'auth';
    if (error.code === 'EENVELOPE') return 'recipient';
    if (error.code === 'EMESSAGE') return 'rejected';
    if (['ETLS', 'ESOCKET', 'ECONNECTION', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN'].includes(error.code))
      return 'connection';
    return 'unknown';
  }
}

// A lost SMTP acknowledgement can mean the relay already accepted the
// message. Only retry an explicit rejection or a failure before transmission.
export async function sendShipmentEmail(settings, { email, subject, text, note }) {
  let attachments;
  if (note) {
    try {
      const { dispatchPdf } = await import('./stock-dispatch-pdf.mjs');
      attachments = [{ filename:'Delivery-Note.pdf', contentType:'application/pdf', content:await dispatchPdf(note) }];
    } catch {
      // No SMTP request has started. Staff can safely retry after fixing the renderer.
      return 'attachment';
    }
  }
  try {
    await send(settings, email, subject, text, attachments);
    return null;
  } catch (error) {
    if (error instanceof FarmError) return 'blocked';
    if (error.code === 'EAUTH') return 'auth';
    if (error.code === 'EENVELOPE') return 'recipient';
    if (error.code === 'EMESSAGE' && error.responseCode >= 400) return 'rejected';
    if (['ENOTFOUND','EAI_AGAIN','ECONNECTION','ETLS'].includes(error.code)) return 'connection';
    return 'unknown';
  }
}
