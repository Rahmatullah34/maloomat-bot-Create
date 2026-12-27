'use strict';

const fs = require('node:fs');
const path = require('node:path');

const NL = String.fromCharCode(10);
const DEFAULT_CITY = 'Kabul';
const REQUEST_TIMEOUT_MS = 10000;
const COURSE_STATE_PATH = path.resolve(process.cwd(), 'data', 'english-course-state.json');

const CITY_ALIASES = {
  'کابل': 'Kabul',
  'هرات': 'Herat',
  'کندهار': 'Kandahar',
  'قندهار': 'Kandahar',
  'مزار': 'Mazar-i-Sharif',
  'مزار شریف': 'Mazar-i-Sharif',
  'بلخ': 'Mazar-i-Sharif',
  'جلال آباد': 'Jalalabad',
  'ننګرهار': 'Jalalabad',
  'کندز': 'Kunduz',
  'غزني': 'Ghazni',
  'غزنی': 'Ghazni',
  'خوست': 'Khost',
  'پکتیا': 'Gardez',
  'ګردیز': 'Gardez',
  'زابل': 'Qalat',
  'قلات': 'Qalat',
  'هلمند': 'Lashkar Gah',
  'لشکرګاه': 'Lashkar Gah',
  'فراه': 'Farah',
  'بغلان': 'Puli Khumri',
  'بدخشان': 'Fayzabad',
  'تخار': 'Taloqan',
  'لغمان': 'Mehtarlam',
  'کونړ': 'Asadabad',
  'بامیان': 'Bamyan',
  'پروان': 'Charikar',
  'لوګر': 'Pul-i-Alam',
  'میدان وردګ': 'Maidan Shar',
  'وردګ': 'Maidan Shar',
  'پکتیکا': 'Sharan',
  'اروزګان': 'Tarin Kowt',
  'دایکندي': 'Nili',
  'غور': 'Firozkoh',
  'سمنګان': 'Aybak',
  'جوزجان': 'Sheberghan',
  'سرپل': 'Sar-e Pol',
  'فاریاب': 'Maymana',
  'بادغیس': 'Qala i Naw',
  'نیمروز': 'Zaranj',
  'کاپیسا': 'Mahmud-i-Raqi',
  'پنجشیر': 'Bazarak',
  'نورستان': 'Parun',
};

const WEATHER_CODE_PS = {
  0: 'صاف اسمان',
  1: 'تر ډېره صاف',
  2: 'نیمه ورېځ',
  3: 'ورېځ',
  45: 'غبار / لړه',
  48: 'سړه لړه',
  51: 'نرۍ باران',
  53: 'منځنی نری باران',
  55: 'زیات نری باران',
  61: 'لږ باران',
  63: 'منځنی باران',
  65: 'سخت باران',
  71: 'لږ واوره',
  73: 'منځنۍ واوره',
  75: 'درنه واوره',
  80: 'د باران شېبې',
  81: 'منځنۍ شېبې',
  82: 'سختې شېبې',
  95: 'تالنده او برېښنا',
};

