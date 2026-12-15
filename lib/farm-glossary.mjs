import { messages } from './server-messages.mjs';

// Only these application strings also have a standalone meaning in farm records.
const shared = [
  'مزرعتي', 'الحظيرة الأولى', 'المستودع الرئيسي', 'أرض المزرعة',
  'علف بادئ', 'علف نامي', 'علف بياض', 'مستلزم بيطري', 'أطباق بيض فارغة', 'فرشة',
  'عبوة', 'طبق', 'كجم', 'مورد التجهيزات', 'مورد الصيصان', 'مورد الأعلاف', 'مورد الأدوية',
  'مورد التعبئة', 'محاسب', 'أمين مستودع', 'عامل حظيرة', 'خدمات المزرعة', 'خدمة بيطرية',
  'مخزون الأعلاف', 'مخزون الأدوية', 'مخزون البيض', 'أجور', 'الرواتب', 'أجور مستحقة',
  'مبيعات البيض', 'تكلفة مبيعات البيض', 'إيراد السماد', 'شراء مواد', 'استحقاق مصروف',
  'كهرباء ومياه', 'تنظيف', 'إدارة وتوزيع', 'فاتورة بيع', 'تحصيل كامل', 'تحصيل جزئي',
  'سداد مصروف مستحق', 'تمويل بدء المزرعة', 'أجور مرتبطة بالقطيع', 'نصيب القطيع من الخدمات',
];

const terms = [
  ...shared.map((ar) => [ar, ...messages[ar]]),
  ['مزرعة النخيل', 'Al Nakheel Farm', 'अल नखील फ़ार्म'],
  ['مزرعة السلام', 'Al Salam Farm', 'अल सलाम फ़ार्म'],
  ['مزرعة الدواجن', 'Poultry farm', 'पोल्ट्री फ़ार्म'],
  ['مزرعة البيض', 'Egg farm', 'अंडा फ़ार्म'],
  ['الحظيرة', 'Barn', 'शेड'],
  ['حظيرة', 'Poultry house', 'पोल्ट्री शेड'],
  ['الحظيرة الثانية', 'Poultry house 2', 'पोल्ट्री शेड 2'],
  ['الحظيرة الثالثة', 'Poultry house 3', 'पोल्ट्री शेड 3'],
  ['الحظيرة الرابعة', 'Poultry house 4', 'पोल्ट्री शेड 4'],
  ['الحظيرة الخامسة', 'Poultry house 5', 'पोल्ट्री शेड 5'],
  ['الحظيرة الشمالية', 'North barn', 'उत्तरी शेड'],
  ['الحظيرة الجنوبية', 'South barn', 'दक्षिणी शेड'],
  ['الحظيرة الشرقية', 'East barn', 'पूर्वी शेड'],
  ['الحظيرة الغربية', 'West barn', 'पश्चिमी शेड'],
  ['حظيرة التربية', 'Rearing barn', 'पालन शेड'],
  ['حظيرة الإنتاج', 'Production barn', 'उत्पादन शेड'],
  ['المستودع', 'Warehouse', 'गोदाम'],
  ['مستودع الأعلاف', 'Feed warehouse', 'दाने का गोदाम'],
  ['مستودع الأدوية', 'Medicine warehouse', 'दवाओं का गोदाम'],
  ['مستودع البيض', 'Egg warehouse', 'अंडों का गोदाम'],
  ['الصومعة', 'Silo', 'साइलो'],
  ['صومعة العلف', 'Feed silo', 'दाने का साइलो'],
  ['علف', 'Feed', 'दाना'],
  ['علف الدواجن', 'Poultry feed', 'पोल्ट्री दाना'],
  ['علف التسمين', 'Broiler feed', 'ब्रॉयलर दाना'],
  ['ذرة صفراء', 'Yellow corn', 'पीला मक्का'],
  ['كسب فول الصويا', 'Soybean meal', 'सोयाबीन की खली'],
  ['أطباق البيض', 'Egg trays', 'अंडों की ट्रे'],
  ['طبق بيض', 'Egg tray', 'अंडे की ट्रे'],
  ['بيض طازج', 'Fresh eggs', 'ताज़े अंडे'],
  ['كيس', 'Bag', 'बोरी'],
  ['صندوق', 'Box', 'डिब्बा'],
  ['كرتون', 'Carton', 'कार्टन'],
  ['حزمة', 'Bundle', 'बंडल'],
  ['قطعة', 'Piece', 'नग'],
  ['لتر', 'Liter', 'लीटर'],
  ['طن', 'Ton', 'टन'],
  ['المورد', 'Supplier', 'आपूर्तिकर्ता'],
  ['العميل', 'Customer', 'ग्राहक'],
  ['مدير المزرعة', 'Farm manager', 'फ़ार्म प्रबंधक'],
  ['صاحب المزرعة', 'Farm owner', 'फ़ार्म मालिक'],
  ['مصاريف النقل', 'Transport expenses', 'परिवहन खर्च'],
  ['تكلفة العلف', 'Feed cost', 'दाने की लागत'],
  ['فاتورة الكهرباء', 'Electricity bill', 'बिजली का बिल'],
  ['فاتورة المياه', 'Water bill', 'पानी का बिल'],
  ['صيانة المعدات', 'Equipment maintenance', 'उपकरणों का रखरखाव'],
  ['تنظيف الحظيرة', 'Barn cleaning', 'शेड की सफ़ाई'],
  ['شراء أعلاف', 'Feed purchase', 'दाने की खरीद'],
  ['توصيل', 'Delivery', 'डिलीवरी'],
  ['توصيل صباحي', 'Morning delivery', 'सुबह की डिलीवरी'],
  ['تم الدفع بالكامل', 'Paid in full', 'पूरा भुगतान हो गया'],
];

