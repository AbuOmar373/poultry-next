// The Next.js and standalone entry points use the same locale before the client starts.
const copy = {
  ar: {
    title: 'بيّاض | إدارة وتكاليف المزرعة',
    description: 'إدارة مزارع الدجاج البياض ومتابعة الإنتاج والتكاليف',
    loading: 'جارٍ تشغيل بيّاض…',
    noscript: 'يجب تفعيل JavaScript لتشغيل النظام.',
  },
  en: {
    title: 'Bayyad | Farm management and costs',
    description: 'Manage your layer farm and track production and costs.',
    loading: 'Starting Bayyad…',
    noscript: 'Enable JavaScript to use Bayyad.',
  },
  hi: {
    title: 'बय्याद | फ़ार्म प्रबंधन और लागत',
    description: 'मुर्गी फ़ार्म का प्रबंधन करें और उत्पादन व लागत पर नज़र रखें।',
    loading: 'बय्याद शुरू हो रहा है…',
    noscript: 'बय्याद चलाने के लिए JavaScript चालू करें।',
  },
};

export function shell(language) {
  const lang = Object.hasOwn(copy, language) ? language : 'ar';
  return { lang, dir: lang === 'ar' ? 'rtl' : 'ltr', ...copy[lang] };
}