const DUAS = [
  {
    title: 'د سهار او ماښام دعا',
    arabic: 'اللَّهُمَّ بِكَ أَصْبَحْنَا وَبِكَ أَمْسَيْنَا وَبِكَ نَحْيَا وَبِكَ نَمُوتُ وَإِلَيْكَ النُّشُورُ',
    pashto: 'اې الله! ستا په مرسته مو سهار کړ او ستا په مرسته مو ماښام کړ، ستا په اراده ژوندي یو، ستا په اراده مورو او بېرته ستا پر لوري راګرځېدل دي.',
  },
  {
    title: 'د علم د زیاتوالي دعا',
    arabic: 'رَبِّ زِدْنِي عِلْمًا',
    pashto: 'اې زما ربه! ما ته په علم کې زیاتوالی راکړه.',
  },
  {
    title: 'د دنیا او آخرت د خیر دعا',
    arabic: 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ',
    pashto: 'اې زموږ ربه! موږ ته په دنیا کې نېکي راکړه، په آخرت کې هم نېکي راکړه، او موږ د اور له عذابه وساته.',
  },
  {
    title: 'د مصیبت او ستونزې پر مهال دعا',
    arabic: 'حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ',
    pashto: 'الله موږ ته کافي دی او هغه تر ټولو غوره کارساز دی.',
  },
  {
    title: 'د آسانتیا دعا',
    arabic: 'اللَّهُمَّ لَا سَهْلَ إِلَّا مَا جَعَلْتَهُ سَهْلًا وَأَنْتَ تَجْعَلُ الْحَزْنَ إِذَا شِئْتَ سَهْلًا',
    pashto: 'اې الله! هېڅ کار اسان نه دی مګر هغه چې ته یې اسان کړې، او ته که وغواړې سخته معامله هم اسانولی شې.',
  },
  {
    title: 'د استغفار غوره دعا',
    arabic: 'أَسْتَغْفِرُ اللَّهَ الْعَظِيمَ الَّذِي لَا إِلَهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ وَأَتُوبُ إِلَيْهِ',
    pashto: 'له لوی الله څخه بښنه غواړم، له هغه پرته بل معبود نشته، هغه ژوندی او قائم دی، او زه ورته توبه باسم.',
  },
  {
    title: 'د عافیت دعا',
    arabic: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَفْوَ وَالْعَافِيَةَ فِي الدُّنْيَا وَالآخِرَةِ',
    pashto: 'اې الله! زه له تا څخه په دنیا او آخرت کې د بښنې او عافیت (سلامتۍ) غوښتنه کوم.',
  },
];

const AYAH_HADITH = [
  {
    type: 'آیت',
    source: 'سورة الشرح (۹۴:۵-۶)',
    arabic: 'فَإِنَّ مَعَ الْعُسْرِ يُسْرًا ۝ إِنَّ مَعَ الْعُسْرِ يُسْرًا',
    pashto: 'بې شکه له هرې سختۍ سره آساني شته؛ یقیناً له هرې سختۍ سره آساني شته.',
    lesson: 'په ستونزو کې مه ناهيلي کېږئ؛ د صبر او هڅې تر شا خامخا آساني راځي.',
  },
  {
    type: 'حدیث',
    source: 'صحیح البخاري',
    arabic: 'خَيْرُكُمْ مَنْ تَعَلَّمَ الْقُرْآنَ وَعَلَّمَهُ',
    pashto: 'ستاسو تر ټولو غوره هغه څوک دی چې قرآن زده کړي او نورو ته یې ورزده کړي.',
    lesson: 'د علم زده‌کړه او نورو ته یې رسول د انسان تر ټولو لوی شرف دی.',
  },
  {
    type: 'آیت',
    source: 'سورة البقرة (۲:۲۸۶)',
    arabic: 'لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا',
    pashto: 'الله هېڅوک له خپل توان څخه زیات نه مکلفوي.',
    lesson: 'هر مسؤلیت او ازموینه ستا له وس سره سمه ده؛ پر الله توکل وکړه او مخکې لاړ شه.',
  },
  {
    type: 'حدیث',
    source: 'صحیح مسلم',
    arabic: 'مَنْ سَلَكَ طَرِيقًا يَلْتَمِسُ فِيهِ عِلْمًا سَهَّلَ اللَّهُ لَهُ بِهِ طَرِيقًا إِلَى الْجَنَّةِ',
    pashto: 'څوک چې د علم د لټون په لاره روان شي، الله به ورته د جنت لاره اسانه کړي.',
    lesson: 'د ګټور علم هره شېبه عبادت او د آخرت پانګه ده.',
  },
  {
    type: 'آیت',
    source: 'سورة الرعد (۱۳:۱۱)',
    arabic: 'إِنَّ اللَّهَ لَا يُغَيِّرُ مَا بِقَوْمٍ حَتَّىٰ يُغَيِّرُوا مَا بِأَنفُسِهِمْ',
    pashto: 'یقیناً الله د هېڅ قوم حالت نه بدلوي تر څو هغوی خپل حالت (فکر او عمل) بدل نه کړي.',
    lesson: 'مثبت بدلون لومړی له ځان، عادتونو او ورځني عمل څخه پیلېږي.',
  },
  {
    type: 'حدیث',
    source: 'صحیح البخاري او مسلم',
    arabic: 'إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ',
    pashto: 'بې شکه عملونه په نیتونو پورې اړه لري.',
    lesson: 'خپل نیت تل پاک او د خیر لپاره وساتئ، تر څو عادي کارونه مو هم اجر ولري.',
  },
  {
    type: 'آیت',
    source: 'سورة النحل (۱۶:۹۰)',
    arabic: 'إِنَّ اللَّهَ يَأْمُرُ بِالْعَدْلِ وَالإِحْسَانِ',
    pashto: 'بې شکه الله په عدل (انصاف) او احسان (نېکۍ) امر کوي.',
    lesson: 'په هره معامله کې انصاف او له نورو سره نېک چلند د بریالۍ ټولنې بنسټ دی.',
  },
];

