'use strict';

const { normalizeQuestionForIntent } = require('./question-normalization');

const { getResearchQueryHints } = require('./answer-plan');
const { isTafsirYaseerAuthorshipQuestion } = require('./book-source-policy');
const { isQuranRukuCountQuestion, isPrayerRequirementQuestion, isPrayerConditionsQuestion } = require('./religious-source-policy');

function decodeWebText(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_match, code) => {
      const number = /^x/i.test(code) ? parseInt(code.slice(1), 16) : parseInt(code, 10);
      return Number.isFinite(number) && number >= 0 && number <= 0x10ffff
        ? String.fromCodePoint(number)
        : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeWebResultUrl(rawUrl) {
  try {
    let url = new URL(rawUrl, 'https://html.duckduckgo.com');
    if (
      (url.hostname === 'duckduckgo.com' || url.hostname.endsWith('.duckduckgo.com')) &&
      (url.pathname === '/l/' || url.pathname === '/l')
    ) {
      const target = url.searchParams.get('uddg');
      if (target) url = new URL(target);
    }
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function parseDuckDuckGoResults(html) {
  const source = String(html || '');
  const results = [];
  const anchors = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  const snippets = [];
  const snippetPattern = /<(?:td|div)[^>]*class=["'][^"']*(?:result-snippet|result__snippet|result__body)[^"']*["'][^>]*>([\s\S]*?)<\/(?:td|div)>/gi;
  let match;

  while ((match = snippetPattern.exec(source)) !== null) {
    snippets.push(decodeWebText(match[1]));
  }

  while ((match = anchors.exec(source)) !== null && results.length < 8) {
    const attributes = match[1];
    const inner = match[2];
    const className = (attributes.match(/\bclass=["']([^"']*)["']/i) || [])[1] || '';
    const hasKnownResultClass = /(?:result-link|result__a|result-title-a|result__url|result__title|result-link-a)/i.test(className);
    const hasResultTestId = /\bdata-testid=["']result-title-a["']/i.test(attributes);
    const hasHeading = /<h[1-3]\b/i.test(inner);

    // DuckDuckGo has changed its result-link markup more than once.
    // Only accept known result anchors, explicit result test IDs, or heading links.
    if (!hasKnownResultClass && !hasResultTestId && !hasHeading) continue;

    const rawUrl = (attributes.match(/\bhref=["']([^"']+)["']/i) || [])[1] || '';
    const url = normalizeWebResultUrl(rawUrl);
    const title = decodeWebText(inner);
    if (!url || !title) continue;

    let hostname = '';
    try {
      hostname = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (hostname === 'duckduckgo.com' || hostname.endsWith('.duckduckgo.com')) continue;
    if (results.some((item) => item.url === url)) continue;

    results.push({
      title: title.slice(0, 180),
      url,
      snippet: (snippets[results.length] || '').slice(0, 700),
      provider: 'DuckDuckGo',
    });
  }
  return results;
}

function getSearchPageHint(html) {
  const source = String(html || '').toLowerCase();
  if (/captcha|anomaly-modal|verify you are human|unusual traffic|automated requests|challenge-platform/.test(source)) {
    return 'د سرچ انجن د تایید/اتومات غوښتنو مخنیوي پاڼه ښکاري؛ دا محدودیت نه بای‌پس کېږي.';
  }
  if (/no results|no results found|no results for/.test(source)) {
    return 'د سرچ انجن پاڼه د صفر پایلو نښه لري.';
  }
  if (/result__a|result-link|result-title-a|data-testid=["']result-title-a/.test(source)) {
    return 'د پایلو نښې په HTML کې شته، خو parser یې لینکونه نه دي استخراج کړي؛ د markup بدلون محتمل دی.';
  }
  return 'HTML ترلاسه شوی، خو د پایلو پېژندل شوی جوړښت پکې ونه موندل شو.';
}

function extractSearchTopic(question) {
  const raw = normalizeQuestionForIntent(question);
  if (!raw) return '';

  let topic = raw.split(/(?:په اړه|په هکله|په باب|معلومات راټول|معلومات راکړ|مفصل تشریح|تشریح کړه|لینکونه هم|سرچینې هم|ولټوه|لټون وکړه|search online|search the web|give me detailed|collect information)/iu)[0];

  // Remove common answer-request wording before sending the subject to search
  // providers. Long Pashto questions otherwise bury the actual entity/topic.
  topic = topic
    .replace(/(?:[،,:;.!؟?\s]+)(?:(?:ډېر\s*)?(?:مفصل|تفصیلي|تفصيلي|بشپړ|مکمل|لنډ|مختصر)\s*)?(?:ځواب|معلومات|تشریح|وضاحت|شرح)(?:\s*(?:راکړه|راکړئ|ورکړه|ورکړئ|وایه|ووایه|کړه|کړئ))?\s*[؟?!،,:;]*$/iu, '')
    .replace(/\s+(?:(?:ډېر\s*)?(?:مفصل|تفصیلي|تفصيلي|بشپړ|مکمل|لنډ|مختصر)\s*)+$/iu, '')
    .replace(/\s+(?:څوک|څه(?:\s+شی)?|ولې|څنګه|کله|چېرته|چیرته|کوم|کومه|کومې)(?:\s+(?:و|وه|دی|ده|دي|شو|شوه|شوي|کېږي|کوي))?\s*[؟?!،,:;]*$/iu, '')
    .replace(/\s+(?:who|what|why|how|when|where|which)(?:\s+(?:was|were|is|are|did|does|do))?\s*[؟?!،,:;]*$/iu, '')
    .replace(/[،,:;.!؟?]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();

  return topic.length >= 2 ? topic.slice(0, 180) : raw.slice(0, 180);
}

function isFacebookMonetizationQuestion(question) {
  const value = String(question || '').normalize('NFKC');
  const hasFacebook = /(?:facebook|meta|فیسبوک|فېسبوک|فیس\s*بوک|دفیسبوک)/iu.test(value);
  const hasMonetization = /(?:monetiz|مون[یېي]?ټ?ایز|مونټایز|عاید|پیس[ېي]\s*ګټل)/iu.test(value);
  return hasFacebook && hasMonetization;
}

function isAhmadShahQuestion(question) {
  const value = String(question || '').normalize('NFKC');
  return /(?:احمد\s*شاه|احمدشاه|ahmad\s+shah|ahmed\s+shah|durrani|dorrani|abdali)/iu.test(value);
}

function isProphetBurialQuestion(question) {
  const value = String(question || '').normalize('NFKC');
  return /(?:محمد|رسول الله|prophet muhammad|the prophet)/iu.test(value) &&
    /(?:قبر|قبره|مدفن|دفن|مزار|buried|burial|grave|tomb|beside|next to)/iu.test(value);
}

function isRibaQuestion(question) {
  const value = String(question || '').normalize('NFKC');
  if (/(?:ربا|الرِّبا|riba|usury)/iu.test(value)) return true;
  return /سود/iu.test(value) &&
    /(?:حرام|حرمت|شرعي|اسلام|قرآن|قران|حدیث|حديث|دلیل|حکم|haram|islam|quran|sunnah|prohibition)/iu.test(value);
}

function isFaithPillarsQuestion(question) {
  const value = String(question || '').normalize('NFKC').toLowerCase()
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
  const mentionsFaith = /(?:ایمان|ايمان|faith|iman|عقیده|عقيده)/iu.test(value);
  const mentionsPillars = /(?:ارکان|رکنونه|رکن|بنسټونه|pillars|articles of faith)/iu.test(value);
  const asksSevenAfterlife = /(?:7|۷|٧|اوه|اووه|seven)/iu.test(value) &&
    /(?:مرګ|مرګه|ژوند|حشر|قیامت|قيامت|آخرت|اخرت|resurrection|life after death|last day)/iu.test(value);
  return mentionsFaith && (mentionsPillars || asksSevenAfterlife);
}

function buildSearchQueries(question) {
  const raw = normalizeQuestionForIntent(question);
  if (!raw) return [];

  const topic = extractSearchTopic(raw);

  if (isFaithPillarsQuestion(raw)) {
    return [
      'Six articles of faith in Islam Hadith Jibril Sahih Muslim 8a',
      'Resurrection after death is included in belief in the Last Day Islam',
    ];
  }


  if (isPrayerConditionsQuestion(raw)) {
    return [
      'Hanafi fiqh book Shurut al-Salah شروط الصلاة باب شروط الصلاة وهي ثمانية',
      'site:ketabonline.com/ar/books/29352/read "باب شروط الصلاة، وهي ثمانية"',
    ];
  }

  // د دې دوو دیني موضوعاتو لپاره د پښتو جملې پر ځای ځانګړي، د سرچینې پر لور برابر شوي لټونونه وکاروه.
  if (isProphetBurialQuestion(raw)) {
    return [
      'Prophet Muhammad burial place Aisha house graves Abu Bakr Umar Sahih al-Bukhari 1389 1392',
      'Who is buried beside Prophet Muhammad in Medina Abu Bakr Umar reliable Islamic source',
    ];
  }
  if (isRibaQuestion(raw)) {
    return [
      'Islamic prohibition of riba Quran 2:275 2:278 2:279 Sahih Muslim 1598',
      'Riba usury interest prohibition Islam Quran Sunnah scholarly explanation',
    ];
  }

  // Search the specific counting convention and its scholarly differences;
  // avoid generic Quran encyclopedia pages for a Ruku-count question.
  if (isQuranRukuCountQuestion(raw)) {
    return [
      'Quran ruku count 540 558 differences scholarly study',
      'Quran Foundation API list of all rukus count 558',
      'مصطلح الركوع في المصاحف 540 558 اختلاف عدد الركوعات',
    ];
  }

  // د احمدشاه بابا لپاره لنډې او دقیقې انګلیسي جملې د اوږدو پوښتنو په پرتله
  // د Wikipedia API لپاره ښه لټون جوړوي؛ DDG که challenge وښيي، بای‌پس نه کېږي.
  if (isAhmadShahQuestion(raw)) {
    const asksBattles = /(?:جګړ|لښکرکښ|پوځي|battle|campaign|war|military)/iu.test(raw);
    return asksBattles
      ? [
          'Ahmad Shah Durrani major military campaigns and battles',
          'Third Battle of Panipat 1761 Ahmad Shah Durrani',
          'Ahmad Shah Durrani campaigns Punjab Maratha Sikh',
        ]
      : [
          'Ahmad Shah Durrani biography',
          'Ahmad Shah Durrani Durrani Empire 1747',
          'Ahmad Shah Abdali history',
        ];
  }

  let translated = raw
    .replace(/د(?=(?:فیسبوک|فېسبوک|فیس\s*بوک))/giu, 'د ')
    .replace(/(?:دفیسبوک|فیسبوک|فېسبوک|فیس\s*بوک)/giu, 'Facebook')
    .replace(/(?:مونټایزیشن|مونټایزېشن|مونیتایزیشن|منیټایزیشن|مونټایز|منټایزیشن)/giu, 'monetization')
    .replace(/(?:بشپړ|مکمل|پوره)/gu, 'complete')
    .replace(/(?:طریقه|لارښوونه|لارښود)/gu, 'guide')
    .replace(/(?:معلوماتو?|راکړه|راکړئ|کړه)/gu, ' ')
    .replace(/[،,:;.!؟?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (isFacebookMonetizationQuestion(raw)) {
    translated = 'Facebook Content Monetization eligibility how to apply step by step official Meta';
  }

  const seen = new Set();
  const queries = [];
  const isFacebookQuestion = isFacebookMonetizationQuestion(raw);
  const hints = getResearchQueryHints(raw);
  const candidates = isFacebookQuestion
    ? [topic, translated]
    : [topic, ...hints, raw, translated];

  for (const candidate of candidates) {
    const value = String(candidate || '').replace(/\s+/g, ' ').trim();
    const key = value.toLowerCase();
    if (value.length < 2 || seen.has(key)) continue;
    seen.add(key);
    queries.push(value);
    if (queries.length >= 3) break;
  }
  return queries;
}

function isMixedEarthShapeQuestion(question) {
  const value = String(question || '').normalize('NFKC');
  const mentionsEarth = /(?:ځمکه|earth)/iu.test(value);
  const mentionsShape = /(?:هوار|کرو|فلیټ|سطح|بڼه|flat|round|spher|shape)/iu.test(value);
  const mentionsReligion = /(?:قرآن|قران|آیت|تفسیر|quran|tafsir|verse)/iu.test(value);
  return mentionsEarth && mentionsShape && mentionsReligion;
}

function getCuratedFallbackSources(question) {
  question = normalizeQuestionForIntent(question);
  if (isMixedEarthShapeQuestion(question)) {
    return [
      {
        title: 'Al-Hijr 15:19 — Quran.com',
        url: 'https://quran.com/15/19',
        snippet: 'د الحجر سورت په ۱۹ آیت کې دا عبارت راغلی: «وَالْأَرْضَ مَدَدْنَاهَا»؛ د پاڼې ژباړه یې د ځمکې د خپرولو او غځولو معنا وړاندې کوي.',
        provider: 'Curated mixed religious primary text — Quran.com',
      },
      {
        title: 'Al-Ghashiyah 88:20 — Quran.com',
        url: 'https://quran.com/88/20',
        snippet: 'د الغاشیة سورت په ۲۰ آیت کې دا عبارت راغلی: «وَإِلَى الْأَرْضِ كَيْفَ سُطِحَتْ»؛ د پاڼې ژباړه پوښتنه کوي چې ځمکه څنګه هواره/غځول شوې ده.',
        provider: 'Curated mixed religious primary text — Quran.com',
      },
      {
        title: 'Is the Earth round? — NOAA National Ocean Service',
        url: 'https://oceanservice.noaa.gov/facts/earth-round.html',
        snippet: 'د NOAA د National Ocean Service د وضاحت له مخې، ځمکه منظمه بشپړه کره نه ده؛ بڼه یې نامنظمه ellipsoid ده، په استوا کې پړسوب لري او غرونه او د سمندر ژورې کندې یې سطحه لا ناهمواره کوي.',
        provider: 'Curated mixed scientific reference — NOAA',
      },
    ];
  }

  if (isPrayerConditionsQuestion(question)) {
    return [{
      title: 'شروط الصلاة — د حنفي فقهې کتاب، د صلاة د شرطونو باب',
      url: 'https://ketabonline.com/ar/books/29352/read?page=1&part=1',
      snippet: 'د کتاب نوم «شروط الصلاة» دی؛ د کتاب په پېژندنه کې د حنفي فقهې اثر بلل شوی او د ډاکټر صلاح محمد أبو الحاج تر پاملرنې لاندې خپور شوی. د «باب شروط الصلاة» په متن کې اته شرطونه په همدې ترتیب دي: ۱) اودس په مطلقو اوبو یا د اوبو د نشتوالي پر مهال تیمم؛ ۲) د جامو پاکوالی؛ ۳) د ځای پاکوالی؛ ۴) د بدن پاکوالی له مني، بولې، غایطه او ورته نجاستونو؛ ۵) د عورت پټول؛ ۶) قبلې ته مخ کول؛ ۷) نیت؛ ۸) د لمانځه د وختونو پېژندل. دا د همدې کتاب شمېر او ترتیب دی؛ له نورو کتابونو سره دې نه ګډېږي.',
      provider: 'Curated Hanafi fiqh book — Shurut al-Salah',
    }];
  }

  if (isPrayerRequirementQuestion(question) &&
      !/(?:شافعي|شافعی|مالکي|مالکی|حنبلي|حنبلی|shafi(?:'i)?|maliki|hanbali)/iu.test(String(question || ''))) {
    return [{
      title: 'What Are the Compulsory Acts of Salah — Darul Ifta Birmingham',
      url: 'https://daruliftabirmingham.co.uk/what-are-the-compulsory-acts-of-salah/',
      snippet: 'دارالافتاء برمنګهم دا ځواب د حنفي فقهې تر سرلیک لاندې خپور کړی او د لمانځه شپږ فرضونه (Faraidh) یادوي: لومړی تکبیر، قیام، قرائت، رکوع، دواړه سجدې، او وروستۍ ناسته (قاعده اخیره). د سرچینې په خپله تشریح کې د قرائت لږ تر لږه اندازه هم بیان شوې؛ د فرض او واجب توپیر باید وساتل شي.',
      provider: 'Curated Hanafi fiqh reference — Darul Ifta Birmingham',
    }];
  }

  if (isFaithPillarsQuestion(question)) {
    return [{
      title: 'Sahih Muslim 8a — Hadith Jibril and the six articles of faith',
      url: 'https://sunnah.com/muslim:8a',
      snippet: 'In the Hadith of Jibril, the Prophet Muhammad ﷺ describes faith as belief in Allah, His angels, His books, His messengers, the Last Day, and divine decree. These are six articles of faith; belief in resurrection after death is included within belief in the Last Day, rather than being a separate seventh item in this enumeration.',
      provider: 'Curated religious reference — Sunnah.com',
    }];
  }


  if (isQuranRukuCountQuestion(question)) {
    return [
      {
        title: 'List Rukus — Quran Foundation Content API',
        url: 'https://api-docs.quran.foundation/docs/content_apis_versioned/4.0.0/list-rukus/',
        snippet: 'The Quran Foundation Content API documents a numbering convention whose ruku_number values run from 1 through 558. This is the count used by this API data set; ruku divisions can differ between printed mushaf traditions.',
        provider: 'Curated Quran ruku reference — Quran Foundation',
      },
      {
        title: 'مصطلح الركوع في المصاحف: مدلوله، نشأته، وأقوال العلماء فيه',
        url: 'https://search.mandumah.com/Record/771156',
        snippet: 'A peer-reviewed research article published in 2016 in the Journal of Tebyān for Quranic Studies, associated with Imam Muhammad ibn Saud Islamic University and the Saudi Scientific Society for Quran and its Sciences. Its abstract describes differing divisions: 540 rukus in one scheme and 558, the count commonly found in current mushafs; it also discusses a distinct 480-maqra division.',
        provider: 'Curated Quran ruku reference — peer-reviewed study',
      },
    ];
  }

  if (isFacebookMonetizationQuestion(question)) {
    return [{
      title: 'Facebook Content Monetization — د Meta رسمي معلومات',
      url: 'https://about.fb.com/news/2026/03/creator-fast-track-grow-your-audience-earn-money-on-facebook/',
      snippet: 'د Meta د ۲۰۲۶ کال د مارچ د رسمي معلوماتو له مخې، Facebook Content Monetization د بلنې پر بنسټ پروګرام دی. علاقه‌مندان کولای شي په Facebook موبایل اپ کې Professional Dashboard > Monetization > Content Monetization ته ولاړ شي او د علاقې فورمه ډکه کړي؛ دا فورمه د بلنې یا عاید ضمانت نه کوي. د شرایطو وړ Reels، Stories، عکسونه او متن پوسټونه د محتوا د فعالیت له مخې عاید ترلاسه کولای شي. د خپل حساب د وروستي وضعیت لپاره همدا رسمي لارښود او د اپ Monetization برخه وګورئ.',
      provider: 'Meta Official fallback',
      publishedAt: '2026-03',
    }];
  }

  if (isTafsirYaseerAuthorshipQuestion(question)) {
    return [{
      title: 'تفسير یسیر مشهوره په فوق الیسیر — پښتو کتابتون',
      url: 'https://pashtonlegacylibrarykandahar.com/books1/3974',
      snippet: 'د پښتو کتابتون د کتابونو کتالوګ د «تفسير یسیر مشهوره په فوق الیسیر» تر سرلیک لاندې دا پښتو تفسیر ثبت کړی او د لیکوال په برخه کې «مولوي مراد علي» لیکي. د بېنوا یوې تاریخي مقالې هم د تفسیر یسیر نوم د مولوي مراد علي کاموي سره یاد کړی؛ خو د دې کتالوګ په ثبت کې د نوم اوږده بڼه په خپله نه ده لیکل شوې.',
      provider: 'Curated bibliographic reference — Pashto Library',
    }];
  }

  if (isProphetBurialQuestion(question)) {
    return [
      {
        title: 'Sahih al-Bukhari 1389 — the Prophet was buried in Aisha’s house',
        url: 'https://sunnah.com/bukhari:1389',
        snippet: 'In Sahih al-Bukhari 1389, Aisha reports that the Prophet Muhammad ﷺ died in her home and was buried in her house.',
        provider: 'Curated religious reference — Sunnah.com',
      },
      {
        title: 'Sahih al-Bukhari 1392 — graves of the Prophet, Abu Bakr, and Umar',
        url: 'https://sunnah.com/bukhari:1392',
        snippet: 'Sahih al-Bukhari 1392 is in the chapter about the graves of the Prophet ﷺ, Abu Bakr, and Umar. It records Umar asking Aisha for permission to be buried with his companions.',
        provider: 'Curated religious reference — Sunnah.com',
      },
    ];
  }

  if (isRibaQuestion(question)) {
    return [
      {
        title: 'Al-Baqarah 2:275 — Quran.com',
        url: 'https://quran.com/2/275',
        snippet: 'The Quran.com text of Al-Baqarah 2:275 states that Allah has permitted trade and forbidden riba (interest); it also describes the warning concerning those who persist in it.',
        provider: 'Curated religious reference — Quran.com',
      },
      {
        title: 'Sahih Muslim 1598 — prohibition of riba',
        url: 'https://sunnah.com/muslim:1598',
        snippet: 'Sahih Muslim 1598 reports that the Messenger of Allah ﷺ condemned the recipient of interest, its payer, the person recording the transaction, and its witnesses.',
        provider: 'Curated religious reference — Sunnah.com',
      },
      {
        title: 'Prohibition of Riba and Other Issues — IslamWeb',
        url: 'https://www.islamweb.net/en/fatwa/85421/prohibition-of-riba-and-other-issues',
        snippet: 'IslamWeb explains the Quranic prohibition of riba and discusses commonly cited reasons and harms. It is a scholarly explanatory answer, not a replacement for assessing the details of a particular modern financial contract.',
        provider: 'Curated religious reference — IslamWeb',
      },
    ];
  }

  if (!isAhmadShahQuestion(question)) return [];

  // دا له مخکې ټاکل شوې عامه تاریخي سرچینې دي؛ کله چې لټون کوونکي بند وي،
  // د نامربوطې پایلې پر ځای د موضوع اړوند حوالې برابروي.
  return [
    {
      title: 'Afghanistan x. Political History — Encyclopaedia Iranica',
      url: 'https://www.iranicaonline.org/articles/afghanistan-x-political-history/',
      snippet: 'د Encyclopaedia Iranica علمي تاریخي کتنه وايي چې احمدشاه په ۱۷۴۷م کال د پښتنو د مشرانو د جرګې له خوا پاچا وټاکل شو او په کندهار کې تاج‌پوشي شو. د هغه د واکمنۍ پر مهال دراني قلمرو پراخ شو؛ مقاله د ۱۷۵۷م کال د ډهلي نیول، د ۱۷۶۱م کال د پاني پت بریا او په پنجاب کې د سیکانو د ځواک زیاتېدل هم یادوي. دا عمومي سیاسي تاریخ دی، نه د هرې جګړې بشپړ نظامي راپور.',
      provider: 'Curated historical reference — Encyclopaedia Iranica',
    },
    {
      title: 'Ahmad Shah (1724–1773) — 1911 Encyclopaedia Britannica',
      url: 'https://en.wikisource.org/wiki/1911_Encyclop%C3%A6dia_Britannica/Ahmad_Shah',
      snippet: 'د ۱۹۱۱م کال Encyclopaedia Britannica تاریخي مدخل د احمدشاه د دراني واکمنۍ د بنسټ، د پنجاب او کشمیر د پراختیا، د ۱۷۵۶م کال د ډهلي لښکرکښۍ، د مرهټو له ځواک سره د ټکر او د ۱۷۶۱م کال د پاني پت جګړې یادونه کوي. دا پخوانۍ حوالوي سرچینه ده؛ نېټې او جزئیات باید له نورو تاریخي سرچینو سره پرتله شي.',
      provider: 'Curated historical reference — 1911 Encyclopaedia Britannica',
    },
    {
      title: 'Ahmad Shah Durrani: Founder of the Durrani Empire — Islamic Heritage Encyclopaedia',
      url: 'https://know-your-history.com/articles/ahmad-shah-durrani/',
      snippet: 'دا مفصله ثانوي تاریخي مقاله د ۱۷۴۸م کال د منوپور جګړې، د ۱۷۵۶–۱۷۵۷م کلونو د ډهلي کمپاین، د ۱۴ جنوري ۱۷۶۱م د پاني پت درېیمې جګړې، او په ۱۷۶۰مو کلونو کې د پنجاب او سیکانو پر ضد د کمپاینونو په اړه بحث کوي. مقاله یادونه کوي چې د زېږېدو او مړینې د ځینو جزئیاتو په اړه سرچینې یو شان نه دي؛ له علمي حوالو سره یې پرتله کول مناسب دي.',
      provider: 'Curated historical reference — Islamic Heritage Encyclopaedia',
    },
  ];
}

module.exports = {
  buildSearchQueries,
  extractSearchTopic,
  getCuratedFallbackSources,
  isAhmadShahQuestion,
  getSearchPageHint,
  isFacebookMonetizationQuestion,
  isQuranRukuCountQuestion,
  parseDuckDuckGoResults,
};