const index = { ar: new Map(), en: new Map(), hi: new Map() };
// Some Arabic given names also have literal meanings as everyday words.
// Use conventional spellings only for a display name, never for notes or labels.
const displayNames = [
  ['أمل', 'Amal', 'अमल'],
  ['إيمان', 'Iman', 'ईमान'],
  ['حسن', 'Hassan', 'हसन'],
  ['خالد', 'Khalid', 'ख़ालिद'],
  ['سعيد', 'Saeed', 'सईद'],
  ['صالح', 'Saleh', 'सालेह'],
  ['عادل', 'Adel', 'आदिल'],
  ['علي', 'Ali', 'अली'],
  ['عمر', 'Omar', 'उमर'],
  ['فهد', 'Fahad', 'फ़हद'],
  ['مانع', 'Manea', 'मानेअ'],
  ['محمد', 'Mohammed', 'मोहम्मद'],
  ['ناصر', 'Nasser', 'नासिर'],
  ['هدى', 'Huda', 'हुदा'],
].map(([ar,en,hi]) => ({ar,en,hi}));
const normalize = (s) => s.normalize('NFC').trim().replace(/[ \t]+/g, ' ').toLowerCase();
for (const [ar, en, hi] of terms) {
  const entry = { ar, en, hi };
  for (const [language, text] of Object.entries(entry)) index[language].set(normalize(text), entry);
}

// Input variants keep a single canonical spelling for translations in the other direction.
for (const [variant, canonical] of [
  ['عنبر', 'الحظيرة'], ['العنبر', 'الحظيرة'], ['مستودع', 'المستودع'], ['صومعة', 'الصومعة'],
  ['المخزن الرئيسي', 'المستودع الرئيسي'], ['مخزن الأعلاف', 'مستودع الأعلاف'],
  ['أطباق بيض', 'أطباق البيض'], ['الكهرباء والمياه', 'كهرباء ومياه'],
]) index.ar.set(variant, index.ar.get(canonical));

const numbered = new Set(['الحظيرة', 'حظيرة', 'المستودع', 'الصومعة', 'صومعة العلف']);
export function lookupTranslation(text, from, to, kind) {
  if (typeof text !== 'string' || !Object.hasOwn(index, from) || !Object.hasOwn(index, to)) return;
  if (from === to) return text;
  const key = normalize(text);
  if (kind === 'user') {
    const person = displayNames.find((entry) => normalize(entry[from]) === key);
    if (person) return person[to];
  }
  const match = index[from].get(key);
  if (match) return match[to];

  // Match a complete facility name plus its number. Never replace words inside arbitrary names or notes.
  const parts = /^(.+) (\p{Nd}+)$/u.exec(key);
  if (!parts) return;
  const name = index[from].get(parts[1]);
  if (name && numbered.has(name.ar)) return name[to] + ' ' + parts[2];
}