function getDayIndex(total) {
  const dayNumber = Math.floor(Date.now() / 86400000);
  return Math.abs(dayNumber) % total;
}

function normalizeCity(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return { query: DEFAULT_CITY, label: 'کابل' };
  const alias = CITY_ALIASES[cleaned];
  if (alias) return { query: alias, label: cleaned };
  return { query: cleaned, label: cleaned };
}

async function fetchJsonWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'maloomat-bot/1.0' },
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function getWeatherReply(rawCity) {
  const { query, label } = normalizeCity(rawCity);
  const geoBase = ['https:', '', 'geocoding-api.open-meteo.com', 'v1', 'search'].join('/');
  const geoParams = new URLSearchParams({ name: query, count: '1', language: 'en', format: 'json' });
  const geo = await fetchJsonWithTimeout(geoBase + '?' + geoParams.toString());
  const place = geo && Array.isArray(geo.results) && geo.results[0];
  if (!place) {
    return '❌ د «' + label + '» ښار ونه موندل شو. مهرباني وکړئ د ولایت یا ښار نوم سم ولیکئ (بېلګه: هوا: کابل یا weather: Herat).';
  }
  const weatherBase = ['https:', '', 'api.open-meteo.com', 'v1', 'forecast'].join('/');
  const weatherParams = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code',
    daily: 'temperature_2m_max,temperature_2m_min',
    timezone: 'auto',
    forecast_days: '1',
  });
  const data = await fetchJsonWithTimeout(weatherBase + '?' + weatherParams.toString());
  const cur = data && data.current;
  const daily = data && data.daily;
  if (!cur) {
    return '❌ دا مهال د «' + label + '» د هوا معلومات ترلاسه نه شول.';
  }
  const condition = WEATHER_CODE_PS[cur.weather_code] || 'عادي هوا';
  const minT = daily && Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min[0] : '—';
  const maxT = daily && Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max[0] : '—';
  const cityTitle = label + (place.name && place.name !== label ? ' (' + place.name + ')' : '');
  return [
    '🌤️ *د هوا راپور — ' + cityTitle + '*',
    '',
    '• حالت: ' + condition,
    '• اوسنۍ تودوخه: ' + cur.temperature_2m + '°C',
    '• رطوبت: ' + cur.relative_humidity_2m + '%',
    '• باد: ' + cur.wind_speed_10m + ' km/h',
    '• د نن ورځې ټیټه / لوړه: ' + minT + '°C / ' + maxT + '°C',
    '',
    'سرچینه: Open-Meteo',
  ].join(NL);
}

async function getPrayerTimesReply(rawCity) {
  const { query, label } = normalizeCity(rawCity);
  const base = ['https:', '', 'api.aladhan.com', 'v1', 'timingsByCity'].join('/');
  const params = new URLSearchParams({ city: query, country: 'Afghanistan', method: '1' });
  const json = await fetchJsonWithTimeout(base + '?' + params.toString());
  const t = json && json.data && json.data.timings;
  if (!t) {
    return '❌ د «' + label + '» د لمانځه اوقات ترلاسه نه شول.';
  }
  const dateReadable = (json.data.date && json.data.date.readable) || '';
  const hijri = (json.data.date && json.data.date.hijri && json.data.date.hijri.date) || '';
  const clean = (v) => String(v || '—').split(' ')[0];
  return [
    '🕌 *د لمانځه اوقات — ' + label + '*',
    dateReadable ? '📅 ' + dateReadable + (hijri ? ' | هـ ق: ' + hijri : '') : '',
    '',
    '• فجر: ' + clean(t.Fajr),
    '• لمر خاته: ' + clean(t.Sunrise),
    '• ماسپښین: ' + clean(t.Dhuhr),
    '• مازدیګر: ' + clean(t.Asr),
    '• ماښام: ' + clean(t.Maghrib),
    '• ماسختن: ' + clean(t.Isha),
    '',
    'سرچینه: Aladhan (University of Islamic Sciences, Karachi)',
  ].filter((line, idx) => line !== '' || idx === 2 || idx === 9).join(NL);
}

