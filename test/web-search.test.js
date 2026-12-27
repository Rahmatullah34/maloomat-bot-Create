'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSearchQueries,
  extractSearchTopic,
  getCuratedFallbackSources,
  getSearchPageHint,
  isFacebookMonetizationQuestion,
  parseDuckDuckGoResults,
} = require('../lib/web-search');
const { filterTrustedReligiousSources } = require('../lib/religious-source-policy');
const { filterAuthoritativeFactualSources } = require('../lib/factual-source-policy');

test('provides a specific Hanafi scholarly fallback for prayer faraidh', () => {
  const sources = getCuratedFallbackSources('د حنفي فقهې له مخې د لمانځه فرضونه کوم دي؟');
  assert.equal(sources.length, 1);
  assert.match(sources[0].title, /Compulsory Acts of Salah/);
  assert.match(sources[0].url, /daruliftabirmingham\.co\.uk/);
  assert.match(sources[0].snippet, /شپږ فرضونه/);
  assert.match(sources[0].provider, /Hanafi fiqh/);
  assert.deepEqual(filterTrustedReligiousSources(sources, 'د حنفي فقهې له مخې د لمانځه فرضونه کوم دي؟'), sources);
});

test('uses the same eight-condition Hanafi book as the sole fallback for prayer conditions', () => {
  const question = 'د حنفي فقهې له مخې د لمانځه شرطونه څو دي؟';
  const sources = getCuratedFallbackSources(question);
  assert.equal(sources.length, 1);
  assert.match(sources[0].title, /شروط الصلاة/);
  assert.match(sources[0].snippet, /اته شرطونه/);
  assert.match(sources[0].snippet, /د بدن پاکوالی/);
  assert.match(sources[0].snippet, /د لمانځه د وختونو پېژندل/);
  assert.match(sources[0].provider, /Hanafi fiqh book/);
  assert.deepEqual(filterTrustedReligiousSources(sources, question), sources);
  assert.deepEqual(
    buildSearchQueries(question),
    [
      'Hanafi fiqh book Shurut al-Salah شروط الصلاة باب شروط الصلاة وهي ثمانية',
      'site:ketabonline.com/ar/books/29352/read "باب شروط الصلاة، وهي ثمانية"',
    ]
  );
});

test('strips common Pashto question and answer-request wording before search', () => {
  assert.equal(
    extractSearchTopic('میرویس نیکه څوک و؟ مفصل ځواب راکړه؟'),
    'میرویس نیکه',
  );
  assert.equal(
    extractSearchTopic('DNA څه شی دی؟ بشپړ معلومات راکړه'),
    'DNA',
  );
  assert.equal(
    extractSearchTopic('د افغانستان تازه خبرونه څه دي؟'),
    'د افغانستان تازه خبرونه',
  );
});

test('puts a concise subject-first query ahead of the full detailed Pashto prompt', () => {
  const queries = buildSearchQueries('میرویس نیکه څوک و؟ مفصل ځواب راکړه؟');
  assert.equal(queries[0], 'میرویس نیکه');
  assert.ok(queries.length <= 3);
});

test('extracts DuckDuckGo result links and decodes HTML text', () => {
  const html = [
    '<div class="result">',
    '<a class="result__a" href="https://example.org/page">Facebook &amp; creators</a>',
    '<div class="result__snippet">Official <b>guide</b> &amp; eligibility.</div>',
    '</div>',
  ].join('');

  const results = parseDuckDuckGoResults(html);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Facebook & creators');
  assert.equal(results[0].url, 'https://example.org/page');
  assert.match(results[0].snippet, /Official guide & eligibility/);
});

test('recognizes an alternate result test-id used by changed search markup', () => {
  const html = '<a data-testid="result-title-a" href="https://example.org/guide"><h2>Creator guide</h2></a>';
  const results = parseDuckDuckGoResults(html);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, 'Creator guide');
});

test('unwraps DuckDuckGo redirect URLs to the destination URL', () => {
  const html = '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Farticle">Article</a>';
  const results = parseDuckDuckGoResults(html);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, 'https://example.org/article');
});

