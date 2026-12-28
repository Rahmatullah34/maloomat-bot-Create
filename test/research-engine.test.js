'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { canonicalResultUrl, canUseUnverifiedGeneralKnowledgeFallback, getAfghanistanDateContext, isCompleteAIAnswer, formatVerifiedSourceLinks, formatInternetResults, rankMixedEvidenceSources, buildOpenRouterBudgetFallbackPayload, buildOpenRouterSecondaryFreeFallbackPayload, isOpenRouterBudgetExceeded } = require('../lib/research-engine');

test('rejects empty, cut-off, or unbalanced-Markdown AI answers', () => {
  assert.equal(isCompleteAIAnswer(''), false);
  assert.equal(isCompleteAIAnswer('د لمانځه **'), false);
  assert.equal(isCompleteAIAnswer('دا بشپړ ځواب دی او'), false);
  assert.equal(isCompleteAIAnswer('دا بشپړ ځواب دی:'), false);
  assert.equal(isCompleteAIAnswer('**دا بشپړ ځواب دی.**'), true);
  assert.equal(isCompleteAIAnswer('دا عادي او بشپړ ځواب دی.'), true);
});

test('canonicalizes web links and removes common tracking parameters', () => {
  assert.equal(
    canonicalResultUrl('https://example.org/page?utm_source=facebook&article=42#section'),
    'https://example.org/page?article=42',
  );
});

test('rejects non-web protocols and malformed URLs from source-link handling', () => {
  assert.equal(canonicalResultUrl('javascript:alert(1)'), '');
  assert.equal(canonicalResultUrl('data:text/plain,hello'), '');
  assert.equal(canonicalResultUrl('not a url'), '');
});

test('allows a cautious general-knowledge fallback for stable topics when search evidence is missing', () => {
  assert.equal(
    canUseUnverifiedGeneralKnowledgeFallback('د سړې جګړې تاریخ څه و؟'),
    true,
  );
  assert.equal(
    canUseUnverifiedGeneralKnowledgeFallback('What is political propaganda?'),
    true,
  );
});

test('does not use a general-knowledge fallback for current updates or explicit source requests', () => {
  assert.equal(
    canUseUnverifiedGeneralKnowledgeFallback('د افغانستان تازه خبرونه څه دي؟'),
    false,
  );
  assert.equal(
    canUseUnverifiedGeneralKnowledgeFallback('د سړې جګړې سرچینې او حوالې راکړه؟'),
    false,
  );
});


