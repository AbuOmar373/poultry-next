(() => {
  'use strict';
  const root = document.getElementById('admin-app');
  if (!root || root.dataset.started) return;
  root.dataset.started = 'yes';
  const languages = { ar: 'العربية', en: 'English', hi: 'हिन्दी' };
  const copy = {
    brand: ['بيّاض', 'Bayyad', 'बय्याद'],
    console: ['إدارة النظام', 'System administration', 'सिस्टम प्रबंधन'],
    language: ['اللغة', 'Language', 'भाषा'],
    admin: ['مدير النظام', 'System administrator', 'सिस्टम प्रशासक'],
    welcome: ['لوحة مدير النظام', 'Admin dashboard', 'प्रशासक डैशबोर्ड'],
    lead: [
      'تابع مزارع بيّاض وأدر اشتراكاتها من مكان واحد.',
      'Manage farms and subscriptions across Bayyad.',
      'बय्याद के सभी फ़ार्म और उनकी सदस्यताएँ एक जगह प्रबंधित करें।',
    ],
    login: ['تسجيل الدخول', 'Sign in', 'साइन इन करें'],
    adminOnly: [
      'استخدم حساب مدير النظام المخصص لإدارة جميع المزارع.',
      'Use your system administrator account to manage all farms.',
      'सभी फ़ार्म प्रबंधित करने के लिए अपने सिस्टम प्रशासक खाते से साइन इन करें।',
    ],
    logout: ['تسجيل الخروج', 'Sign out', 'साइन आउट करें'],
    setup: ['إنشاء حساب مدير النظام', 'Create system administrator', 'सिस्टम प्रशासक खाता बनाएँ'],
    setupHelp: [
      'ستجد رمز الإعداد في ملف {file} على الخادم بعد تشغيل {command}.',
      'Find the setup code in {file} on the server after running {command}.',
      'सर्वर पर {command} चलाने के बाद सेटअप कोड {file} में मिलेगा।',
    ],
    code: ['رمز الإعداد', 'Setup code', 'सेटअप कोड'],
    back: ['العودة إلى تطبيق المزرعة', 'Back to the farm app', 'फ़ार्म ऐप पर वापस जाएँ'],
    username: ['اسم المستخدم', 'Username', 'उपयोगकर्ता नाम'],
    password: ['كلمة المرور', 'Password', 'पासवर्ड'],
    adminPassword: [
      'كلمة المرور (12 حرفًا على الأقل)',
      'Password (at least 12 characters)',
      'पासवर्ड (कम से कम 12 अक्षर)',
    ],
    changePassword: ['تغيير كلمة المرور', 'Change password', 'पासवर्ड बदलें'],
    current: ['كلمة المرور الحالية', 'Current password', 'वर्तमान पासवर्ड'],
    newPassword: [
      'كلمة المرور الجديدة (12 حرفًا على الأقل)',
      'New password (at least 12 characters)',
      'नया पासवर्ड (कम से कम 12 अक्षर)',
    ],
    farms: ['المزارع', 'Farms', 'फ़ार्म'],
    'renewal-history': ['سجل طلبات التجديد', 'Renewal history', 'नवीनीकरण इतिहास'],
    renewalLog: ['سجل طلبات تجديد الاشتراك', 'Subscription renewal history', 'सदस्यता नवीनीकरण का इतिहास'],
    allFarms: ['جميع المزارع', 'All farms', 'सभी फ़ार्म'],
    requestStatus: ['حالة الطلب', 'Request status', 'अनुरोध की स्थिति'],
    requestedBy: ['مقدّم الطلب', 'Requested by', 'अनुरोधकर्ता'],
    requestedAt: ['تاريخ الطلب', 'Request date', 'अनुरोध की तारीख'],
    requestedFrom: ['تاريخ الطلب من', 'Requested from', 'अनुरोध की तारीख से'],
    requestedTo: ['تاريخ الطلب حتى', 'Requested through', 'अनुरोध की तारीख तक'],
    invalidPeriod: [
      'يجب ألا يسبق تاريخ النهاية تاريخ البداية.',
      'The end date cannot be earlier than the start date.',
      'अंतिम तारीख शुरुआती तारीख से पहले नहीं हो सकती।',
    ],
    invalidDate: [
      'اختر تاريخًا صالحًا بين عامي 2000 و2099.',
      'Choose a valid date between 2000 and 2099.',
      '2000 से 2099 के बीच की कोई मान्य तारीख चुनें।',
    ],
    exportExcel: ['تصدير Excel', 'Export Excel', 'Excel निर्यात करें'],
    exportPDF: ['تصدير PDF', 'Export PDF', 'PDF निर्यात करें'],
    exporting: ['جارٍ التصدير…', 'Exporting…', 'निर्यात हो रहा है…'],
    resolvedAt: ['تاريخ القرار', 'Decision date', 'निर्णय की तारीख'],
    rejectionReason: ['سبب الرفض', 'Reason for declining', 'अस्वीकृति का कारण'],
    underReview: ['قيد المراجعة', 'Pending', 'समीक्षाधीन'],
    approved: ['مقبول', 'Approved', 'स्वीकृत'],
    declined: ['مرفوض', 'Declined', 'अस्वीकृत'],
    noRequests: [
      'لا توجد طلبات تجديد حتى الآن.',
      'No renewal requests yet.',
      'अभी तक कोई नवीनीकरण अनुरोध नहीं है।',
    ],
    noRequestsMatch: [
      'لا توجد طلبات تجديد تطابق التصفية.',
      'No matching renewal requests.',
      'फ़िल्टर से मेल खाने वाला कोई नवीनीकरण अनुरोध नहीं है।',
    ],
    historyPage: ['صفحة {page} من {pages}', 'Page {page} of {pages}', 'पृष्ठ {page} / {pages}'],
    activity: ['سجل النشاط', 'Activity log', 'गतिविधि लॉग'],
    'email-log': ['سجل البريد', 'Email log', 'ईमेल लॉग'],
    emailLogTitle: ['سجل رسائل البريد الإلكتروني', 'Outgoing email log', 'भेजे गए ईमेल का लॉग'],
    emailHint: [
      'تعني «تم الإرسال» أن خادم SMTP قبِل الرسالة. لا يضمن ذلك وصولها إلى صندوق الوارد.',
      '“Sent” means the SMTP server accepted the email. Inbox delivery is not guaranteed.',
      '“भेजा गया” का मतलब है कि SMTP सर्वर ने ईमेल स्वीकार कर लिया है। इनबॉक्स में पहुँचना तय नहीं है।',
    ],
    emailRecipient: ['المستلم', 'Recipient', 'प्राप्तकर्ता'],
    emailSearch: [
      'ابحث بعنوان البريد أو جزء منه',
      'Search all or part of an email address',
      'पूरा ईमेल पता या उसका हिस्सा खोजें',
    ],
    emailType: ['نوع الرسالة', 'Message type', 'संदेश का प्रकार'],
    allEmailTypes: ['جميع الأنواع', 'All message types', 'सभी प्रकार'],
    emailTest: ['رسالة تجريبية', 'Test email', 'टेस्ट ईमेल'],
    emailReset: ['رمز استعادة كلمة المرور', 'Password reset code', 'पासवर्ड रीसेट कोड'],
    emailChanged: ['إشعار تغيير كلمة المرور', 'Password change notice', 'पासवर्ड बदलने की सूचना'],
    emailStatus: ['حالة الإرسال', 'Send status', 'भेजने की स्थिति'],
    emailSent: ['تم الإرسال', 'Sent', 'भेजा गया'],
    emailFailed: ['فشل الإرسال', 'Failed', 'विफल'],
    emailPending: ['قيد الإرسال', 'Sending', 'भेजा जा रहा है'],
    emailFailure: ['سبب الفشل', 'Failure reason', 'विफलता का कारण'],
    emailDate: ['تاريخ الإرسال', 'Send date', 'भेजने की तारीख'],
    emailAttempt: ['وقت المحاولة', 'Attempt time', 'प्रयास का समय'],
    noEmails: [
      'ستظهر هنا محاولات إرسال البريد الإلكتروني.',
      'Email attempts will appear here.',
      'ईमेल भेजने के प्रयास यहाँ दिखाई देंगे।',
    ],
    noEmailsMatch: [
      'لا توجد رسائل تطابق التصفية.',
      'No matching emails.',
      'फ़िल्टर से मेल खाने वाला कोई ईमेल नहीं है।',
    ],
    emailRetryOf: ['إعادة للرسالة {id}', 'Resend of {id}', '{id} को फिर भेजा'],
    resendEmail: ['إعادة الإرسال', 'Resend', 'फिर भेजें'],
    resendUnavailable: [
      'الإرسال جارٍ أو لم يعد الحساب أو عنوانه صالحًا.',
      'Sending in progress, or the account or email address is no longer valid.',
      'ईमेल भेजा जा रहा है या खाता या ईमेल पता अब मान्य नहीं है।',
    ],
    resendTitle: ['تأكيد إعادة الإرسال', 'Confirm resend', 'फिर से भेजने की पुष्टि करें'],
    resendTest: [
      'سيُرسل النظام رسالة تجريبية جديدة باستخدام إعدادات SMTP المحفوظة حاليًا، حتى لو كان إرسال الرموز متوقفًا.',
      'A new test email will use the currently saved SMTP settings, even if reset codes are disabled.',
      'रीसेट कोड बंद होने पर भी नया टेस्ट ईमेल मौजूदा सहेजी गई SMTP सेटिंग से भेजा जाएगा।',
    ],
    resendReset: [
      'سيُرسل النظام رمز استعادة جديدًا إلى هذا العنوان. سيتوقف الرمز السابق عن العمل.',
      'A new password reset code will be sent to this address. The previous code will expire.',
      'इस पते पर नया पासवर्ड रीसेट कोड भेजा जाएगा। पुराना कोड काम करना बंद कर देगा।',
    ],
    resendChanged: [
      'سيُرسل النظام نسخة من إشعار تغيير كلمة المرور. ستبقى كلمة المرور الحالية كما هي.',
      'A copy of the password change notice will be sent. The current password will stay the same.',
      'पासवर्ड बदलने की सूचना की एक प्रति भेजी जाएगी। मौजूदा पासवर्ड वही रहेगा।',
    ],
    resentReset: [
      'قبِل خادم البريد الرسالة التي تحتوي على رمز الاستعادة الجديد.',
      'The mail server accepted the new password reset email.',
      'मेल सर्वर ने नए पासवर्ड रीसेट कोड वाला ईमेल स्वीकार कर लिया है।',
    ],
    resentChanged: [
      'قبِل خادم البريد نسخة إشعار تغيير كلمة المرور.',
      'The mail server accepted the copy of the password change notice.',
      'मेल सर्वर ने पासवर्ड बदलने की सूचना की प्रति स्वीकार कर ली है।',
    ],
    resendUnknown: [
      'تعذّر التأكد من نتيجة الإرسال. راجع السجل قبل إعادة المحاولة.',
      'Could not confirm the send result. Check the log before trying again.',
      'ईमेल भेजने की पुष्टि नहीं हो सकी। फिर कोशिश करने से पहले लॉग देखें।',
    ],
    smtp: ['البريد الإلكتروني', 'Email', 'ईमेल'],
    smtpTitle: ['إعدادات البريد الإلكتروني (SMTP)', 'Email settings (SMTP)', 'ईमेल सेटिंग (SMTP)'],
    smtpServer: ['خادم الإرسال', 'Outgoing mail server', 'आउटगोइंग मेल सर्वर'],
    smtpHost: ['عنوان خادم SMTP', 'SMTP host', 'SMTP होस्ट'],
    smtpPort: ['المنفذ', 'Port', 'पोर्ट'],
    smtpSecurity: ['تشفير الاتصال', 'Connection security', 'कनेक्शन की सुरक्षा'],
    smtpFrom: ['بريد المرسل', 'Sender email', 'प्रेषक का ईमेल'],
    smtpAuth: [
      'اترك الحقلين فارغين إذا كان الخادم لا يتطلب تسجيل الدخول.',
      'Leave both fields blank if the server does not require sign-in.',
      'अगर सर्वर पर साइन इन करना ज़रूरी नहीं है तो दोनों फ़ील्ड खाली छोड़ दें।',
    ],
    smtpKeepPassword: [
      'اترك كلمة المرور فارغة للاحتفاظ بالمحفوظة. امسح اسم المستخدم أيضًا لإلغاء المصادقة.',
      'Leave the password blank to keep the saved one. Clear the username too to remove authentication.',
      'सहेजा हुआ पासवर्ड रखने के लिए पासवर्ड खाली छोड़ें। प्रमाणीकरण हटाने के लिए उपयोगकर्ता नाम भी हटाएँ।',
    ],
    smtpNeedPassword: [
      'أدخل كلمة المرور مجددًا عند تغيير الخادم أو المنفذ أو التشفير أو اسم المستخدم.',
      'Re-enter the password when changing the host, port, security or username.',
      'होस्ट, पोर्ट, सुरक्षा या उपयोगकर्ता नाम बदलने पर पासवर्ड फिर दर्ज करें।',
    ],
    smtpEnable: ['إرسال رموز استعادة كلمة المرور', 'Send password reset codes', 'पासवर्ड रीसेट कोड भेजें'],
    smtpScope: [
      'تسري التغييرات على جميع المزارع فور الحفظ.',
      'Changes apply to all farms as soon as you save.',
      'सहेजते ही बदलाव सभी फ़ार्म पर लागू होंगे।',
    ],
    smtpState: ['الحالة الحالية', 'Current status', 'वर्तमान स्थिति'],
    smtpOn: ['إرسال الرموز مفعّل', 'Reset codes enabled', 'रीसेट कोड चालू हैं'],
    smtpOff: ['إرسال الرموز متوقف', 'Reset codes disabled', 'रीसेट कोड बंद हैं'],
    smtpDatabase: [
      'الإعدادات المحفوظة في لوحة الإدارة',
      'Settings saved in the admin dashboard',
      'प्रशासक डैशबोर्ड में सहेजी गई सेटिंग',
    ],
    smtpEnvironment: [
      'الإعدادات من بيئة الخادم',
      'Settings from the server environment',
      'सर्वर एनवायरनमेंट की सेटिंग',
    ],
    smtpNone: [
      'لم تُضبط إعدادات الإرسال بعد.',
      'Email delivery has not been set up yet.',
      'ईमेल भेजने की सेटिंग अभी नहीं की गई है।',
    ],
    smtpDirty: ['تغييرات غير محفوظة', 'Unsaved changes', 'बदलाव सहेजे नहीं गए हैं'],
    smtpSave: ['حفظ الإعدادات', 'Save settings', 'सेटिंग सहेजें'],
    smtpSaving: ['جارٍ الحفظ…', 'Saving…', 'सहेजा जा रहा है…'],
    smtpTest: ['اختبار الإرسال', 'Test email delivery', 'ईमेल भेजकर जाँचें'],
    smtpTestHint: [
      'تستخدم الرسالة التجريبية القيم المدخلة دون حفظها، حتى عند إيقاف إرسال الرموز.',
      'The test uses the current fields without saving them, even when reset codes are disabled.',
      'रीसेट कोड बंद होने पर भी मौजूदा सेटिंग सहेजे बिना उनसे ईमेल भेजकर जाँच कर सकते हैं।',
    ],
    smtpRecipient: ['بريد المستلم', 'Recipient email', 'प्राप्तकर्ता का ईमेल'],
    smtpSend: ['إرسال رسالة تجريبية', 'Send test email', 'टेस्ट ईमेल भेजें'],
    smtpSending: ['جارٍ الإرسال…', 'Sending…', 'भेजा जा रहा है…'],
    smtpAccepted: [
      'قبل الخادم الرسالة التجريبية. تحقّق من وصولها إلى بريد المستلم.',
      'The server accepted the test email. Check the recipient’s inbox.',
      'सर्वर ने टेस्ट ईमेल स्वीकार कर लिया है। प्राप्तकर्ता का इनबॉक्स जाँचें।',
    ],
    overview: ['المزارع والاشتراكات', 'Farms and subscriptions', 'फ़ार्म और सदस्यताएँ'],
    refresh: ['تحديث', 'Refresh', 'रीफ़्रेश करें'],
    total: ['إجمالي المزارع', 'Total farms', 'कुल फ़ार्म'],
    accessible: ['متاحة للدخول', 'With access', 'प्रवेश उपलब्ध'],
    expiring: ['تنتهي خلال 7 أيام', 'Expiring within 7 days', '7 दिनों में समाप्त'],
    pending: ['طلبات تجديد معلّقة', 'Pending renewals', 'लंबित नवीनीकरण अनुरोध'],
    received: [
      'وصل طلب تجديد من {farm}',
      'New renewal request from {farm}',
      '{farm} से नवीनीकरण का नया अनुरोध आया है',
    ],
    receivedMany: ['وصلت طلبات تجديد جديدة', 'New renewal requests received', 'नवीनीकरण के नए अनुरोध आए हैं'],
    'renewal-request': ['طلب تجديد', 'Renewal request', 'नवीनीकरण का अनुरोध'],
    review: ['مراجعة الطلب', 'Review request', 'अनुरोध देखें'],
    requestHint: [
      'للموافقة، مدّد الاشتراك أو اختر خطة بلا مدة محددة ثم احفظ التغييرات.',
      'To approve, extend the subscription or choose Unlimited, then save.',
      'स्वीकृति के लिए सदस्यता की अवधि बढ़ाएँ या असीमित प्लान चुनें, फिर सहेजें।',
    ],
    suspendedHint: [
      'ستبقى المزرعة موقوفة بعد التجديد حتى تعيد تفعيلها.',
      'This farm will stay suspended after renewal until you enable it.',
      'नवीनीकरण के बाद भी फ़ार्म तब तक निलंबित रहेगा जब तक आप इसे सक्षम नहीं करते।',
    ],
    decline: ['رفض طلب التجديد', 'Decline renewal request', 'नवीनीकरण अनुरोध अस्वीकार करें'],
    declineHint: [
      'سيظهر الرفض لمالك المزرعة، وسيبقى الاشتراك الحالي وتاريخ انتهائه كما هما.',
      'The farm owner will see that you declined the request. The current subscription and its end date will stay the same.',
      'फ़ार्म के मालिक को अनुरोध अस्वीकार होने की जानकारी दिखेगी। मौजूदा सदस्यता और उसकी समाप्ति तिथि वही रहेंगी।',
    ],
    declineReason: [
      'سبب رفض طلب التجديد (اختياري)',
      'Reason for declining the renewal (optional)',
      'नवीनीकरण का अनुरोध अस्वीकार करने का कारण (वैकल्पिक)',
    ],
    reasonHint: [
      'سيظهر هذا النص لمالك المزرعة كما كتبته.',
      'The farm owner will see this message as written.',
      'फ़ार्म के मालिक को यह संदेश जैसा लिखा गया है वैसा ही दिखेगा।',
    ],
    lastDeclineReason: [
      'سبب رفض آخر طلب تجديد',
      'Reason the last renewal request was declined',
      'पिछला नवीनीकरण अनुरोध अस्वीकार करने का कारण',
    ],
    cancelPending: [
      'سيؤدي الإلغاء أيضًا إلى رفض طلب التجديد المعلّق.',
      'Cancelling also declines the pending renewal request.',
      'सदस्यता रद्द करने से लंबित नवीनीकरण अनुरोध भी अस्वीकार हो जाएगा।',
    ],
    suspended: ['موقوفة', 'Suspended', 'निलंबित'],
    enabled: ['مفعّلة', 'Enabled', 'सक्षम'],
    all: ['جميع الحالات', 'All statuses', 'सभी स्थितियाँ'],
    active: ['اشتراك ساري', 'Active subscription', 'सक्रिय सदस्यता'],
    scheduled: ['لم يبدأ بعد', 'Scheduled', 'आगामी'],
    cancelled: ['اشتراك ملغى', 'Cancelled', 'रद्द'],
    expired: ['اشتراك منتهٍ', 'Expired', 'समाप्त'],
    plans: ['جميع الخطط', 'All plans', 'सभी प्लान'],
    plan: ['خطة الاشتراك', 'Plan', 'सदस्यता प्लान'],
    unlimited: ['بلا مدة محددة', 'Unlimited', 'असीमित'],
    trial: ['تجريبية', 'Trial', 'ट्रायल'],
    monthly: ['شهرية', 'Monthly', 'मासिक'],
    annual: ['سنوية', 'Annual', 'वार्षिक'],
    custom: ['مدة مخصصة', 'Custom period', 'कस्टम अवधि'],
    search: ['بحث بالاسم أو الرمز أو المالك', 'Search farm, code or owner', 'फ़ार्म, कोड या मालिक खोजें'],
    clear: ['مسح عوامل التصفية', 'Clear filters', 'फ़िल्टर हटाएँ'],
    results: ['{from}–{to} من {total}', '{from}–{to} of {total}', 'कुल {total} में से {from}–{to}'],
    prev: ['السابق', 'Previous', 'पिछला'],
    next: ['التالي', 'Next', 'अगला'],
    noMatch: ['لا توجد مزارع تطابق البحث', 'No matching farms', 'कोई फ़ार्म नहीं मिला'],
    empty: [
      'أنشئ المزرعة الأولى لإضافة مالك وتحديد خطة اشتراكه.',
      'Create the first farm to set up an owner and a subscription.',
      'मालिक और सदस्यता जोड़ने के लिए पहला फ़ार्म बनाएँ।',
    ],
    noActivity: [
      'ستظهر هنا تغييرات المزارع والاشتراكات.',
      'Farm and subscription changes will appear here.',
      'फ़ार्म और सदस्यता में बदलाव यहाँ दिखाई देंगे।',
    ],
    farm: ['المزرعة', 'Farm', 'फ़ार्म'],
    farmName: ['اسم المزرعة', 'Farm name', 'फ़ार्म का नाम'],
    owner: ['المالك', 'Owner', 'मालिक'],
    users: ['المستخدمون', 'Users', 'उपयोगकर्ता'],
    status: ['حالة المزرعة', 'Farm status', 'फ़ार्म की स्थिति'],
    actions: ['الإجراءات', 'Actions', 'कार्रवाइयाँ'],
    start: ['تاريخ البدء', 'Start date', 'आरंभ तिथि'],
    end: ['تاريخ الانتهاء', 'End date', 'समाप्ति तिथि'],
    subscription: ['الاشتراك', 'Subscription', 'सदस्यता'],
    time: ['التاريخ والوقت', 'Date and time', 'दिनांक और समय'],
    actor: ['بواسطة', 'By', 'द्वारा'],
    action: ['الإجراء', 'Action', 'कार्रवाई'],
    create: ['إنشاء مزرعة', 'Create farm', 'फ़ार्म बनाएँ'],
    activate: ['تفعيل', 'Activate', 'सक्रिय करें'],
    suspend: ['إيقاف', 'Suspend', 'निलंबित करें'],
    suspendFarm: ['إيقاف المزرعة', 'Suspend farm', 'फ़ार्म निलंबित करें'],
    activateFarm: ['تفعيل المزرعة', 'Activate farm', 'फ़ार्म सक्रिय करें'],
    suspendHint: [
      'سيُمنع جميع مستخدمي هذه المزرعة من الدخول وتنتهي جلساتهم الحالية. تبقى البيانات ومدة الاشتراك محفوظة.',
      'This ends current sessions and blocks access for everyone on this farm. Data and subscription dates are preserved.',
      'इस फ़ार्म के सभी सत्र समाप्त हो जाएँगे और प्रवेश बंद होगा। डेटा और सदस्यता की तिथियाँ सुरक्षित रहेंगी।',
    ],
    activateHint: [
      'يمكن للمستخدمين تسجيل الدخول عند تفعيل المزرعة إذا كان الاشتراك ساريًا.',
      'Users can sign in once the farm is enabled and its subscription is active.',
      'फ़ार्म सक्षम होने और सदस्यता सक्रिय होने पर उपयोगकर्ता साइन इन कर सकेंगे।',
    ],
    blocked: [
      'يتطلب الدخول تفعيل المزرعة وسريان الاشتراك معًا.',
      'Access requires both an enabled farm and an active subscription.',
      'प्रवेश के लिए फ़ार्म सक्षम और सदस्यता सक्रिय होनी चाहिए।',
    ],
    tenant: ['رمز المزرعة', 'Farm code', 'फ़ार्म कोड'],
    tenantHelp: [
      'من 3 إلى 40 حرفًا إنجليزيًا أو رقمًا، ويمكن الفصل بشرطة.',
      '3–40 English letters or digits. Hyphens can separate words.',
      '3 से 40 अंग्रेज़ी अक्षर या अंक। शब्दों के बीच हाइफ़न लगा सकते हैं।',
    ],
    account: ['حساب المالك', 'Owner account', 'मालिक का खाता'],
    ownerName: ['اسم المالك', 'Owner name', 'मालिक का नाम'],
    ownerEmail: ['البريد الإلكتروني للمالك', 'Owner email', 'मालिक का ईमेल'],
    ownerEmailHelp: [
      'يستخدم المالك هذا البريد للدخول واستعادة كلمة المرور. تأكّد من صحة العنوان قبل الحفظ.',
      'The owner will use this email to sign in and reset their password. Check the address before saving.',
      'मालिक इस ईमेल से साइन इन कर सकेंगे और पासवर्ड रीसेट कर सकेंगे। सहेजने से पहले पता जाँच लें।',
    ],
    ownerPassword: [
      'كلمة مرور المالك (10 أحرف على الأقل)',
      'Owner password (at least 10 characters)',
      'मालिक का पासवर्ड (कम से कम 10 अक्षर)',
    ],
    ownerLanguage: ['لغة المالك', 'Owner language', 'मालिक की भाषा'],
    manage: ['إدارة الاشتراك', 'Manage subscription', 'सदस्यता प्रबंधित करें'],
    dates: [
      'تُحتسب المدة حتى نهاية يوم الانتهاء بتوقيت الرياض.',
      'Access runs through the end of the last day, Riyadh time.',
      'अवधि रियाद समय के अनुसार अंतिम दिन की समाप्ति तक है।',
    ],
    riyadh: ['بتوقيت الرياض', 'Riyadh time', 'रियाद का समय'],
    invalid: [
      'يجب ألا يسبق تاريخ الانتهاء تاريخ البدء.',
      'The end date cannot be before the start date.',
      'समाप्ति तिथि आरंभ तिथि से पहले नहीं हो सकती।',
    ],
    renew: ['تجديد الاشتراك', 'Renew subscription', 'सदस्यता नवीनीकृत करें'],
    renewalHint: [
      'راجع تواريخ الاشتراك الجديدة ثم احفظ التجديد.',
      'Review the new dates, then save the renewal.',
      'नई तिथियाँ जाँचें, फिर नवीनीकरण सहेजें।',
    ],
    saveRenewal: ['حفظ التجديد', 'Save renewal', 'नवीनीकरण सहेजें'],
    cancel: ['إلغاء الاشتراك', 'Cancel subscription', 'सदस्यता रद्द करें'],
    cancelHint: [
      'سينتهي وصول مستخدمي هذه المزرعة فور إلغاء الاشتراك. يمكن استعادة الوصول بتجديده إذا كانت المزرعة مفعّلة.',
      'Cancelling ends access immediately. Renewing restores access if the farm is enabled.',
      'रद्द करने से तुरंत प्रवेश बंद होगा। फ़ार्म सक्षम होने पर नवीनीकरण से प्रवेश फिर मिलेगा।',
    ],
    datesBlock: [
      'هذه المدة لا تشمل اليوم. سيتوقف دخول المستخدمين عند الحفظ.',
      'These dates exclude today. Saving will block access.',
      'इन तिथियों में आज शामिल नहीं है। सहेजने पर प्रवेश बंद हो जाएगा।',
    ],
    save: ['حفظ التغييرات', 'Save changes', 'बदलाव सहेजें'],
    close: ['إغلاق', 'Close', 'बंद करें'],
    return: ['رجوع', 'Back', 'वापस'],
    saved: ['حُفظت التغييرات', 'Changes saved', 'बदलाव सहेजे गए'],
    created: [
      'تم إنشاء المزرعة وحساب المالك',
      'Farm and owner account created',
      'फ़ार्म और मालिक का खाता बनाया गया',
    ],
    partial: [
      'أُنشئت المزرعة. يمكن للمالك استكمال الترجمات الناقصة من الإعدادات.',
      'Farm created. The owner can complete missing translations in Settings.',
      'फ़ार्म बन गया है। मालिक सेटिंग्स में छूटे हुए अनुवाद पूरे कर सकते हैं।',
    ],
    restore: ['استعادة الاشتراك', 'Restore subscription', 'सदस्यता बहाल करें'],
    edit: ['تعديل الاشتراك', 'Update subscription', 'सदस्यता बदलें'],
    stale: [
      'تغيّرت البيانات. احتفظ بمسودتك ثم أعد فتح المحرّر لمراجعة أحدث نسخة.',
      'The record changed. Copy your draft and reopen the editor to review the latest version.',
      'रिकॉर्ड बदल गया है। अपना मसौदा कॉपी करें और नया संस्करण देखने के लिए संपादक दोबारा खोलें।',
    ],
    loading: ['جارٍ التحميل…', 'Loading…', 'लोड हो रहा है…'],
    error: [
      'تعذّر الاتصال بالخادم. حاول مرة أخرى.',
      'Unable to reach the server. Try again.',
      'सर्वर से संपर्क नहीं हुआ। फिर कोशिश करें।',
    ],
    expiredSession: [
      'انتهت جلسة المدير. سجّل الدخول مجددًا.',
      'Your administrator session ended. Sign in again.',
      'आपका प्रशासक सत्र समाप्त हो गया है। फिर से साइन इन करें।',
    ],
    retry: ['إعادة المحاولة', 'Retry', 'फिर कोशिश करें'],
  };
  let lang = Object.hasOwn(languages, document.documentElement.lang) ? document.documentElement.lang : 'ar';
  const t = (key, params = {}) =>
    copy[key][{ ar: 0, en: 1, hi: 2 }[lang]].replace(/\{(\w+)\}/g, (_, k) => params[k]);
  const escape = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const locale = () => ({ ar: 'ar-SA-u-ca-gregory-nu-latn', en: 'en-GB', hi: 'hi-IN' })[lang];
  const byId = (id) => document.getElementById(id);
  const plans = ['unlimited', 'trial', 'monthly', 'annual', 'custom'];
  const size = 12;
  let admin,
    data,
    setup,
    busy = false,
    page = 0,
    view = 'farms',
    noticeTimer;
  const historyFields = ['tenant', 'status', 'from', 'to'];
  const historyFilter = { tenant: '', status: '', from: '', to: '', page: 1 };
  const emailFilter = { recipient: '', type: '', status: '', page: 1 };
  const emailTypes = {
    test: ['emailTest', 'resendTest', 'smtpAccepted'],
    reset: ['emailReset', 'resendReset', 'resentReset'],
    changed: ['emailChanged', 'resendChanged', 'resentChanged'],
  };
  const emailStates = {
    sent: ['emailSent', 'green'],
    failed: ['emailFailed', 'red'],
    pending: ['emailPending', 'gold'],
  };
  let emailRows = [],
    emailSearchTimer;
  let historyRequest,
    historyExport,
    canExport = false;
  const requestStates = {
    pending: ['underReview', 'gold'],
    approved: ['approved', 'green'],
    declined: ['declined', 'red'],
  };
  let query = '',
    status = '',
    plan = '';
  const paths = {
    logo: 'M12 2C8.5 2 4 10 4 14a8 8 0 0 0 16 0C20 10 15.5 2 12 2ZM8 15l3-3 2 2 3-4',
    globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
    lock: 'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4m-4 5v2',
    logout: 'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
    farm: 'M2 10 12 3l10 7m-18-1v12h16V9M9 21v-8h6v8M8 9h8',
    activity: 'M3 10a9 9 0 1 1 2 8M3 5v6h6m3-4v5l3 2',
    check: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm5 0 3 3 5-6',
    pause: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm7-3v6m4-6v6',
    date: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4m-9 7h2m3 0h2M7 17h2',
    search: 'M3 10a7 7 0 1 1 14 0 7 7 0 1 1-14 0Zm12 5 6 6',
    plus: 'M12 5v14M5 12h14',
    close: 'M6 6l12 12M6 18 18 6',
    refresh: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6m6 4a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
    download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
    mail: 'M2 5h20v14H2zM2 6l10 7 10-7',
    send: 'M21 3 3 10l8 3 3 8zM11 13 21 3',
  };
  const icon = (name) =>
    name ? `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>` : '';
  const btn = (action, label, ico = '', style = '') =>
    `<button type="button" data-action="${action}" class="btn ${style}">${icon(ico)}${t(label)}</button>`;
  const iconBtn = (action, label, ico) =>
    `<button type="button" class="btn icon-only ghost" data-action="${action}" aria-label="${t(label)}" title="${t(label)}">${icon(ico)}</button>`;
  const options = (choices, value) =>
    choices
      .map(
        (key) => `<option value="${key}" ${value === key ? 'selected' : ''}>${languages[key] || t(key)}</option>`,
      )
      .join('');
  const langOptions = (value) => options(Object.keys(languages), value);
  const langPicker = () =>
    `<label class="adm-language">${icon('globe')}<select id="admin-language" aria-label="${t('language')}">${langOptions(lang)}</select></label>`;
  const brand = () =>
    `<div class="adm-brand"><span class="brandmark">${icon('logo')}</span><div><strong>${t('brand')}</strong><small>${t('console')}</small></div></div>`;
  const input = (name, label, attrs = '') =>
    `<div class="field"><label for="adm-${name}">${t(label)}</label><input id="adm-${name}" name="${name}" required ${attrs}></div>`;
  const username = (auth = false) =>
    input(
      'username',
      'username',
      `dir="ltr" autocapitalize="none" minlength="3" maxlength="40" autocomplete="${auth ? 'username' : 'off'}"`,
    );
  const password = (label, min = 12) =>
    input(
      'password',
      label,
      `type="password" dir="ltr" maxlength="200" minlength="${min}" autocomplete="new-password"`,
    );
  const errorBox = '<div class="form-error" role="alert"></div>';
  const submit = (label, style = 'primary') => `<button type="submit" class="btn ${style}">${t(label)}</button>`;
  const backLink = () => `<a href="/" class="adm-back">${icon('farm')}${t('back')}</a>`;

  async function api(endpoint, body, signal) {
    let response, result;
    try {
      response = await fetch('/api/admin/' + endpoint, {
        signal,
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        headers: { 'X-Farm-Language': lang, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: JSON.stringify(body),
      });
      result = await response.json();
    } catch {
      throw Error(t('error'));
    }
    if (!response.ok) throw Object.assign(Error(result.error || t('error')), { status: response.status });
    if (response.headers.get('X-Farm-Translation') === 'partial') result.partial = true;
    return result;
  }
  function localize(value) {
    lang = Object.hasOwn(languages, value) ? value : lang;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('welcome') + ' · ' + t('brand');
  }
  function notice(message, bad = false) {
    clearTimeout(noticeTimer);
    root.querySelector('.toast')?.remove();
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' error' : '');
    el.setAttribute('role', bad ? 'alert' : 'status');
    el.textContent = message;
    root.append(el);
    noticeTimer = setTimeout(() => el.remove(), 5500);
  }
  function login() {
    clearTimeout(emailSearchTimer);
    emailRows = [];
    Object.assign(emailFilter, { recipient: '', type: '', status: '', page: 1 });
    historyRequest?.abort();
    historyExport?.controller.abort();
    historyExport = null;
    stopRenewals();
    admin = data = null;
    query = status = plan = '';
    view = 'farms';
    for (const key of historyFields) historyFilter[key] = '';
    historyFilter.page = 1;
    page = 0;
    root.innerHTML = `
      <main class="adm-auth">
        <section class="adm-hero">
          ${brand()}
          <div><h1>${t('welcome')}</h1><p>${t('lead')}</p></div>
          <svg class="adm-land" viewBox="0 0 640 245" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.6" aria-hidden="true">
            <circle cx="195" cy="85" r="45" fill="#e2b56c" stroke="none"/>
            <path d="M0 96Q84 49 222 143M0 145Q190 114 640 246M122 139Q370 62 640 146M288 155Q500 100 640 165M365 176Q530 139 640 183M452 206Q558 165 640 201M0 164Q175 155 426 245M0 190Q150 178 300 245M0 217Q105 210 191 245"/>
            <path fill="#173e32" d="M328 114V60l50-20 159 25v51L393 128ZM328 60l-12 27 62-23 34 28-19-20-15-32M317 87l11-4v31l65 14V77l-15-13ZM350 119V93l25 4v26m-25-30 25 30m-25-4 25-22M393 77l155 13-11-25M437 111V94l29 3v12ZM481 108V97l28 2v7Z"/>
          </svg>
        </section>
        <section class="adm-auth-area">
          <div class="adm-auth-form">
            <div class="adm-row"><span class="adm-secure">${icon('lock')}${t('admin')}</span>${langPicker()}</div>
            <h2>${t(setup ? 'setup' : 'login')}</h2>
            <p>${setup ? t('setupHelp', { file: '<bdi class="mono">.admin-setup.txt</bdi>', command: '<bdi class="mono">pnpm admin:setup</bdi>' }) : t('adminOnly')}</p>
            <form id="admin-${setup ? 'setup' : 'login'}">
              ${setup ? input('code', 'code', 'type="password" dir="ltr" autocomplete="one-time-code"') : ''}
              ${username(true)}
              ${setup ? password('adminPassword') : input('password', 'password', 'type="password" dir="ltr" autocomplete="current-password"')}
              ${errorBox}${submit(setup ? 'setup' : 'login')}
            </form>
            ${backLink()}
          </div>
        </section>
      </main>`;
  }
  function date(value, time = false) {
    if (!value) return '—';
    const day = new Date(value);
    if (Number.isNaN(day.getTime())) return '—';
    return new Intl.DateTimeFormat(locale(), {
      timeZone: 'Asia/Riyadh',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(day);
  }
  const shift = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
  const accessible = (row) => row.active && row.subscriptionStatus === 'active';
  const expiring = (row) => row.subscriptionStatus === 'active' && row.end && row.end <= shift(data.today, 7);
  const pending = (row) => row.renewal?.status === 'pending';
  const match = (row, key) => {
    if (!key || key === 'total') return true;
    if (key === 'accessible') return accessible(row);
    if (key === 'enabled') return row.active;
    if (key === 'suspended') return !row.active;
    if (key === 'expiring') return expiring(row);
    if (key === 'pending') return pending(row);
    return row.subscriptionStatus === key;
  };
  const metrics = [
    ['total', 'farm'],
    ['accessible', 'check'],
    ['expiring', 'date'],
    ['suspended', 'pause'],
    ['pending', 'refresh'],
  ];
  function overview() {
    return `<div class="adm-stats">${metrics
      .map(
        ([key, ico]) => `
      <button type="button" data-action="filter" data-filter="${key}" aria-pressed="${(status || 'total') === key}">
        <span class="adm-ico">${icon(ico)}</span>
        <span ${key === 'pending' ? 'aria-live="polite" aria-atomic="true"' : ''}>${t(key)}<strong>${data.tenants.filter((row) => match(row, key)).length}</strong></span>
      </button>`,
      )
      .join('')}</div>`;
  }
  function farmChoices() {
    const names = new Intl.Collator(locale(), { numeric: true });
    return (
      `<option value="">${t('allFarms')}</option>` +
      [...data.tenants]
        .sort((a, b) => names.compare(a.farmName, b.farmName))
        .map(
          ({ tenant, farmName }) =>
            `<option value="${escape(tenant)}" ${tenant === historyFilter.tenant ? 'selected' : ''}>${escape(farmName)} · ${escape(tenant)}</option>`,
        )
        .join('')
    );
  }
  function emailFilters() {
    const select = (name, title, choices) => `<div class="field"><label for="email-${name}">${t(title)}</label>
      <select id="email-${name}"><option value="">${t(name === 'type' ? 'allEmailTypes' : 'all')}</option>
        ${Object.entries(choices)
          .map(
            ([key, [label]]) =>
              `<option value="${key}" ${emailFilter[name] === key ? 'selected' : ''}>${t(label)}</option>`,
          )
          .join('')}
      </select></div>`;
    return `<div class="email-filters">
        <div class="field"><label for="email-recipient">${t('emailRecipient')}</label>
          <input type="search" id="email-recipient" autocomplete="off" dir="auto" spellcheck="false" maxlength="254"
            placeholder="${t('emailSearch')}" value="${escape(emailFilter.recipient)}">
        </div>
        ${select('type', 'emailType', emailTypes)}
        ${select('status', 'emailStatus', emailStates)}
        ${btn('clear', 'clear', '', 'ghost small')}
      </div>
      <p class="caption email-hint">${t('emailHint')}</p>`;
  }
  function historyFilters() {
    const dateField = (key, label) => `<div class="field"><label for="renewal-${key}">${t(label)}</label>
      <input id="renewal-${key}" type="date" min="2000-01-01" max="2099-12-31" value="${escape(historyFilter[key])}"></div>`;
    return `<div class="renewal-filters">
      <div class="field"><label for="renewal-tenant">${t('farm')}</label>
        <select id="renewal-tenant">${farmChoices()}</select></div>
      <div class="field"><label for="renewal-status">${t('requestStatus')}</label>
      <select id="renewal-status">
        <option value="">${t('all')}</option>
        ${Object.entries(requestStates)
          .map(
            ([key, [label]]) =>
              `<option value="${key}" ${historyFilter.status === key ? 'selected' : ''}>${t(label)}</option>`,
          )
          .join('')}
      </select></div>
      ${dateField('from', 'requestedFrom')}
      ${dateField('to', 'requestedTo')}
      ${btn('clear', 'clear', '', 'ghost small')}
    </div>`;
  }
  function historyExportButtons() {
    const exportButton = (
      format,
      label,
    ) => `<button type="button" class="btn" data-action="renewal-${format}" disabled>
      ${icon('download')}<span>${t(label)}</span><span role="status">${t('exporting')}</span></button>`;
    return `<div class="actions renewal-exports">
      ${exportButton('xlsx', 'exportExcel')}
      ${exportButton('pdf', 'exportPDF')}
    </div>`;
  }
  function dashboard(smtpDraft) {
    clearTimeout(emailSearchTimer);
    emailRows = [];
    historyRequest?.abort();
    const tabs = {
      farms: 'farm',
      'renewal-history': 'date',
      activity: 'activity',
      smtp: 'mail',
      'email-log': 'send',
    };
    const title = {
      farms: 'overview',
      'renewal-history': 'renewalLog',
      activity: 'activity',
      smtp: 'smtpTitle',
      'email-log': 'emailLogTitle',
    }[view];
    root.innerHTML = `
      <header class="adm-header"><div class="adm-wrap">
        ${brand()}
        <nav aria-label="${t('console')}">${Object.entries(tabs)
          .map(
            ([key, ico]) =>
              `<button type="button" data-action="${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(ico)}${t(key)}</button>`,
          )
          .join('')}</nav>
        <div class="adm-tools">${langPicker()}<span class="adm-user" dir="ltr">${escape(admin.username)}</span>${iconBtn('password', 'changePassword', 'lock')}${iconBtn('logout', 'logout', 'logout')}</div>
      </div></header>
      <main class="adm-wrap">
        <div id="admin-${view}">
        <div class="adm-row adm-title">
          <div><h1>${t(title)}</h1><p><span id="adm-today">${date(data.today)}</span> · ${t('riyadh')}</p></div>
          <div class="actions">${btn('refresh', 'refresh', 'refresh')}${view === 'farms' ? btn('create', 'create', 'plus', 'primary') : view === 'renewal-history' ? historyExportButtons() : ''}</div>
        </div>
        ${
          view === 'renewal-history'
            ? historyFilters()
            : view === 'email-log'
              ? emailFilters()
              : view !== 'farms'
                ? ''
                : overview() +
                  `
          <div class="adm-row adm-filters">
            <label class="adm-find">${icon('search')}<input type="search" id="tenant-search" dir="auto" placeholder="${t('search')}" aria-label="${t('search')}" value="${escape(query)}"></label>
            <select id="tenant-status" aria-label="${t('status')}">
              <option value="">${t('all')}</option>
              <optgroup label="${t('status')}">${options(['accessible', 'enabled', 'suspended'], status)}</optgroup>
              <optgroup label="${t('subscription')}">${options(['active', 'scheduled', 'expiring', 'pending', 'expired', 'cancelled'], status)}</optgroup>
            </select>
            <select id="tenant-plan" aria-label="${t('plan')}"><option value="">${t('plans')}</option>${options(plans, plan)}</select>
            ${btn('clear', 'clear', '', 'ghost small')}
          </div>`
        }
        <section id="adm-results" aria-label="${t(view)}"></section>
        </div>
        <footer>${backLink()}${btn('password', 'changePassword', 'lock', 'small ghost')}</footer>
      </main>
      <dialog id="adm-dialog" class="dialog" aria-labelledby="adm-dialog-heading"></dialog>`;
    if (view === 'smtp') return smtpDraft ? showSmtp(smtpDraft.settings, smtpDraft) : loadSmtp();
    renderList();
  }
  const badge = (key, tone) => `<span class="adm-badge ${tone}">${t(key)}</span>`;

  async function loadSmtp() {
    const target = byId('adm-results');
    if (!byId('smtp-form')) target.innerHTML = `<div class="adm-empty" role="status">${t('loading')}</div>`;
    try {
      const { settings } = await api('smtp');
      if (target.isConnected) showSmtp(settings);
    } catch (error) {
      if (error.status === 401 || byId('smtp-form')) throw error;
      target.innerHTML = `<div class="adm-empty"><p role="alert">${escape(error.message)}</p>${btn('refresh', 'retry', 'refresh')}</div>`;
    }
  }

  function showSmtp(settings, draft) {
    const field = (name, label, attrs = '') => `<div class="field">
      <label for="smtp-${name}">${t(label)}</label>
      <input id="smtp-${name}" name="${name}" dir="ltr" spellcheck="false" autocapitalize="none" ${attrs}>
    </div>`;
    byId('adm-results').innerHTML = `
      <form id="smtp-form" class="smtp-panel" autocomplete="off" aria-labelledby="smtp-heading">
        <h2 id="smtp-heading">${icon('mail')}${t('smtpServer')}</h2>
        <div class="smtp-connection">
          ${field('host', 'smtpHost', 'required maxlength="253" placeholder="smtp.example.com"')}
          ${field('port', 'smtpPort', 'required type="number" inputmode="numeric" min="1" max="65535"')}
          <div class="field"><label for="smtp-secure">${t('smtpSecurity')}</label>
            <select id="smtp-secure" name="secure" dir="ltr">
              <option value="false">STARTTLS</option>
              <option value="true">TLS</option>
            </select>
          </div>
        </div>
        ${field('from', 'smtpFrom', 'required type="email" maxlength="254" placeholder="accounts@example.com"')}
        <div class="smtp-auth">
          ${field('user', 'username', 'maxlength="254" aria-describedby="smtp-password-help"')}
          ${field('password', 'password', 'type="password" maxlength="1024" autocomplete="new-password" aria-describedby="smtp-password-help"')}
          <p id="smtp-password-help" class="caption"></p>
        </div>
        <label class="smtp-toggle">
          <input id="smtp-enabled" name="enabled" type="checkbox" aria-describedby="smtp-scope">
          <span>${t('smtpEnable')}<small id="smtp-scope">${t('smtpScope')}</small></span>
        </label>
        <div class="actions">
          <button id="smtp-save" type="submit" class="btn primary">${t('smtpSave')}</button>
          <span id="smtp-dirty" class="caption" role="status" hidden>${t('smtpDirty')}</span>
        </div>
        <p id="smtp-save-result" class="form-error" role="alert"></p>
      </form>
      <aside class="smtp-side">
        <section class="smtp-panel" aria-labelledby="smtp-state-label">
          <h2 id="smtp-state-label">${t('smtpState')}</h2>
          <div id="smtp-status" role="status"></div>
        </section>
        <form id="smtp-test-form" class="smtp-panel" autocomplete="off" aria-labelledby="smtp-test-heading">
          <h2 id="smtp-test-heading">${icon('send')}${t('smtpTest')}</h2>
          <p>${t('smtpTestHint')}</p>
          ${field('recipient', 'smtpRecipient', 'type="email" maxlength="254" required')}
          <button id="smtp-test" class="btn" type="submit">${t('smtpSend')}</button>
          <p id="smtp-test-result" class="form-error" role="alert"></p>
        </form>
      </aside>`;
    if (draft) byId('smtp-recipient').value = draft.recipient;
    fillSmtp(settings, draft?.values);
  }

  // Only the saved non-secret values live on the form. The password never
  // enters markup or browser storage and is emptied after a successful save.
  function fillSmtp(settings, values = settings) {
    const form = byId('smtp-form');
    form.settings = settings;
    for (const name of ['host', 'port', 'secure', 'from', 'user']) form.elements[name].value = values[name];
    form.elements.enabled.checked = values.enabled;
    form.elements.password.value = values.password ?? '';
    const source = { database: 'smtpDatabase', environment: 'smtpEnvironment', none: 'smtpNone' }[settings.source];
    const status = byId('smtp-status');
    status.dataset.enabled = String(settings.enabled);
    status.innerHTML = `${settings.enabled ? badge('smtpOn', 'green') : badge('smtpOff', 'gold')}
      <p>${t(source)}</p>${settings.from ? `<bdi dir="ltr">${escape(settings.from)}</bdi>` : ''}`;
    updateSmtp();
  }

  function smtpValues(form) {
    const fields = form.elements;
    return {
      host: fields.host.value.trim(),
      port: Number(fields.port.value),
      secure: fields.secure.value === 'true',
      from: fields.from.value.trim(),
      user: fields.user.value.trim(),
      password: fields.password.value,
      enabled: fields.enabled.checked,
    };
  }

  function updateSmtp() {
    const form = byId('smtp-form');
    const saved = form.settings,
      next = smtpValues(form);
    const sameLogin =
      saved.host === next.host.toLowerCase() &&
      ['port', 'secure', 'user'].every((key) => saved[key] === next[key]);
    const keep = saved.hasPassword && sameLogin;
    form.elements.password.required = !!next.user && !keep;
    form.elements.password.placeholder = keep ? '••••••••' : '';
    form.elements.user.required = !!next.password;
    byId('smtp-password-help').textContent = t(
      keep ? 'smtpKeepPassword' : saved.hasPassword && next.user ? 'smtpNeedPassword' : 'smtpAuth',
    );
    byId('smtp-dirty').hidden =
      sameLogin && saved.enabled === next.enabled && saved.from === next.from && !next.password;
    for (const result of byId('admin-smtp').querySelectorAll('.form-error')) result.textContent = '';
  }

  async function submitSmtp(test) {
    const form = byId('smtp-form');
    if (!form.reportValidity()) return;
    const body = { ...smtpValues(form), version: form.settings.version };
    if (test) body.recipient = byId('smtp-recipient').value.trim();
    const result = byId(test ? 'smtp-test-result' : 'smtp-save-result');
    result.setAttribute('role', 'alert');
    const button = byId(test ? 'smtp-test' : 'smtp-save');
    const controls = byId('admin-smtp').querySelectorAll('input,select,button');
    for (const el of controls) el.disabled = true;
    button.textContent = t(test ? 'smtpSending' : 'smtpSaving');
    try {
      const response = await api(test ? 'smtp/test' : 'smtp', body);
      if (!form.isConnected) return;
      if (!test) fillSmtp(response.settings);
      result.setAttribute('role', 'status');
      result.textContent = t(test ? 'smtpAccepted' : 'saved');
    } finally {
      for (const el of controls) el.disabled = false;
      button.textContent = t(test ? 'smtpSend' : 'smtpSave');
    }
  }

  const subLabel = (row) =>
    badge(
      row.subscriptionStatus,
      row.subscriptionStatus === 'scheduled' || expiring(row)
        ? 'gold'
        : row.subscriptionStatus === 'active'
          ? 'green'
          : 'red',
    );
  const farmLabel = (row) =>
    `<strong dir="auto">${escape(row.farmName)}</strong><small class="mono">${escape(row.tenant)}</small>`;
  const farmStatus = (row) => (row.active ? badge('enabled', 'green') : badge('suspended', 'red'));
  function tenantCells(row) {
    const manage = pending(row)
      ? btn('subscription', 'review', 'refresh', 'small adm-review')
      : btn('subscription', 'subscription', 'date', 'small');
    return [
      farmLabel(row),
      `<span dir="auto">${escape(row.ownerName) || '—'}</span><small class="mono">${escape(row.ownerUsername)}</small>`,
      escape(row.userCount),
      farmStatus(row),
      `<span>${t(row.plan)}</span>${subLabel(row)}`,
      `<span class="${expiring(row) ? 'adm-soon' : ''}">${date(row.end)}</span>`,
      `<div class="actions">${manage}${btn('status', row.active ? 'suspend' : 'activate', row.active ? 'pause' : 'check', row.active ? 'small danger' : 'small primary')}</div>`,
    ];
  }
  function logCells(row) {
    return [
      date(row.time, true),
      `<bdi class="mono">${escape(row.tenant)}</bdi>`,
      t(row.action === 'subscription' ? 'edit' : row.action),
      `<bdi dir="auto">${escape(row.actor)}</bdi>`,
      farmStatus(row),
      (row.plan ? t(row.plan) : '—') + (row.cancelled ? ' ' + badge('cancelled', 'red') : ''),
      date(row.start),
      date(row.end),
    ];
  }
  const requestDate = (value) => (value ? `<time datetime="${escape(value)}">${date(value, true)}</time>` : '—');
  function requestCells(row, farms) {
    const farm = farms.get(row.tenant);
    return [
      farm ? farmLabel(farm) : `<bdi class="mono">${escape(row.tenant)}</bdi>`,
      `<bdi class="mono">${escape(row.requestedBy)}</bdi>`,
      requestDate(row.requestedAt),
      badge(...requestStates[row.status]),
      requestDate(row.resolvedAt) +
        (row.resolvedBy ? `<small>${t('actor')} <bdi>${escape(row.resolvedBy)}</bdi></small>` : ''),
      row.status === 'declined' && row.reason
        ? `<div class="adm-history-reason"><p dir="auto">${escape(row.reason)}</p></div>`
        : '—',
    ];
  }
  function emailCells(row) {
    const retry = row.retryOf
      ? ' · ' + t('emailRetryOf', { id: `<bdi dir="ltr">#${escape(row.retryOf)}</bdi>` })
      : '';
    const unavailable = row.status === 'pending' ? 'emailPending' : 'resendUnavailable';
    return [
      requestDate(row.sentAt || row.createdAt) + (row.sentAt ? '' : `<small>${t('emailAttempt')}</small>`),
      `<bdi dir="ltr">${escape(row.recipient)}</bdi>`,
      `${t(emailTypes[row.type][0])}<small><bdi dir="ltr">#${escape(row.id)}</bdi>${retry}</small>`,
      badge(...emailStates[row.status]),
      row.status === 'failed' && row.reason ? `<bdi dir="auto">${escape(row.reason)}</bdi>` : '—',
      `<button type="button" data-action="resend-email" class="btn small" aria-haspopup="dialog"
        aria-label="${t('resendEmail')} · ${escape(row.recipient)} · #${escape(row.id)}" ${row.canResend ? '' : 'disabled'}>
        ${icon('send')}${t('resendEmail')}</button>${row.canResend ? '' : `<small>${t(unavailable)}</small>`}`,
    ];
  }
  function historyParams(filter = historyFilter) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter))
      if (key !== 'page' && value.trim()) params.set(key, value.trim());
    return params;
  }
  function updateExportButtons() {
    for (const button of root.querySelectorAll('.renewal-exports button')) {
      button.disabled = !!historyExport || !canExport;
      button.setAttribute('aria-busy', String(button.dataset.action === historyExport?.action));
    }
  }
  async function exportHistory(action) {
    if (historyExport || !canExport) return;
    const controller = new AbortController();
    historyExport = { action, controller };
    const options = {
      admin: true,
      language: lang,
      params: historyParams(),
      format: action.slice('renewal-'.length),
      signal: controller.signal,
    };
    updateExportButtons();
    try {
      const { downloadRenewals } = await import('/renewal-export.js');
      await downloadRenewals(options);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.status === 401) return sessionEnded();
      notice(err instanceof TypeError ? t('error') : err.message, true);
    } finally {
      if (!controller.signal.aborted) {
        historyExport = null;
        updateExportButtons();
      }
    }
  }
  // A later filter, tab switch or live event supersedes an in-flight page.
  // Keep the controls mounted while fetching to preserve keyboard focus.
  async function loadHistory(live = false) {
    clearTimeout(emailSearchTimer);
    historyRequest?.abort();
    historyRequest = new AbortController();
    const { signal } = historyRequest;
    const target = byId('adm-results');
    const email = view === 'email-log';
    const filter = email ? emailFilter : historyFilter;
    const params = historyParams(filter);
    const filters = params.size > 0;
    const { from, to } = filter;
    const invalidDate = !email && (!byId('renewal-from').validity.valid || !byId('renewal-to').validity.valid);
    root.querySelector('[data-action=clear]').hidden = !filters && !invalidDate;
    canExport = false;
    updateExportButtons();
    if (invalidDate || (from && to && from > to)) {
      target.removeAttribute('aria-busy');
      target.innerHTML = `<div class="adm-empty renewal-invalid" role="alert">${t(invalidDate ? 'invalidDate' : 'invalidPeriod')}</div>`;
      return;
    }
    params.set('page', String(filter.page));
    if (!live) target.innerHTML = `<div class="adm-empty" role="status">${t('loading')}</div>`;
    target.setAttribute('aria-busy', 'true');
    try {
      const result = await api(view + '?' + params, undefined, signal);
      if (signal.aborted || !target.isConnected) return;
      filter.page = result.page;
      if (email) emailRows = result.rows;
      if (!result.rows.length) {
        const empty = email
          ? filters
            ? 'noEmailsMatch'
            : 'noEmails'
          : filters
            ? 'noRequestsMatch'
            : 'noRequests';
        target.innerHTML = `<div class="adm-empty" role="status">${icon(email ? 'mail' : 'date')}<p>${t(empty)}</p></div>`;
        return;
      }
      const focused = document.activeElement?.closest('#adm-results button');
      const emailId = focused?.closest('tr')?.dataset.emailId;
      const farms = !email && new Map(data.tenants.map((row) => [row.tenant, row]));
      renderTable(
        email
          ? ['emailDate', 'emailRecipient', 'emailType', 'emailStatus', 'emailFailure', 'actions']
          : ['farm', 'requestedBy', 'requestedAt', 'requestStatus', 'resolvedAt', 'rejectionReason'],
        result.rows,
        email ? emailCells : (row) => requestCells(row, farms),
        (result.page - 1) * result.pageSize,
        result.total,
        result.pageSize,
      );
      if (!email) {
        canExport = true;
        updateExportButtons();
      }
      if (focused) {
        const scope = emailId ? `tr[data-email-id="${CSS.escape(emailId)}"] ` : '';
        const button = target.querySelector(`${scope}[data-action="${focused.dataset.action}"]:enabled`);
        (button ?? byId(email ? 'email-status' : 'renewal-status')).focus({ preventScroll: true });
      }
    } catch (error) {
      if (signal.aborted || !target.isConnected) return;
      if (error.status === 401) return sessionEnded();
      const retry = `<p role="alert">${escape(error.message)}</p>${btn('retry-history', 'retry', 'refresh')}`;
      if (live && target.querySelector('table')) {
        target.querySelector('.adm-history-error')?.remove();
        target.insertAdjacentHTML('afterbegin', `<div class="adm-row adm-history-error">${retry}</div>`);
      } else target.innerHTML = `<div class="adm-empty">${retry}</div>`;
    } finally {
      if (!signal.aborted) target.removeAttribute('aria-busy');
    }
  }
  function renderList() {
    if (view === 'renewal-history' || view === 'email-log') return loadHistory();
    const activity = view === 'activity';
    const term = query.trim().toLowerCase();
    const list = activity
      ? data.activity
      : data.tenants.filter(
          (row) =>
            (!term ||
              [row.tenant, row.farmName, row.ownerUsername, row.ownerName].some((text) =>
                text?.toLowerCase().includes(term),
              )) &&
            (!plan || row.plan === plan) &&
            match(row, status),
        );
    const target = byId('adm-results');
    if (!activity) {
      byId('tenant-status').value = status;
      for (const filter of root.querySelectorAll('[data-filter]'))
        filter.setAttribute('aria-pressed', filter.dataset.filter === (status || 'total'));
      root.querySelector('[data-action=clear]').hidden = !(query || status || plan);
    }
    if (!list.length) {
      target.innerHTML = `<div class="adm-empty">${icon(activity ? 'activity' : 'farm')}<p>${t(activity ? 'noActivity' : data.tenants.length ? 'noMatch' : 'empty')}</p></div>`;
      return;
    }
    const heads = activity
      ? ['time', 'farm', 'action', 'actor', 'status', 'plan', 'start', 'end']
      : ['farm', 'owner', 'users', 'status', 'subscription', 'end', 'actions'];
    page = Math.max(0, Math.min(page, Math.ceil(list.length / size) - 1));
    const from = page * size,
      to = Math.min(list.length, from + size);
    renderTable(heads, list.slice(from, to), activity ? logCells : tenantCells, from, list.length, size);
  }
  function renderTable(heads, rows, cells, from, total, limit) {
    const target = byId('adm-results');
    const to = from + rows.length;
    const history = view === 'renewal-history' || view === 'email-log';
    const rowAttrs = (row) => {
      if (view === 'email-log')
        return `data-email-id="${escape(row.id)}" data-type="${escape(row.type)}" data-status="${escape(row.status)}"`;
      return `data-tenant="${escape(row.tenant)}" ${history ? `data-request-id="${escape(row.id)}" data-status="${escape(row.status)}"` : ''}`;
    };
    target.innerHTML = `
      <table><thead><tr>${heads.map((key) => `<th scope="col">${t(key)}</th>`).join('')}</tr></thead>
        <tbody>${rows
          .map(
            (row) => `
          <tr ${rowAttrs(row)}>${cells(row)
            .map((value, i) => `<td data-heading="${t(heads[i])}"><div>${value}</div></td>`)
            .join('')}</tr>`,
          )
          .join('')}
        </tbody>
      </table>
      <div class="adm-row adm-pages">
        <span role="status">${t('results', { from: from + 1, to, total })}${history && total > limit ? ' · ' + t('historyPage', { page: from / limit + 1, pages: Math.ceil(total / limit) }) : ''}</span>
        ${total > limit ? `<div class="actions">${btn('prev', 'prev', '', 'small')}${btn('next', 'next', '', 'small')}</div>` : ''}
      </div>`;
    if (total > limit) {
      target.querySelector('[data-action=prev]').disabled = from === 0;
      target.querySelector('[data-action=next]').disabled = to === total;
    }
  }

  // Term dates are inclusive at the farm service's calendar boundary.
  function termEnd(start, selected) {
    if (!start || selected === 'unlimited' || selected === 'custom') return '';
    if (selected === 'trial') return shift(start, 13);
    const anchor = new Date(start);
    const next = new Date(start);
    next.setUTCDate(1);
    next.setUTCMonth(anchor.getUTCMonth() + (selected === 'annual' ? 12 : 1));
    const last = new Date(next);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(anchor.getUTCDate() - 1, last.getUTCDate()));
    return next.toISOString().slice(0, 10);
  }
  function subscriptionFields(row) {
    return `<div class="adm-grid">
      <div class="field"><label for="adm-plan">${t('plan')}</label>
        <select id="adm-plan" name="plan">${options(plans, row?.plan || 'unlimited')}</select>
      </div>
      ${input('start', 'start', `type="date" min="2000-01-01" max="2099-12-31" value="${escape(row?.start)}"`)}
      ${input('end', 'end', `type="date" max="2099-12-31" value="${escape(row?.end)}"`)}
    </div>
    <p class="caption" data-dates>${t('dates')}</p>
    <div class="callout warning" data-block hidden>${t('datesBlock')}</div>`;
  }
  function dateFields(form, source) {
    const { start, end, plan } = form.elements;
    const dated = plan.value !== 'unlimited';
    for (const field of [start, end]) {
      field.disabled = !dated;
      field.closest('.field').hidden = !dated;
    }
    form.querySelector('[data-dates]').hidden = !dated;
    if (dated && source === 'plan' && !start.value) start.value = data.today;
    if (!dated && form.dataset.renew === 'yes') {
      delete form.dataset.renew;
      form.querySelector('[data-renewal]').hidden = true;
      form.querySelector('button[type=submit]').textContent = t(form.record.cancelled ? 'restore' : 'save');
    }
    if (source === 'renew' || (source === 'plan' && form.dataset.renew === 'yes')) {
      const row = form.record;
      const extending = !row.cancelled && row.end >= data.today;
      start.value = extending ? row.start : data.today;
      const base = extending ? shift(row.end, 1) : data.today;
      const length = Date.parse(row.end) - Date.parse(row.start);
      end.value = plan.value === 'custom' ? shift(base, length / 86400000) : termEnd(base, plan.value);
    } else if (dated && (source === 'plan' || source === 'start') && plan.value !== 'custom') {
      end.value = termEnd(start.value, plan.value);
    }
    end.min = start.value;
    form.querySelector('[data-block]').hidden =
      !dated || !start.value || !end.value || (start.value <= data.today && end.value >= data.today);
  }
  function footer(label, style) {
    return errorBox + `<div class="form-foot">${btn('close', 'return')}${submit(label, style)}</div>`;
  }
  function reasonField(action) {
    const id = 'adm-' + action + '-reason';
    const limit = 500;
    return `<div class="field adm-reason">
      <label for="${id}">${t('declineReason')}</label>
      <textarea id="${id}" name="reason" dir="auto" rows="4" maxlength="${limit}" aria-describedby="${id}-help"></textarea>
      <div class="adm-row caption" id="${id}-help">
        <span>${t('reasonHint')}</span><bdi dir="ltr"><span data-reason-count>0</span> / ${limit}</bdi>
      </div>
    </div>`;
  }
  function requestPanel(row) {
    if (row.renewal?.status === 'declined' && row.renewal.reason) {
      return `<div class="callout error adm-decline-reason">
        <strong>${t('lastDeclineReason')}</strong> · <bdi>${date(row.renewal.resolvedAt, true)}</bdi>
        <p dir="auto">${escape(row.renewal.reason)}</p>
      </div>`;
    }
    if (!pending(row)) return '';
    return `<div class="adm-request">
      <strong>${t('renewal-request')}</strong>
      <div>${t('actor')} <bdi class="mono">${escape(row.renewal.requestedBy)}</bdi> ·
        <bdi>${date(row.renewal.requestedAt, true)}</bdi> · ${t('riyadh')}</div>
      <p>${t('requestHint')}</p>
      <div class="actions">
        ${btn('renew', 'renew', 'refresh', 'small primary')}
        ${btn('decline', 'decline', '', 'small danger')}
      </div>
    </div>`;
  }
  function modal(action, row) {
    const dialog = byId('adm-dialog');
    let title, content;
    if (action === 'create') {
      title = 'create';
      content = `<form id="tenant-form">
        <fieldset><legend>${t('farm')}</legend>
          <div class="adm-grid">
            ${input('farmName', 'farmName', 'autocomplete="organization" maxlength="160" dir="auto"')}
            ${input('tenant', 'tenant', 'dir="ltr" autocapitalize="none" autocomplete="off" minlength="3" maxlength="40" aria-describedby="adm-tenant-help"')}
          </div>
          <p id="adm-tenant-help" class="caption">${t('tenantHelp')}</p>
        </fieldset>
        <fieldset><legend>${t('account')}</legend>
          <div class="adm-grid">
            ${input('name', 'ownerName', 'dir="auto" maxlength="80" autocomplete="off"')}
            ${username()}
            ${input('email', 'ownerEmail', 'type="email" dir="ltr" autocomplete="off" autocapitalize="none" maxlength="254" spellcheck="false" aria-describedby="adm-email-help"')}
            ${password('ownerPassword', 10)}
            <div class="field"><label for="adm-owner-language">${t('ownerLanguage')}</label>
              <select id="adm-owner-language" name="language">${langOptions(lang)}</select>
            </div>
          </div>
          <p id="adm-email-help" class="caption">${t('ownerEmailHelp')}</p>
        </fieldset>
        <fieldset><legend>${t('subscription')}</legend>${subscriptionFields()}</fieldset>
        ${footer('create')}
      </form>`;
    } else if (action === 'resend-email') {
      title = 'resendTitle';
      const [type, hint] = emailTypes[row.type];
      content = `<form id="resend-email-form">
        <div class="adm-record">
          <div><strong><bdi dir="ltr">${escape(row.recipient)}</bdi></strong>
            <small>${t(type)} · <bdi dir="ltr">#${escape(row.id)}</bdi> · ${requestDate(row.sentAt || row.createdAt)}</small>
          </div>${badge(...emailStates[row.status])}
        </div>
        <p class="callout ${row.type === 'reset' ? 'warning' : ''}">${t(hint)}</p>
        ${footer('resendEmail')}
      </form>`;
    } else if (action === 'password') {
      title = 'changePassword';
      content = `<form id="admin-password">
        ${input('current', 'current', 'type="password" dir="ltr" autocomplete="current-password"')}
        ${password('newPassword')}${footer('save')}
      </form>`;
    } else if (action === 'status') {
      title = row.active ? 'suspendFarm' : 'activateFarm';
      content = `<form id="status-form">
        <p>${t(row.active ? 'suspendHint' : 'activateHint')}</p>
        ${!row.active && row.subscriptionStatus !== 'active' ? `<div class="callout warning">${t('blocked')}</div>` : ''}
        ${footer(title, row.active ? 'danger' : 'primary')}
      </form>`;
    } else {
      title = pending(row) ? 'review' : 'manage';
      content = `<form id="subscription-form">
        ${requestPanel(row)}
        ${row.active ? '' : `<div class="callout warning">${t('suspendedHint')}</div>`}
        ${subscriptionFields(row)}
        <div class="callout" data-renewal hidden>${t('renewalHint')}</div>
        <div class="actions adm-terms">
          ${row.end && !pending(row) ? btn('renew', 'renew', 'refresh', 'small') : ''}
          ${row.cancelled ? '' : btn('cancel', 'cancel', '', 'small danger')}
        </div>
        ${footer(row.cancelled ? 'restore' : 'save')}
      </form>
      ${
        pending(row)
          ? `<form id="decline-form" hidden>
        <div class="callout warning">${t('declineHint')}</div>
        ${reasonField('decline')}
        ${footer('decline', 'danger')}
      </form>`
          : ''
      }
      <form id="cancel-form" hidden>
        <div class="callout warning">${t('cancelHint')} ${pending(row) ? t('cancelPending') : ''}</div>
        ${pending(row) ? reasonField('cancel') : ''}
        ${footer('cancel', 'danger')}
      </form>`;
    }
    dialog.innerHTML = `<div class="dialog-head"><h2 id="adm-dialog-heading">${t(title)}</h2>
      ${iconBtn('close', 'close', 'close')}</div>
      <div class="dialog-body">
        ${row && action !== 'resend-email' ? `<div class="adm-record"><div>${farmLabel(row)}</div>${farmStatus(row)}${subLabel(row)}</div>` : ''}
        ${content}
      </div>`;
    for (const form of dialog.querySelectorAll('form')) {
      form.record = row;
      if (form.elements.namedItem('plan')) dateFields(form);
    }
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  function closeDialog() {
    const dialog = byId('adm-dialog');
    for (const action of ['cancel', 'decline']) {
      const confirm = byId(action + '-form');
      if (confirm && !confirm.hidden) {
        confirm.hidden = true;
        byId('subscription-form').hidden = false;
        dialog.querySelector(`[data-action="${action}"]`).focus();
        return;
      }
    }
    dialog.close();
    dialog.replaceChildren();
    if (dialog.dataset.stale) {
      delete dialog.dataset.stale;
      return reload();
    }
  }
  async function reload(preserveSmtp = false) {
    data = await api('tenants');
    // Capture raw input only when replacing the DOM. This keeps edits made
    // while switching languages, including an empty or partially edited port.
    const form = preserveSmtp && byId('smtp-form');
    if (!form) return dashboard();
    return dashboard({
      settings: form.settings,
      values: { ...Object.fromEntries(new FormData(form)), enabled: form.elements.enabled.checked },
      recipient: byId('smtp-recipient').value,
    });
  }
  function sessionEnded() {
    setup = false;
    login();
    notice(t('expiredSession'), true);
  }
  // Refresh only the figures and list. Search input, selectors and any open
  // dialog keep their DOM nodes, focus, and the version the edit started with.
  function refreshList(next) {
    const focused = document.activeElement?.closest('#adm-results button');
    const tenant = focused?.closest('tr')?.dataset.tenant;
    const previous = data;
    data = next;
    byId('adm-today').textContent = date(data.today);
    if (view === 'smtp' || view === 'email-log') return;
    if (view === 'renewal-history') {
      if (
        next.tenants.length !== previous.tenants.length ||
        next.tenants.some(
          (row, i) => row.tenant !== previous.tenants[i].tenant || row.farmName !== previous.tenants[i].farmName,
        )
      )
        byId('renewal-tenant').innerHTML = farmChoices();
      return loadHistory(true);
    }
    for (const filter of root.querySelectorAll('[data-filter]')) {
      const value = String(data.tenants.filter((row) => match(row, filter.dataset.filter)).length);
      const counter = filter.querySelector('strong');
      if (counter.textContent !== value) counter.textContent = value;
    }
    renderList();
    if (focused) {
      const scope = tenant ? `tr[data-tenant="${CSS.escape(tenant)}"] ` : '';
      const target = byId('adm-results').querySelector(
        `${scope}button[data-action="${focused.dataset.action}"]:enabled`,
      );
      (target ?? byId('tenant-search') ?? root.querySelector('[data-action=refresh]')).focus({
        preventScroll: true,
      });
    }
  }
  let renewalFeed;
  function stopRenewals() {
    renewalFeed?.stop();
    renewalFeed = undefined;
  }
  function watchRenewals() {
    let source,
      retry,
      reconnect,
      stopped = false,
      syncing = false,
      dirty = false;
    function invalidate() {
      dirty = true;
      sync();
    }
    // Keep invalidations that arrive during another fetch or a form save.
    // Never let an old response replace a newer dashboard or session.
    async function sync() {
      if (stopped || !dirty || syncing || busy || !byId('adm-results')) return;
      dirty = false;
      syncing = true;
      clearTimeout(retry);
      const previous = data;
      const known = new Set(previous.tenants.filter(pending).map((row) => row.renewal.id));
      try {
        if (!source) {
          // A lightweight fallback only while streaming is unavailable.
          const { pending: queue } = await api('renewals');
          if (stopped || (queue.length === known.size && queue.every(({ id }) => known.has(id)))) return;
        }
        const next = await api('tenants');
        if (stopped) return;
        if (busy || previous !== data) {
          dirty = true;
          return;
        }
        const incoming = next.tenants.filter((row) => pending(row) && !known.has(row.renewal.id));
        refreshList(next);
        if (incoming.length === 1) notice(t('received', { farm: incoming[0].farmName }));
        else if (incoming.length) notice(t('receivedMany'));
      } catch (error) {
        if (stopped) return;
        if (busy || previous !== data) dirty = true;
        else if (error.status === 401) sessionEnded();
        else retry = setTimeout(invalidate, 2000);
      } finally {
        syncing = false;
        if (!stopped && dirty) sync();
      }
    }
    function refreshEmailLog() {
      if (!stopped && view === 'email-log' && byId('admin-email-log')) loadHistory(true);
    }
    function connect() {
      clearTimeout(reconnect);
      source?.close();
      if (stopped) return;
      if (!window.EventSource) return disconnected();
      source = new EventSource('/api/admin/renewal-events');
      // The first event after LISTEN also covers the gap between loading the
      // initial list and connecting, and changes missed while disconnected.
      source.onmessage = invalidate;
      source.addEventListener('email-log', refreshEmailLog);
      source.onopen = refreshEmailLog;
      source.onerror = disconnected;
    }
    function disconnected() {
      source?.close();
      source = undefined;
      if (stopped) return;
      invalidate();
      refreshEmailLog();
      reconnect = setTimeout(connect, 2000);
    }
    function stop() {
      stopped = true;
      source?.close();
      clearTimeout(retry);
      clearTimeout(reconnect);
      window.removeEventListener('online', connect);
    }
    window.addEventListener('online', connect);
    connect();
    return { stop, sync };
  }
  async function start(restore = false) {
    const state = await api('session');
    if (restore && admin && state.admin?.username === admin.username && byId('adm-dialog')?.open) return;
    setup = state.setup;
    admin = state.admin;
    localize(admin?.language);
    if (admin) return reload();
    login();
  }
  async function setLanguage(value) {
    if (admin) {
      admin = (await api('language', { language: value })).admin;
      localize(admin.language);
      await reload(view === 'smtp');
      byId('admin-language')?.focus();
      return;
    }
    const draft = new FormData(root.querySelector('form'));
    localize(value);
    login();
    for (const [name, entry] of draft) root.querySelector('form').elements.namedItem(name).value = entry;
    byId('admin-language').focus();
  }
  async function submitForm(form) {
    if (form.id === 'smtp-form' || form.id === 'smtp-test-form') return submitSmtp(form.id === 'smtp-test-form');
    const raw = Object.fromEntries(new FormData(form));
    const row = form.record;
    if (form.id === 'resend-email-form') {
      form.querySelector('button[type=submit]').textContent = t('smtpSending');
      try {
        await api('email-log/resend', { id: row.id });
        notice(t(emailTypes[row.type][2]));
      } catch (error) {
        if (error.status === 401) throw error;
        notice(error.status ? error.message : t('resendUnknown'), true);
      }
      // A failed SMTP handoff also creates an attempt. Dismiss the confirmation
      // before refreshing so a failed GET cannot repeat the POST.
      closeDialog();
      return loadHistory(true);
    }
    if (form.id === 'admin-login' || form.id === 'admin-setup') {
      admin = (await api(setup ? 'setup' : 'login', raw)).admin;
      setup = false;
      localize(admin.language);
      root.innerHTML = `<div class="loading">${t('loading')}</div>`;
      return reload();
    }
    if (raw.plan === 'unlimited') raw.start = raw.end = '';
    else if (raw.plan && raw.start > raw.end) throw Error(t('invalid'));
    if (form.id === 'admin-password') {
      admin = (await api('password', raw)).admin;
      stopRenewals();
      closeDialog();
      notice(t('saved'));
      return;
    }
    let partial = false;
    if (form.id === 'tenant-form') {
      raw.tenant = raw.tenant.trim().toLowerCase();
      partial = (await api('tenants', raw)).partial;
      query = status = plan = '';
      page = 0;
    } else {
      const current = { tenant: row.tenant, version: row.version };
      if (form.id === 'status-form') await api('status', { ...current, active: !row.active });
      if (form.id === 'decline-form')
        await api('decline', { ...current, requestId: row.renewal.id, reason: raw.reason.trim() });
      if (form.id === 'cancel-form')
        await api('subscription', {
          ...current,
          cancelled: true,
          plan: row.plan,
          start: row.start,
          end: row.end,
          reason: raw.reason?.trim(),
        });
      if (form.id === 'subscription-form') {
        if (pending(row) && raw.plan === row.plan && raw.start === row.start && raw.end === row.end)
          throw Error(t('requestHint'));
        const renew = form.dataset.renew === 'yes' && raw.plan !== 'unlimited';
        await api('subscription', { ...current, ...raw, cancelled: false, renew });
      }
    }
    byId('adm-dialog').close();
    // A successful write must never be sent twice when the subsequent GET fails.
    root.innerHTML = `<div class="loading">${t('loading')}</div>`;
    await reload();
    notice(t(partial ? 'partial' : form.id === 'tenant-form' ? 'created' : 'saved'));
  }
  async function run(work, form) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    const button = form?.querySelector('button[type=submit]');
    if (button) button.disabled = true;
    if (form) form.querySelector('.form-error').textContent = '';
    try {
      await work();
    } catch (err) {
      if (admin && err.status === 401) {
        sessionEnded();
      } else if (form?.isConnected) {
        if (err.status === 409 && form.record) {
          byId('adm-dialog').dataset.stale = 'yes';
          form.dataset.stale = 'yes';
          form.querySelector('.form-error').textContent = t('stale');
        } else form.querySelector('.form-error').textContent = err.message;
      } else if (!root.querySelector('form, .adm-header')) {
        root.innerHTML = `<div class="adm-empty"><p role="alert">${escape(err.message)}</p>${btn('retry', 'retry', 'refresh')}${admin ? btn('logout', 'logout', 'logout', 'ghost') : ''}</div>`;
      } else notice(err.message, true);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
      if (button && form.isConnected && !form.dataset.stale) button.disabled = false;
      if (byId('admin-language')) byId('admin-language').value = lang;
      if (admin && byId('adm-results')) {
        renewalFeed ??= watchRenewals();
        renewalFeed.sync();
      } else stopRenewals();
    }
  }
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    run(() => submitForm(e.target), e.target);
  });
  root.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      if (!busy) run(closeDialog);
    },
    true,
  );
  root.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-action]');
    if (!button || busy) return;
    const action = button.dataset.action;
    if (action === 'renewal-xlsx' || action === 'renewal-pdf') return exportHistory(action);
    const id = button.closest('tr')?.dataset.tenant;
    run(async () => {
      switch (action) {
        case 'retry':
          return start();
        case 'refresh':
          if (view === 'email-log') return loadHistory();
          return view === 'smtp' ? loadSmtp() : reload();
        case 'retry-history':
          loadHistory();
          return;
        case 'logout':
          await api('logout', {});
          login();
          return;
        case 'activity':
        case 'smtp':
        case 'email-log':
        case 'renewal-history':
        case 'farms':
          if (view === 'smtp' && action === 'smtp') return;
          view = action;
          page = 0;
          return dashboard();
        case 'prev':
        case 'next':
          if (view === 'renewal-history') historyFilter.page += action === 'prev' ? -1 : 1;
          else if (view === 'email-log') emailFilter.page += action === 'prev' ? -1 : 1;
          else page += action === 'prev' ? -1 : 1;
          renderList();
          byId('adm-results').scrollIntoView({ block: 'start' });
          return;
        case 'filter':
          status =
            button.dataset.filter === 'total' || button.dataset.filter === status ? '' : button.dataset.filter;
          page = 0;
          return renderList();
        case 'clear':
          if (view === 'email-log') {
            for (const key of ['recipient', 'type', 'status']) emailFilter[key] = byId('email-' + key).value = '';
            emailFilter.page = 1;
            loadHistory();
            return byId('email-recipient').focus();
          }
          if (view === 'renewal-history') {
            for (const key of historyFields) historyFilter[key] = byId('renewal-' + key).value = '';
            historyFilter.page = 1;
            loadHistory();
            return byId('renewal-tenant').focus();
          }
          query = status = plan = '';
          page = 0;
          dashboard();
          return byId('tenant-search').focus();
        case 'resend-email': {
          const emailId = button.closest('tr').dataset.emailId;
          const row = emailRows.find((record) => String(record.id) === emailId);
          if (row?.canResend) modal(action, row);
          return;
        }
        case 'create':
        case 'password':
        case 'status':
        case 'subscription':
          return modal(action, id && data.tenants.find((row) => row.tenant === id));
        case 'renew': {
          const form = byId('subscription-form');
          form.dataset.renew = 'yes';
          form.querySelector('[data-renewal]').hidden = false;
          form.querySelector('button[type=submit]').textContent = t('saveRenewal');
          form.elements.plan.value = form.record.plan;
          dateFields(form, 'renew');
          form.elements.end.focus();
          return;
        }
        case 'decline':
        case 'cancel': {
          const confirm = byId(action + '-form');
          byId('subscription-form').hidden = true;
          confirm.hidden = false;
          (confirm.elements.namedItem('reason') ?? confirm.querySelector('[data-action=close]')).focus();
          return;
        }
        case 'close':
          return closeDialog();
      }
    });
  });
  root.addEventListener('input', (e) => {
    if (e.target.id === 'email-recipient') {
      emailFilter.recipient = e.target.value;
      emailFilter.page = 1;
      historyRequest?.abort();
      clearTimeout(emailSearchTimer);
      emailSearchTimer = setTimeout(loadHistory, 300);
      return;
    }
    if (e.target.form?.id === 'smtp-form') updateSmtp();
    if (e.target.id === 'smtp-recipient') byId('smtp-test-result').textContent = '';
    if (e.target.name === 'reason') {
      e.target.form.querySelector('[data-reason-count]').textContent = e.target.value.length;
    }
    if (e.target.id === 'tenant-search') {
      query = e.target.value;
      page = 0;
      renderList();
    }
  });
  root.addEventListener('change', (e) => {
    const field = e.target;
    if (field.id === 'admin-language') return run(() => setLanguage(field.value));
    if (field.id === 'email-type' || field.id === 'email-status') {
      emailFilter.type = byId('email-type').value;
      emailFilter.status = byId('email-status').value;
      emailFilter.page = 1;
      return loadHistory();
    }
    if (field.form?.id === 'smtp-form') {
      const port = field.form.elements.port;
      if (field.name === 'secure' && ['465', '587'].includes(port.value)) {
        port.value = field.value === 'true' ? '465' : '587';
      }
      return updateSmtp();
    }
    if (field.closest('.renewal-filters')) {
      for (const key of historyFields) historyFilter[key] = byId('renewal-' + key).value;
      historyFilter.page = 1;
      return loadHistory();
    }
    if (field.id === 'tenant-status' || field.id === 'tenant-plan') {
      status = byId('tenant-status').value;
      plan = byId('tenant-plan').value;
      page = 0;
      renderList();
    }
    if (field.form && ['plan', 'start', 'end'].includes(field.name)) dateFields(field.form, field.name);
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(emailSearchTimer);
    if (byId('smtp-password')) byId('smtp-password').value = '';
    historyRequest?.abort();
    stopRenewals();
  });
  // A restored history entry can predate a logout in another tab.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    run(async () => {
      root.hidden = true;
      try {
        await start(true);
      } catch (error) {
        root.replaceChildren();
        throw error;
      } finally {
        root.hidden = false;
      }
    });
  });
  run(start);
})();