test('diagnoses a challenge page without attempting to bypass it', () => {
  assert.match(getSearchPageHint('<html><title>Challenge</title><div class="anomaly-modal">verify you are human</div></html>'), /تایید/);
});

test('expands Pashto Facebook monetization questions into a useful English query', () => {
  const question = 'دفیسبوک مونټایزیشن مکمل طریقه او لارښوون';
  const queries = buildSearchQueries(question);
  assert.equal(isFacebookMonetizationQuestion(question), true);
  assert.ok(queries.some((item) => /Facebook Content Monetization eligibility/i.test(item)));
  assert.ok(queries.length <= 3);
});

test('builds targeted English searches for a detailed Pashto Islamic question', () => {
  const queries = buildSearchQueries('د قیامت وړې نښې مفصل او کتابونو معلومات راکړه؟');
  assert.equal(queries.length, 3);
  assert.ok(queries.some(query => /minor signs of the Hour/i.test(query)));
  assert.ok(queries.some(query => /Day of Judgment.*hadith/i.test(query)));
});

test('builds targeted Pashto research queries and trusted fallbacks for Prophet burial questions', () => {
  const question = 'پوښتنه ده حضرت محمد صلی الله علیه وسلام قبر له چا سره ل';
  assert.deepEqual(buildSearchQueries(question), [
    'Prophet Muhammad burial place Aisha house graves Abu Bakr Umar Sahih al-Bukhari 1389 1392',
    'Who is buried beside Prophet Muhammad in Medina Abu Bakr Umar reliable Islamic source',
  ]);
  const sources = getCuratedFallbackSources(question);
  assert.equal(sources.length, 2);
  assert.ok(sources.every(item => /sunnah\.com/.test(item.url)));
  assert.ok(sources.some(item => /Sahih al-Bukhari 1389/.test(item.title)));
  assert.ok(sources.some(item => /Sahih al-Bukhari 1392/.test(item.title)));
  assert.equal(filterTrustedReligiousSources(sources, question).length, 2);
});

test('builds targeted Pashto riba queries with Quran and hadith fallbacks', () => {
  const question = 'ربا او دحرمت دلیل مفصل ځواب؟';
  assert.deepEqual(buildSearchQueries(question), [
    'Islamic prohibition of riba Quran 2:275 2:278 2:279 Sahih Muslim 1598',
    'Riba usury interest prohibition Islam Quran Sunnah scholarly explanation',
  ]);
  const sources = getCuratedFallbackSources(question);
  assert.equal(sources.length, 3);
  assert.ok(sources.some(item => /quran\.com/.test(item.url) && /2:275/.test(item.snippet)));
  assert.ok(sources.some(item => /sunnah\.com\/muslim:1598/.test(item.url)));
  assert.ok(sources.some(item => /islamweb\.net/.test(item.url)));
  assert.equal(filterTrustedReligiousSources(sources, question).length, 3);
});

test('provides a Sahih Muslim fallback for the six articles of faith and afterlife question', () => {
  const question = 'ولې ٧ دي وروسته له مرګه پرژوندایمان؟';
  const queries = buildSearchQueries(question);
  assert.ok(queries.some(query => /Six articles of faith.*Hadith Jibril.*Sahih Muslim 8a/i.test(query)));
  const sources = getCuratedFallbackSources(question);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, 'https://sunnah.com/muslim:8a');
  assert.match(sources[0].snippet, /six articles of faith/i);
  assert.match(sources[0].snippet, /resurrection after death is included.*Last Day/i);
  assert.equal(filterTrustedReligiousSources(sources, question).length, 1);
});

test('builds source-oriented English searches for general Islamic questions', () => {
  const queries = buildSearchQueries('د اسلام پنځه بناوې څه دي؟');
  assert.ok(queries.some(query => /Five Pillars of Islam/i.test(query)));
});

