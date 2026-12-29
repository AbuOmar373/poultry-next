// Cheques use the posted net in the payment currency. Keep the amount in
// integer minor units so a display rounding rule cannot change the words.
import { currencyPrecision } from './base-currency.js';

// Arabic singular, dual, plural and counted singular (11–99).
function unit(ar,en,hi,feminine=false) {
  return {ar:ar.split('|'),en:en.split('|'),hi:hi.split('|'),feminine};
}

const fils=unit('فلس|فلسان|فلوس|فلسًا','fils|fils','फ़िल्स');
const cent=unit('سنت|سنتان|سنتات|سنتًا','cent','सेंट');
const piastre=unit('قرش|قرشان|قروش|قرشًا','piastre','क़िर्श');
const dirham=unit('درهم|درهمان|دراهم|درهمًا','dirham','दिरहम');
const currencies={
  SAR:[unit('ريال سعودي|ريالان سعوديان|ريالات سعودية|ريالًا سعوديًا','Saudi riyal','सऊदी रियाल'),
    unit('هللة|هللتان|هللات|هللة','halala','हलाला',true)],
  AED:[unit('درهم إماراتي|درهمان إماراتيان|دراهم إماراتية|درهمًا إماراتيًا','UAE dirham','यूएई दिरहम'),fils],
  QAR:[unit('ريال قطري|ريالان قطريان|ريالات قطرية|ريالًا قطريًا','Qatari riyal','क़तरी रियाल'),dirham],
  OMR:[unit('ريال عماني|ريالان عمانيان|ريالات عمانية|ريالًا عمانيًا','Omani rial','ओमानी रियाल'),
    unit('بيسة|بيستان|بيسات|بيسة','baisa','बैसा',true)],
  KWD:[unit('دينار كويتي|ديناران كويتيان|دنانير كويتية|دينارًا كويتيًا','Kuwaiti dinar','कुवैती दीनार'),fils],
  BHD:[unit('دينار بحريني|ديناران بحرينيان|دنانير بحرينية|دينارًا بحرينيًا','Bahraini dinar','बहरीनी दीनार'),fils],
  JOD:[unit('دينار أردني|ديناران أردنيان|دنانير أردنية|دينارًا أردنيًا','Jordanian dinar','जॉर्डनियन दीनार'),fils],
  IQD:[unit('دينار عراقي|ديناران عراقيان|دنانير عراقية|دينارًا عراقيًا','Iraqi dinar','इराक़ी दीनार'),fils],
  LYD:[unit('دينار ليبي|ديناران ليبيان|دنانير ليبية|دينارًا ليبيًا','Libyan dinar','लीबियाई दीनार'),dirham],
  TND:[unit('دينار تونسي|ديناران تونسيان|دنانير تونسية|دينارًا تونسيًا','Tunisian dinar','ट्यूनीशियाई दीनार'),
    unit('مليم|مليمان|ملاليم|مليمًا','millime','मिलीम')],
  EGP:[unit('جنيه مصري|جنيهان مصريان|جنيهات مصرية|جنيهًا مصريًا','Egyptian pound','मिस्री पाउंड'),piastre],
  USD:[unit('دولار أمريكي|دولاران أمريكيان|دولارات أمريكية|دولارًا أمريكيًا','US dollar','अमेरिकी डॉलर'),cent],
  EUR:[unit('يورو|يوروان|يوروهات|يورو','euro','यूरो'),cent],
  GBP:[unit('جنيه إسترليني|جنيهان إسترلينيان|جنيهات إسترلينية|جنيهًا إسترلينيًا','pound sterling|pounds sterling','ब्रिटिश पाउंड'),
    unit('بنس|بنسان|بنسات|بنسًا','penny|pence','पेनी|पेंस')],
  INR:[unit('روبية هندية|روبيتان هنديتان|روبيات هندية|روبية هندية','Indian rupee','भारतीय रुपया|भारतीय रुपये',true),
    unit('بيسة|بيستان|بيسات|بيسة','paisa|paise','पैसा|पैसे',true)],
  JPY:[unit('ين ياباني|ينان يابانيان|ينات يابانية|ينًا يابانيًا','Japanese yen|Japanese yen','जापानी येन')],
};

const arMasculine='صفر واحد اثنان ثلاثة أربعة خمسة ستة سبعة ثمانية تسعة عشرة'.split(' ');
const arFeminine='صفر واحدة اثنتان ثلاث أربع خمس ست سبع ثمان تسع عشر'.split(' ');
const arTens='- - عشرون ثلاثون أربعون خمسون ستون سبعون ثمانون تسعون'.split(' ');
const arHundreds='- مائة مائتان ثلاثمائة أربعمائة خمسمائة ستمائة سبعمائة ثمانمائة تسعمائة'.split(' ');
const arScales=[null,
  ['ألف','ألفان','آلاف','ألفًا'],['مليون','مليونان','ملايين','مليونًا'],
  ['مليار','ملياران','مليارات','مليارًا'],['تريليون','تريليونان','تريليونات','تريليونًا'],
  ['كوادريليون','كوادريليونان','كوادريليونات','كوادريليونًا']];