async function getRatesReply() {
  const base = ['https:', '', 'open.er-api.com', 'v6', 'latest', 'USD'].join('/');
  const json = await fetchJsonWithTimeout(base);
  const rates = json && json.rates;
  if (!rates) {
    return '❌ دا مهال د اسعارو نرخونه ترلاسه نه شول.';
  }
  const fmt = (val, digits = 2) => {
    const n = Number(val);
    return Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
  };
  return [
    '💱 *د اسعارو وروستي نړیوال رسمي نرخونه (د ۱ ډالر پر وړاندې)*',
    '',
    '• 🇺🇸 1 USD = ' + fmt(rates.AFN, 2) + ' AFN (افغاني)',
    '• 🇺🇸 1 USD = ' + fmt(rates.EUR, 4) + ' EUR (یورو)',
    '• 🇺🇸 1 USD = ' + fmt(rates.PKR, 2) + ' PKR (پاکستانۍ کلداره)',
    '• 🇺🇸 1 USD = ' + fmt(rates.IRR, 0) + ' IRR (ایراني ریال)',
    '',
    json.time_last_update_utc ? '🕒 وروستی اپډېټ: ' + json.time_last_update_utc : '',
    'سرچینه: open.er-api.com (رسمي نړیوال نرخونه؛ بازار کې ښايي لږ توپیر وي)',
  ].filter(Boolean).join(NL);
}

async function getNewsReply() {
  const base = ['https:', '', 'api.gdeltproject.org', 'api', 'v2', 'doc', 'doc'].join('/');
  const params = new URLSearchParams({
    query: 'Afghanistan OR world',
    mode: 'ArtList',
    maxrecords: '5',
    format: 'json',
    sort: 'DateDesc',
  });
  const json = await fetchJsonWithTimeout(base + '?' + params.toString(), 12000);
  const articles = json && Array.isArray(json.articles) ? json.articles.slice(0, 5) : [];
  if (!articles.length) {
    return '📰 دا مهال تازه خبرونه ترلاسه نه شول. مهرباني وکړئ لږ وروسته بیا هڅه وکړئ.';
  }
  const lines = ['📰 *د نن ورځې ۵ مهم خبرونه:*', ''];
  articles.forEach((art, idx) => {
    const title = String(art.title || '').replace(/\s+/g, ' ').trim();
    const domain = String(art.domain || '').trim();
    lines.push((idx + 1) + '. ' + title + (domain ? ' (' + domain + ')' : ''));
  });
  lines.push('');
  lines.push('سرچینه: GDELT News API');
  return lines.join(NL);
}

function getDuaReply() {
  const item = DUAS[getDayIndex(DUAS.length)];
  return [
    '🤲 *د ورځې مسنونه دعا / اذکار*',
    '📌 ' + item.title,
    '',
    item.arabic,
    '',
    'پښتو ژباړه: ' + item.pashto,
  ].join(NL);
}

function getAyahHadithReply(preferType) {
  const list = preferType
    ? AYAH_HADITH.filter((item) => item.type === preferType)
    : AYAH_HADITH;
  const pool = list.length ? list : AYAH_HADITH;
  const item = pool[getDayIndex(pool.length)];
  const icon = item.type === 'آیت' ? '📖' : '🕌';
  return [
    icon + ' *د ورځې ' + item.type + '* (' + item.source + ')',
    '',
    item.arabic,
    '',
    'پښتو ژباړه: ' + item.pashto,
    '💡 لنډ درس: ' + item.lesson,
  ].join(NL);
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const parts = [];
  if (d) parts.push(d + ' ورځې');
  if (h) parts.push(h + ' ساعته');
  parts.push(m + ' دقیقې');
  return parts.join(' ');
}