test('builds Quran-ruku-specific searches and curated sources instead of generic Quran pages', () => {
  const question = 'قرآن کریم څو رکوع ګانې لري؟';
  assert.deepEqual(buildSearchQueries(question), [
    'Quran ruku count 540 558 differences scholarly study',
    'Quran Foundation API list of all rukus count 558',
    'مصطلح الركوع في المصاحف 540 558 اختلاف عدد الركوعات',
  ]);

  const sources = getCuratedFallbackSources(question);
  assert.equal(sources.length, 2);
  assert.ok(sources.some(item => /api-docs\.quran\.foundation/.test(item.url) && /558/.test(item.snippet)));
  assert.ok(sources.some(item => /search\.mandumah\.com/.test(item.url) && /540.*558|558.*540/.test(item.snippet)));
  assert.ok(sources.every(item => item.provider.startsWith('Curated Quran ruku reference')));
});

test('provides an official Meta fallback source for Facebook monetization when search fails', () => {
  const results = getCuratedFallbackSources('د فیسبوک مونټایزیشن طریقه څه ده؟');
  assert.equal(results.length, 1);
  assert.equal(results[0].provider, 'Meta Official fallback');
  assert.match(results[0].url, /^https:\/\/about\.fb\.com\//);
  assert.deepEqual(getCuratedFallbackSources('د زړه دنده څه ده؟'), []);
});


test('adds English research queries for detailed Ahmad Shah Baba battle questions', () => {
  const queries = buildSearchQueries('د احمدشاه بابا اړوند تفصيلي ځواب؟ دهغه مشهورې جګړې؟');
  assert.ok(queries.length <= 3);
  assert.ok(queries.some((query) => /Ahmad Shah Durrani.*battles/i.test(query)));
  assert.ok(queries.some((query) => /Panipat 1761/i.test(query)));
});


test('uses short, specific English searches for Ahmad Shah Baba battle questions', () => {
  const queries = buildSearchQueries('د احمدشاه بابا اړوند تفصيلي ځواب؟ د هغه مشهورې جګړې؟');
  assert.deepEqual(queries, [
    'Ahmad Shah Durrani major military campaigns and battles',
    'Third Battle of Panipat 1761 Ahmad Shah Durrani',
    'Ahmad Shah Durrani campaigns Punjab Maratha Sikh',
  ]);
});

test('provides historical reference fallbacks when Ahmad Shah searches fail', () => {
  const results = getCuratedFallbackSources('د احمدشاه بابا تفصیلي معلومات او مشهورې جګړې');
  assert.equal(results.length, 3);
  assert.ok(results.some((item) => /iranica/i.test(item.provider) && /iranicaonline\.org/.test(item.url)));
  assert.ok(results.some((item) => /britannica/i.test(item.provider) && /wikisource\.org/.test(item.url)));
  assert.ok(results.every((item) => item.provider.startsWith('Curated historical reference')));
});

test('provides a book-specific fallback for Tafsir Yaseer authorship questions', () => {
  const results = getCuratedFallbackSources('تفسیر یسیر پښتو کې چا لیکلی؟');
  assert.equal(results.length, 1);
  assert.match(results[0].title, /تفسير یسیر/);
  assert.match(results[0].snippet, /لیکوال.*مولوي مراد علي/);
  assert.match(results[0].url, /pashtonlegacylibrarykandahar\.com/);
  assert.deepEqual(getCuratedFallbackSources('د زړه دنده څه ده؟'), []);
});


test('provides both Quran and authoritative science references for mixed Earth-shape questions', () => {
  const question = 'ایا ځمکه هواره ده که کروي قرآن کریم کې څو ځایه ذکر شوې ده؟';
  const sources = getCuratedFallbackSources(question);
  const religiousSources = filterTrustedReligiousSources(sources, question);
  const scientificSources = filterAuthoritativeFactualSources(sources, question, 'science');

  assert.equal(sources.length, 3);
  assert.equal(religiousSources.length, 2);
  assert.equal(scientificSources.length, 1);
  assert.ok(religiousSources.every(item => /quran\.com/.test(item.url)));
  assert.match(religiousSources[0].snippet, /وَالْأَرْضَ مَدَدْنَاهَا/);
  assert.match(religiousSources[1].snippet, /وَإِلَى الْأَرْضِ كَيْفَ سُطِحَتْ/);
  assert.match(scientificSources[0].url, /noaa\.gov/);
});