test('never renders raw source URLs in user-facing search summaries', () => {
  const sources = [{
    title: 'NASA Earth Fact Sheet',
    url: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/earthfact.html',
    provider: 'NASA',
    snippet: 'Earth is an oblate spheroid.',
  }];
  assert.equal(formatVerifiedSourceLinks(sources), '');
  const text = formatInternetResults('د ځمکې بڼه څه ده؟', sources);
  assert.match(text, /NASA Earth Fact Sheet/);
  assert.match(text, /Earth is an oblate spheroid/);
  assert.doesNotMatch(text, /https?:\/\//i);
});

test('uses the real Asia/Kabul date and Afghan Solar Hijri calendar instead of a stale model date', () => {
  const current = getAfghanistanDateContext(new Date('2026-11-05T15:07:00.000Z'));
  assert.equal(current.timeZone, 'Asia/Kabul');
  assert.equal(current.gregorianDate, '2026-11-05');
  assert.equal(current.solarHijriDate, '۱۴۰۵ عقرب ۱۴');
  assert.equal(current.localTime, '19:37');
  assert.match(current.systemInstruction, /2026-11-05/);
  assert.match(current.systemInstruction, /۱۴۰۵ عقرب ۱۴/);

  // د کارن په بېلګه کې راغلې پخوانۍ نېټه باید د ۱۴۰۴ عقرب ۲۷ په توګه وپېژندل شي،
  // خو د ۲۰۲۶ کال د نن ورځې په توګه هېڅکله ونه ښودل شي.
  const oldExample = getAfghanistanDateContext(new Date('2025-11-18T06:30:00.000Z'));
  assert.equal(oldExample.gregorianDate, '2025-11-18');
  assert.equal(oldExample.solarHijriDate, '۱۴۰۴ عقرب ۲۷');
});


test('ranks mixed Quran and science evidence in separate lanes without dropping either one', () => {
  const question = 'ایا ځمکه هواره ده که کروي او قرآن کریم په دې اړه څه وايي؟';
  const searchQueries = [
    'Quran earth spread out made flat verses classical tafsir Ibn Kathir Al-Tabari Al-Qurtubi',
    'Earth shape oblate spheroid scientific geodesy NASA Earth radius evidence',
  ];
  const sources = [
    {
      title: 'Al-Hijr 15:19 — Quran.com',
      url: 'https://quran.com/15/19',
      snippet: 'The Quran verse says: And the earth — We spread it out, and cast therein firmly set mountains.',
      provider: 'Quran.com',
    },
    {
      title: 'Al-Ghashiyah 88:20 — Quran.com',
      url: 'https://quran.com/88/20',
      snippet: 'The verse asks the reader to look at the earth and how it is spread out.',
      provider: 'Quran.com',
    },
    {
      title: 'Is the Earth round? — NOAA National Ocean Service',
      url: 'https://oceanservice.noaa.gov/facts/earth-round.html',
      snippet: 'Earth is an irregularly shaped ellipsoid, bulging at the equator; mountains and ocean trenches also affect its shape.',
      provider: 'NOAA',
    },
  ];

  const ranked = rankMixedEvidenceSources(question, sources, searchQueries);
  assert.equal(ranked.religiousEvidenceResults.length, 2);
  assert.equal(ranked.scientificEvidenceResults.length, 1);
  assert.equal(ranked.results.filter(item => item.evidenceType === 'دیني او تفسیري سرچینه').length, 2);
  assert.equal(ranked.results.filter(item => item.evidenceType === 'علمي او تجربوي سرچینه').length, 1);
});


test('recognizes OpenRouter 402 maximum-cost errors without retrying the paid request', () => {
  assert.equal(isOpenRouterBudgetExceeded({
    status: 402,
    metadata: { reason: 'weight_exceeds_budget', limit_source: 'openrouter_credits' },
  }), true);
  assert.equal(isOpenRouterBudgetExceeded({
    status: 402,
    metadata: { reason: 'insufficient_credits' },
  }), false);
  assert.equal(isOpenRouterBudgetExceeded({
    status: 429,
    metadata: { reason: 'weight_exceeds_budget' },
  }), false);
});

test('builds a compact free-model fallback prompt with bounded sources and output tokens', () => {
  const sources = Array.from({ length: 6 }, (_, index) => ({
    title: 'Source ' + (index + 1),
    url: 'https://example.org/' + (index + 1),
    provider: 'Example',
    snippet: 'x'.repeat(1000),
  }));
  const payload = buildOpenRouterBudgetFallbackPayload(
    'د ازموینې پوښتنه څه ده؟',
    sources,
    'د افغانستان د نېټې لارښوونه.',
    'د سرچینو د ارزونې لارښوونه.',
  );

  assert.equal(payload.model, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(payload.max_tokens, 1800);
  assert.deepEqual(payload.reasoning, { enabled: false });
  assert.equal(payload.messages[1].role, 'user');
  const serializedSources = payload.messages[1].content.slice(payload.messages[1].content.lastIndexOf('\n') + 1);
  const compactSources = JSON.parse(serializedSources);
  assert.equal(compactSources.length, 4);
  assert.ok(compactSources.every(source => source.excerpt.length <= 500));

  const secondary = buildOpenRouterSecondaryFreeFallbackPayload(payload);
  assert.equal(secondary.model, 'google/gemma-4-31b-it:free');
  assert.equal(secondary.max_tokens, 2200);
  assert.deepEqual(secondary.reasoning, { enabled: false });
  assert.equal(secondary.messages, payload.messages);
});