function getOwnerReportReply() {
  const mem = process.memoryUsage();
  const rssMb = (mem.rss / 1048576).toFixed(1);
  const heapMb = (mem.heapUsed / 1048576).toFixed(1);
  let courseLine = 'معلومات نشته';
  let studentsCount = 0;
  try {
    if (fs.existsSync(COURSE_STATE_PATH)) {
      const state = JSON.parse(fs.readFileSync(COURSE_STATE_PATH, 'utf8'));
      const courseIdx = Number.isInteger(state.activeCourseIndex) ? state.activeCourseIndex + 1 : 1;
      const postsSent = state.posts && typeof state.posts === 'object'
        ? Object.values(state.posts).filter((p) => p && p.status === 'sent').length
        : 0;
      courseLine = 'کورس #' + courseIdx + ' | خپاره شوي درسونه: ' + postsSent;
      if (state.progress && typeof state.progress === 'object') {
        studentsCount = Object.keys(state.progress).length;
      }
    }
  } catch (_) {
    courseLine = 'د حالت فایل ونه لوستل شو';
  }
  return [
    '📊 *د بوټ مدیریتي راپور (یوازې مالک)*',
    '',
    '• حافظه (RAM): ' + rssMb + ' MB (Heap: ' + heapMb + ' MB)',
    '• فعال وخت (Uptime): ' + formatUptime(process.uptime()),
    '• فعال کورس: ' + courseLine,
    '• ثبت شوي زده‌کوونکي: ' + studentsCount,
  ].join(NL);
}

async function handleDailyServiceCommand({ text, sendText, isPrivate = false, isOwner = false } = {}) {
  const raw = String(text || '').trim();
  if (!raw || typeof sendText !== 'function') return false;
  const lower = raw.toLowerCase();

  try {
    const weatherMatch = raw.match(/^(?:هوا|weather)\s*[:：\-]?\s*(.*)$/iu);
    if (weatherMatch && (lower === 'هوا' || lower === 'weather' || /[:：\-]|\s/.test(raw))) {
      const city = weatherMatch[1].trim();
      await sendText(await getWeatherReply(city));
      return true;
    }

    const prayerMatch = raw.match(/^(?:لمونځ|prayer)\s*[:：\-]?\s*(.*)$/iu);
    if (prayerMatch && (lower === 'لمونځ' || lower === 'prayer' || /[:：\-]|\s/.test(raw))) {
      const city = prayerMatch[1].trim();
      await sendText(await getPrayerTimesReply(city));
      return true;
    }

    if (/^(?:اسعار|ډالر|rates)$/iu.test(raw)) {
      await sendText(await getRatesReply());
      return true;
    }

    if (/^(?:خبرونه|news)$/iu.test(raw)) {
      await sendText(await getNewsReply());
      return true;
    }

    if (/^(?:دعا|اذکار|dua)$/iu.test(raw)) {
      await sendText(getDuaReply());
      return true;
    }

    if (/^(?:آیت|حدیث)$/iu.test(raw)) {
      await sendText(getAyahHadithReply(raw));
      return true;
    }

    if (/^(?:راپور|report)$/iu.test(raw)) {
      if (!isPrivate || !isOwner) {
        return false;
      }
      await sendText(getOwnerReportReply());
      return true;
    }
  } catch (err) {
    console.error('❌ د ورځني خدمت تېروتنه:', err && err.message ? err.message : err);
    await sendText('❌ بخښنه غواړو، دا مهال د خدمت په ترلاسه کولو کې ستونزه راغله. مهرباني وکړئ لږ وروسته بیا هڅه وکړئ.');
    return true;
  }

  return false;
}

module.exports = {
  handleDailyServiceCommand,
  getWeatherReply,
  getPrayerTimesReply,
  getRatesReply,
  getNewsReply,
  getDuaReply,
  getAyahHadithReply,
  getOwnerReportReply,
};
