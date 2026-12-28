'use strict';

// Conservative safety gate for politically sensitive Taliban / Islamic Emirate
// questions. Only topic-specific references are blocked; unrelated questions,
// including ordinary Islamic/religious questions, remain answerable.
function normalizePoliticalTopicText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ـ\u200B-\u200D\uFEFF]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RESTRICTED_POLITICAL_TERMS = [
  // General politics in Pashto, Dari and English are prohibited in group Q&A.
  "سیاست",
  "سیاسي",
  "سیاستونه",
  "سیاسي موضوع",
  "سیاسي بحث",
  "سیاسي خبر",
  "سیاسي خبرونه",
  "حکومت",
  "دولت",
  "پارلمان",
  "ولسي جرګه",
  "مشرانو جرګه",
  "ولسمشر",
  "جمهور رئیس",
  "جمهور رییس",
  "رئیس جمهور",
  "رییس جمهور",
  "صدراعظم",
  "صدر اعظم",
  "لومړی وزیر",
  "وزیر",
  "وزارت",
  "کابینه",
  "سیاسي ګوند",
  "ګوند",
  "اپوزیسیون",
  "سیاسي مخالف",
  "انتخابات",
  "انتخاباتي",
  "ټاکنه",
  "ټاکنې",
  "ټاکنو",
  "ټاکنیز",
  "رایه ورکول",
  "رای ورکول",
  "رایې ورکول",
  "رای اچونه",
  "رایه",
  "رایې",
  "جمهوریت",
  "دیموکراسي",
  "دموکراسي",
  "سیاسي نظام",
  "بهرنۍ پالیسي",
  "کورني سیاست",
  "بهرني سیاست",
  "حاکمیت",
  "سیاسی",
  "سیاستمدار",
  "سیاستمداران",
  "انتخاباتی",
  "رای گیری",
  "رای دهی",
  "رای دادن",
  "نخست وزیر",
  "حزب سیاسی",
  "احزاب سیاسی",
  "احزاب",
  "حزب",
  "مخالفت سیاسی",
  "سیاست خارجی",
  "سیاست داخلی",
  "دموکراسی",
  "حکومت داری",
  "politics",
  "political",
  "politician",
  "politicians",
  "election",
  "elections",
  "electoral",
  "vote",
  "voting",
  "democracy",
  "president",
  "prime minister",
  "parliament",
  "parliamentary",
  "government",
  "political party",
  "party politics",
  "political debate",
  "opposition",
  "campaign",
  "cabinet",
  "congress",
  "senate",
  "legislature",
  "minister",
  "ministry",
  "foreign policy",
  "domestic policy",
  "public policy",
  "state policy",
  "governance",
  "diplomacy",
  "diplomatic relations",
  // Specific political entities and leadership references.
  // Common Pashto, Dari, Arabic-script, and Latin spellings.
  'طالبان',
  'طالبانو',
  'طالباني',
  'طالیبان',
  'طالبانو مشر',
  'د طالبانو مشرتابه',
  'طالبانو مشرتابه',
  'طالب امارت',
  'امارت اسلامي',
  'اسلامي امارت',
  'امارت اسلامی',
  'اسلامی امارت',
  'حکومت طالبان',
  'حکومت اسلامي امارت',
  'د اسلامي امارت',
  'د افغانستان اسلامي امارت',
  'امارت د افغانستان',
  'حکومت سرپرست',
  'سرپرست حکومت',
  'د سرپرست حکومت',
  'حکومت موقت افغانستان',
  'temporary government of afghanistan',
  'اداره سرپرست',
  'سرپرست حکومت افغانستان',
  'د امارت چارواکي',
  'امارتي چارواکي',
  'د امارت مشرتابه',
  'مقام های امارت',
  'مسئولان امارت',
  'اسلامي امارت افغانستان',
  'امارت افغانستان اسلامي',
  'طالبانو حکومت',
  'د طالبانو حکومت',
  'طالبانو اداره',
  'د طالبانو اداره',
  'د طالبانو مشر',
  'د طالبانو مشران',
  'طالبان حکومت',
  'طالب امارت',
  'taliban',
  'taleban',
  'talibans',
  'taliban leadership',
  'taliban leaders',
  'taliban cabinet',
  'taliban ministers',
  'taliban officials',
  'caretaker government of afghanistan',
  'afghan caretaker government',
  'the taliban',
  'afghan taliban',
  'islamic emirate',
  'islamic emirate of afghanistan',
  'taliban government',
  'taliban administration',
  'current afghan government',
  // Names often used when asking about the current ruling leadership.
  'haybatullah',
  'haibatullah',
  'hiba tullah',
  'akhundzada',
  'hebatullah',
  'هبت الله اخندزاده',
  'ملا هبت الله',
  'ملا هیبت الله',
  'هبت الله آخندزاده',
  'اخند زاده',
  'هبت الله آخندزاده',
  'هیبت الله',
  'هبت الله',
  'اخندزاده',
  'آخندزاده',
  'سراج الدین حقاني',
  'سراج الدین حقانی',
  'سراج الدين حقاني',
  'سراج الدين حقانی',
  'سراج الدین',
  'سراج الدین حقانی',
  'ملا برادر',
  'ملا عبدالغني برادر',
  'ملا عبدالغنی برادر',
  'ملا یعقوب',
  'ملا یعقوب مجاهد',
];

const NEWS_OR_MEDIA_TERMS = [
  // Pashto and Dari terms that explicitly request news/media coverage.
  'خبر',
  'خبرونه',
  'خبرونو',
  'تازه خبر',
  'تازه خبرونه',
  'اوسني خبرونه',
  'رسنۍ',
  'رسنیو',
  'رسنیز',
  'رسنیزو',
  'راپور',
  'راپورونه',
  'راپورونو',
  'رسمي اعلامیه',
  'مطبوعات',
  'اخبار',
  'سرټکي',
  'خبرونه څه وايي',
  // English equivalents.
  'news',
  'latest news',
  'breaking news',
  'news update',
  'news updates',
  'media report',
  'media reports',
  'media coverage',
  'press report',
  'press reports',
  'headlines',
  'news article',
  'news articles',
  'reported by the media',
  'what are the media saying',
];

function includesNormalizedPhrase(normalizedText, phrase) {
  const normalizedPhrase = normalizePoliticalTopicText(phrase);
  return Boolean(normalizedPhrase) &&
    (' ' + normalizedText + ' ').includes(' ' + normalizedPhrase + ' ');
}

function isNewsOrMediaRequest(value) {
  const normalized = normalizePoliticalTopicText(value);
  if (!normalized) return false;
  return NEWS_OR_MEDIA_TERMS.some(term => includesNormalizedPhrase(normalized, term));
}

function isRestrictedPoliticalTopic(question) {
  const normalized = normalizePoliticalTopicText(question);
  if (!normalized) return false;
  const mentionsRestrictedTopic = RESTRICTED_POLITICAL_TERMS.some(
    term => includesNormalizedPhrase(normalized, term)
  );

  // Political news is political content too, so there is no news/media exception.
  return mentionsRestrictedTopic;
}

const RESTRICTED_POLITICAL_REPLY =
  'بښنه غواړم، سیاسي موضوعات په دې ګروپ کې منع دي. مهرباني وکړئ د یوې غیرسیاسي موضوع په اړه پوښتنه وکړئ.';

module.exports = {
  normalizePoliticalTopicText,
  isRestrictedPoliticalTopic,
  isNewsOrMediaRequest,
  RESTRICTED_POLITICAL_REPLY,
};