function arPair(n,feminine) {
  const ones=feminine?arFeminine:arMasculine;
  if (n<=10) return ones[n];
  if (n===11) return feminine?'إحدى عشرة':'أحد عشر';
  if (n===12) return feminine?'اثنتا عشرة':'اثنا عشر';
  if (n===18 && feminine) return 'ثماني عشرة';
  if (n<20) return ones[n%10]+(feminine?' عشرة':' عشر');
  const digit=n%10;
  return (digit?(feminine && digit===1?'إحدى':ones[digit])+' و':'')+arTens[Math.floor(n/10)];
}

function arGroup(n,forms,feminine=false,scale=false,construct=false) {
  const rest=n%100;
  const hundred=n===200 && forms?'مائتا':arHundreds[Math.floor(n/100)];
  if (!rest) return hundred+(forms?' '+forms[0]:'');
  let pair=arPair(rest,feminine);
  if (forms) {
    if (rest===1) pair=forms[0]+(scale?'':' '+pair);
    else if (rest===2) pair=construct?forms[1].slice(0,-1):forms[1];
    else pair+=' '+forms[rest<=10?2:construct?0:3];
  }
  return n<100?pair:hundred+' و'+pair;
}

function arabic(n,denomination) {
  if (!n) return 'صفر'+(denomination?' '+denomination.ar[0]:'');
  const groups=[];
  for (let level=0;n;level++,n=Math.floor(n/1000)) {
    const value=n%1000;
    if (!value) continue;
    if (!level) groups.unshift(arGroup(value,denomination?.ar,denomination?.feminine));
    else {
      // An exact multiple of a scale takes the construct form before the
      // currency (ألفا ريال), unlike a scale with a remainder (ألفان وريال).
      const construct=!groups.length && !!denomination;
      groups.unshift(arGroup(value,arScales[level],false,true,construct)+(construct?' '+denomination.ar[0]:''));
    }
  }
  return groups.join(' و');
}

const enSmall='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const enTens='- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const enScales=['',' thousand',' million',' billion',' trillion',' quadrillion'];
function english(n) {
  if (n<20) return enSmall[n];
  if (n<100) return enTens[Math.floor(n/10)]+(n%10?'-'+enSmall[n%10]:'');
  if (n<1000) return enSmall[Math.floor(n/100)]+' hundred'+(n%100?' and '+english(n%100):'');
  const groups=[];
  for (let level=0;n;level++,n=Math.floor(n/1000)) {
    if (n%1000) groups.unshift(english(n%1000)+enScales[level]);
  }
  return groups.join(' ');
}

// Hindi names below one hundred are not formed by concatenating the digits.
const hiSmall=[
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ','दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस',
  'बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस','तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस',
  'चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास','पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ',
  'साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर','सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्नासी',
  'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सतासी अट्ठासी नवासी','नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे',
].join(' ').split(' ');
const hiScales=['हज़ार','लाख','करोड़','अरब','खरब','नील','पद्म'];
function hindi(n) {
  if (n<100) return hiSmall[n];
  const lower=n%1000;
  const groups=[];
  if (lower%100) groups.unshift(hiSmall[lower%100]);
  if (lower>=100) groups.unshift(hiSmall[Math.floor(lower/100)]+' सौ');
  n=Math.floor(n/1000);
  for (let level=0;n;level++,n=Math.floor(n/100)) {
    if (n%100) groups.unshift(hiSmall[n%100]+' '+hiScales[level]);
  }
  return groups.join(' ');
}

function counted(n,denomination,lang) {
  if (lang==='ar') return arabic(n,denomination);
  const count=lang==='hi'?hindi(n):english(n);
  if (!denomination) return count;
  const [singular,plural]=denomination[lang];
  return count+' '+(n===1?singular:plural || singular+(lang==='en'?'s':''));
}

export function chequeWords(minor,currency,precision,lang='ar') {
  if (!Number.isSafeInteger(minor) || minor<0 || !Number.isInteger(precision) || precision<0 || precision>3 ||
      typeof currency!=='string' || !/^[A-Z]{3}$/.test(currency)) return '';
  if (lang!=='hi' && lang!=='en') lang='ar';
  const scale=10**precision;
  const remainder=minor%scale,whole=(minor-remainder)/scale;
  const [major,subunit]=currencies[currency] || [];
  const minorScale=10**currencyPrecision(currency);
  const fraction=remainder*minorScale/scale;
  const join=lang==='ar'?' و':lang==='hi'?' और ':' and ';
  let words=counted(whole,major,lang)+(major?'':' '+currency);
  if (remainder && subunit && Number.isInteger(fraction)) {
    words+=join+counted(fraction,subunit,lang);
  } else if (remainder) {
    // Wallets permit custom ISO-style codes and scales. Preserve the exact
    // numerator and denominator instead of guessing a subunit or rounding.
    const top=counted(remainder,null,lang),bottom=counted(scale,null,lang);
    words+=join+(lang==='ar'?top+' من '+bottom:lang==='hi'?top+' बटा '+bottom:top+' over '+bottom);
  }
  if (lang==='en') return words[0].toUpperCase()+words.slice(1)+' only';
  return words+(lang==='hi'?' मात्र':' فقط لا غير');
}
