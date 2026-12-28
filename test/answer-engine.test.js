'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnswerEngine } = require('../lib/answer-engine');

function makeDependencies(overrides = {}) {
  const messages = [];
  const deliveries = [];
  const state = { searches: 0, summaries: 0 };
  const dependencies = {
    ENABLE_GROUP_QA: true,
    ENABLE_INTERNET_SEARCH: true,
    ENABLE_AI_SUMMARIZATION: true,
    looksLikeQuestion: () => true,
    isSensitiveSafetyRequest: () => false,
    safeSend: async (_socket, _jid, payload, options) => {
      messages.push(String(payload?.text || ''));
      deliveries.push({ payload, options });
      return { key: { id: 'test-message' } };
    },
    buildVerifiedQuranLongestWordAnswer: () => null,
    answerSimpleMathQuestion: () => null,
    answerCommonPashtoQuestion: () => null,
    answerIdentityQuestion: () => null,
    buildAnswerPlan: () => ({ category: 'general', detailed: false }),
    requiresFactualSourceEvidence: () => false,
    answerFromOfflineKnowledge: () => null,
    normalizePashto: value => String(value || '').normalize('NFKC').toLowerCase(),
    hasTrustedReligiousReferenceText: () => false,
    requiresAuthoritativeReligiousSource: () => false,
    asksForReligiousReferences: () => false,
    requestsInternetSearch: () => false,
    isTimeSensitiveQuestion: () => false,
    searchInternet: async () => {
      state.searches += 1;
      return [];
    },
    isTafsirYaseerAuthorshipQuestion: () => false,
    filterTafsirYaseerAuthorSources: results => results,
    filterTrustedReligiousSources: results => results,
    summarizeSourcesInPashto: async () => {
      state.summaries += 1;
      return null;
    },
    formatVerifiedSourceLinks: () => '',
    formatInternetResults: (question, results) => 'د سرچینو پایلې: ' + question + ' (' + results.length + ')',
    readOpenRouterApiKey: () => '',
    ...overrides,
  };
  return { dependencies, messages, deliveries, state };
}

test('uses configured Cloudflare AI for no-source fallback without an OpenRouter key', async () => {
  let summaryCalls = 0;
  const context = makeDependencies({
    isAIConfigured: () => true,
    readOpenRouterApiKey: () => '',
    summarizeSourcesInPashto: async () => {
      summaryCalls += 1;
      return 'دا د Cloudflare د بدیل ځواب ازموینه ده.';
    },
  });
  const answer = createAnswerEngine(context.dependencies);

  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'Cloudflare Workers AI څنګه کار کوي؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.equal(summaryCalls, 1);
  assert.match(context.messages[0], /Cloudflare د بدیل ځواب/);
});

test('uses the curated Al-Hidayah entry instead of a generic or incomplete web summary', async () => {
  const localAnswer = '📘 د الهدایة لیکوال برهان‌الدین المرغیناني دی؛ کتاب طهارت، عبادات، نکاح، معاملات او قضا رانغاړي. Cambridge University Press.';
  const context = makeDependencies({
    answerFromOfflineKnowledge: () => localAnswer,
    requiresFactualSourceEvidence: () => true,
    searchInternet: async () => {
      throw new Error('Al-Hidayah overview should use the curated answer, not generic web search.');
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'الهدایه کتاب چا لیکی او کوم مسایل لری؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.equal(context.state.summaries, 0);
  assert.match(context.messages[0], /برهان‌الدین المرغیناني/);
  assert.match(context.messages[0], /طهارت/);
  assert.match(context.messages[0], /Cambridge University Press/);
});

test('answers current Afghanistan date questions deterministically from the Kabul clock', async () => {
  const context = makeDependencies({
    getAfghanistanDateContext: () => ({
      gregorianDate: '2026-11-05',
      gregorianLongDate: 'November 5, 2026',
      solarHijriDate: '۱۴۰۵ عقرب ۱۴',
      localTime: '19:37',
    }),
    readOpenRouterApiKey: () => 'test-key',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'نن کومه نېټه ده؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.equal(context.state.summaries, 0);
  assert.match(context.messages[0], /November 5, 2026/);
  assert.match(context.messages[0], /2026-11-05/);
  assert.match(context.messages[0], /۱۴۰۵ عقرب ۱۴/);
  assert.match(context.messages[0], /19:37/);
});

test('blocks all political group questions, including political news, before local answers, web search, or AI', async () => {
  const context = makeDependencies({
    readOpenRouterApiKey: () => 'test-key',
    answerFromOfflineKnowledge: () => 'دا باید د محلي پوهې له لارې ځواب نه شي.',
    searchInternet: async () => {
      context.state.searches += 1;
      return [{ title: 'Should not be searched', url: 'https://example.org', snippet: 'blocked topic' }];
    },
    summarizeSourcesInPashto: async () => {
      context.state.summaries += 1;
      return 'دا باید د AI ځواب نه وي.';
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د افغانستان د ټاکنو په اړه تازه خبرونه څه دي؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.equal(context.state.summaries, 0);
  assert.equal(context.messages.length, 1);
  assert.match(context.messages[0], /بښنه غواړم/);
  assert.match(context.messages[0], /سیاسي موضوعات/);
  assert.match(context.messages[0], /منع دي/);
  assert.doesNotMatch(context.messages[0], /AI ځواب|سرچینې|طالبان/);
});

test('group politics ban does not apply to the owner private chat', async () => {
  const context = makeDependencies({
    answerCommonPashtoQuestion: () => 'دا د شخصي چټ ازمېښتي ځواب دی.',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'owner@s.whatsapp.net',
    'owner@s.whatsapp.net',
    'د افغانستان سیاست څه ډول دی؟',
    'owner',
  );

  assert.equal(handled, true);
  assert.equal(context.messages.length, 1);
  assert.match(context.messages[0], /شخصي چټ/);
  assert.doesNotMatch(context.messages[0], /سیاسي موضوعات.*منع دي/);
});

test('does not block an unrelated Islamic question in the answer engine', async () => {
  const context = makeDependencies({
    answerFromOfflineKnowledge: () => 'د اسلام پنځه بناوې شهادت، لمونځ، روژه، زکات او حج دي.',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د اسلام پنځه بناوې څه دي؟',
    'member',
  );
  assert.equal(handled, true);
  assert.match(context.messages[0], /شهادت|بناوې/);
  assert.doesNotMatch(context.messages[0], /معلومات فعلاً زموږ په خدمت کې نشته/);
});

test('stops sensitive person-location or harm requests before web search', async () => {
  const context = makeDependencies({ isSensitiveSafetyRequest: () => true });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', 'دا چیرته اوسي؟', 'member');
  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.match(context.messages[0], /شخصي پتې|تعقیب|زیان رسولو/);
});

test('answers a stable local-knowledge question without calling external providers', async () => {
  const context = makeDependencies({
    answerFromOfflineKnowledge: () => 'دا د بوټ د محلي زېرمې ازمویښتي ځواب دی.',
    normalizePashto: value => String(value || '').normalize('NFKC').toLowerCase(),
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', 'زړه څه کوي؟', 'member');
  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.match(context.messages[0], /محلي زېرمې/);
});

test('answers Ahmad Shah reign-length questions concisely when AI summarization fails', async () => {
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'history', detailed: true }),
    requiresFactualSourceEvidence: () => true,
    searchInternet: async () => [
      {
        title: 'Afghanistan x. Political History — Encyclopaedia Iranica',
        snippet: 'Ahmad Shah Dorrani (1747–1772).',
      },
    ],
    summarizeSourcesInPashto: async () => null,
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'احمدشاه بابا څوکاله واکمني وکړه؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(
    context.messages[0],
    'احمدشاه بابا له ۱۷۴۷م تر ۱۷۷۲م پورې نږدې ۲۵ کاله واکمني وکړه.\n\nسرچینه: دائرةالمعارف ایرانیکا، «د افغانستان سیاسي تاریخ».',
  );
  assert.doesNotMatch(context.messages[0], /\\n/);
  assert.doesNotMatch(context.messages[0], /1911|1724|1773|https?:\/\//i);
});
test('combines a grounded AI summary without exposing source URLs or link lists', async () => {
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'general', detailed: true }),
    searchInternet: async () => {
      context.state.searches += 1;
      return [{ title: 'Reference page', url: 'https://example.org/reference', snippet: 'Relevant reference excerpt', provider: 'test' }];
    },
    summarizeSourcesInPashto: async () => {
      context.state.summaries += 1;
      return 'دا د ازموینې لنډیز دی.';
    },
    formatVerifiedSourceLinks: () => '\n\nد تایید شوو سرچینو لینکونه',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', 'دا موضوع په تفصیل تشریح کړه؟', 'member');
  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.equal(context.state.summaries, 1);
  assert.match(context.messages[0], /د ازموینې لنډیز/);
  assert.doesNotMatch(context.messages[0], /تایید شوو سرچینو لینکونه|https?:\/\//i);
  assert.match(context.messages[0], /د افغان AI ځواب/);
  assert.match(context.messages[0], /🗺️/);
  assert.doesNotMatch(context.messages[0], /🇦🇫/);
  assert.doesNotMatch(context.messages[0], /د AI ځواب/);
});

test('removes raw URLs from stored local knowledge while retaining readable source names', async () => {
  const context = makeDependencies({
    answerFromOfflineKnowledge: () => '📚 د کتاب پېژندنه\n\n📖 سرچینې: Cambridge University Press: https://www.cambridge.org/book/123',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', 'دا کتاب څه دی؟', 'member');
  assert.equal(handled, true);
  assert.match(context.messages[0], /Cambridge University Press/);
  assert.doesNotMatch(context.messages[0], /https?:\/\//i);
});


test('summarizes a mixed religion-science question when trusted evidence from both lanes is present', async () => {
  const sourceKinds = [];
  const sources = [
    {
      title: 'Al-Hijr 15:19 — Quran.com',
      url: 'https://quran.com/15/19',
      snippet: 'The Quran verse says: And the earth — We spread it out, and cast therein firmly set mountains.',
    },
    {
      title: 'Is the Earth round? — NOAA National Ocean Service',
      url: 'https://oceanservice.noaa.gov/facts/earth-round.html',
      snippet: 'Earth is an irregularly shaped ellipsoid, bulging at the equator; mountains and ocean trenches also affect its shape.',
    },
  ];
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'science', detailed: true, mixedReligionScience: true }),
    requiresFactualSourceEvidence: () => true,
    searchInternet: async () => {
      context.state.searches += 1;
      return sources;
    },
    filterTrustedReligiousSources: results => results.filter(item => /quran\.com/.test(item.url)),
    summarizeSourcesInPashto: async (_question, results) => {
      context.state.summaries += 1;
      sourceKinds.push(...results.map(item => item.evidenceType));
      return 'د قرآن د آیتونو تعبیر باید له علمي اندازه‌ګیرۍ جلا وکتل شي؛ د NOAA له مخې ځمکه نامنظمه بیضوي بڼه لري.';
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'ایا ځمکه هواره ده که کروي او قرآن کریم په دې اړه څه وايي؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.equal(context.state.summaries, 1);
  assert.ok(sourceKinds.includes('دیني او تفسیري سرچینه'));
  assert.ok(sourceKinds.includes('علمي او تجربوي سرچینه'));
  assert.match(context.messages[0], /د قرآن د آیتونو تعبیر/);
  assert.doesNotMatch(context.messages[0], /https?:\/\//i);
});

test('shows separate grounded Quran and science excerpts when AI summarization fails', async () => {
  const sources = [
    {
      title: 'Al-Hijr 15:19 — Quran.com',
      url: 'https://quran.com/15/19',
      snippet: 'The Quran verse says: And the earth — We spread it out, and cast therein firmly set mountains.',
      evidenceType: 'دیني او تفسیري سرچینه',
    },
    {
      title: 'Is the Earth round? — NOAA National Ocean Service',
      url: 'https://oceanservice.noaa.gov/facts/earth-round.html',
      snippet: 'Earth is an irregularly shaped ellipsoid, bulging at the equator; mountains and ocean trenches also affect its shape.',
      evidenceType: 'علمي او تجربوي سرچینه',
    },
  ];
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'science', detailed: true, mixedReligionScience: true }),
    requiresFactualSourceEvidence: () => true,
    searchInternet: async () => {
      context.state.searches += 1;
      return sources;
    },
    filterTrustedReligiousSources: results => results.filter(item => String(item.url || '').includes('quran.com')),
    summarizeSourcesInPashto: async () => {
      context.state.summaries += 1;
      return null;
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'ایا ځمکه هواره ده که کروي او قرآن کریم په دې اړه څه وايي؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.equal(context.state.summaries, 1);
  assert.match(context.messages[0], /Al-Hijr 15:19 — Quran.com/);
  assert.match(context.messages[0], /NOAA National Ocean Service/);
  assert.match(context.messages[0], /Earth is an irregularly shaped ellipsoid/);
  assert.match(context.messages[0], /آیت ژباړه او علمي اندازه‌ګیري جلا شواهد دي/);
  assert.ok(!context.messages[0].includes('https://') && !context.messages[0].includes('http://'));
});

test('does not present one-sided evidence as a complete answer to a mixed religion-science question', async () => {
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'science', detailed: true, mixedReligionScience: true }),
    requiresFactualSourceEvidence: () => true,
    searchInternet: async () => {
      context.state.searches += 1;
      return [{
        title: 'Earth Fact Sheet',
        url: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/earthfact.html',
        snippet: 'Earth is an oblate spheroid.',
        provider: 'NASA',
      }];
    },
    filterTrustedReligiousSources: () => [],
    summarizeSourcesInPashto: async () => null,
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'ایا ځمکه هواره ده که کروي او قرآن کریم په دې اړه څه وايي؟',
    'member',
  );
  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.match(context.messages[0], /قطعي نتیجه نه وړاندې کوم/);
  assert.doesNotMatch(context.messages[0], /Earth Fact Sheet|https?:/i);
});

test('labels a source-required answer as unverified when no online source was found', async () => {
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'history', detailed: true }),
    requiresFactualSourceEvidence: () => true,
    readOpenRouterApiKey: () => 'test-key',
    searchInternet: async () => {
      context.state.searches += 1;
      return [];
    },
    summarizeSourcesInPashto: async () => 'دا د موضوع عمومي تشریح ده.',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د یوه تاریخي موضوع عمومي شالید څه دی؟',
    'member',
  );

  assert.equal(handled, true);
  assert.match(context.messages[0], /عمومي تشریح/);
  assert.match(context.messages[0], /معتبره آنلاین سرچینه په دې ځل ونه موندل شوه/);
  assert.match(context.messages[0], /د آنلاین تایید شوې حوالې بدیل نه ده/);
});

test('does not invent a precise religious answer when authoritative evidence is unavailable', async () => {
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'religion', detailed: true }),
    requiresAuthoritativeReligiousSource: () => true,
    readOpenRouterApiKey: () => 'test-key',
    searchInternet: async () => {
      context.state.searches += 1;
      return [];
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', 'د حدیث کره حواله راکړه؟', 'member');
  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.match(context.messages[0], /باوري سرچینه|شواهد|نه اټکلم/);
});

test('formats Markdown emitted in answers using WhatsApp text syntax', async () => {
  const context = makeDependencies({
    answerSimpleMathQuestion: () => '## د حساب ځواب\n\n**پایله: ۴**\n- لومړی ټکی',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', '۲ جمع ۲ څو کېږي؟', 'member');

  assert.equal(handled, true);
  assert.equal(context.messages[0], 'د حساب ځواب\n\n*پایله: ۴*\n• لومړی ټکی');
});

test('mentions the questioner and quotes the original group message for answer-engine replies', async () => {
  const context = makeDependencies({
    answerSimpleMathQuestion: () => 'د ازموینې ځواب دی.',
  });
  const answer = createAnswerEngine(context.dependencies);
  const originalMessage = {
    key: { remoteJid: '12345@g.us', id: 'original-message', participant: '15551230000@s.whatsapp.net' },
    message: { conversation: 'دا څو کېږي؟' },
  };
  const handled = await answer(
    {},
    '12345@g.us',
    '15551230000@s.whatsapp.net',
    'دا څو کېږي؟',
    'ازموینه',
    { message: originalMessage, mentionJid: '15551230000@s.whatsapp.net' },
  );

  assert.equal(handled, true);
  assert.deepEqual(context.deliveries[0].payload.mentions, ['15551230000@s.whatsapp.net']);
  assert.match(context.deliveries[0].payload.text, /^@15551230000\s/);
  assert.equal(context.deliveries[0].options.quoted, originalMessage);
});

test('uses the quoted message as context for successive WhatsApp follow-up replies', async () => {
  const searchedQuestions = [];
  const context = makeDependencies({
    searchInternet: async question => {
      searchedQuestions.push(question);
      return [];
    },
  });
  const answer = createAnswerEngine(context.dependencies);

  await answer(
    {},
    '12345@g.us',
    '15551230000@s.whatsapp.net',
    'ولې؟',
    'ازموینه',
    {
      message: { key: { id: 'reply-one' } },
      quotedText: 'د زړه دنده څه ده؟',
    },
  );
  await answer(
    {},
    '12345@g.us',
    '15551230000@s.whatsapp.net',
    'دا څنګه کار کوي؟',
    'ازموینه',
    {
      message: { key: { id: 'reply-two' } },
      quotedText: 'زړه وینه ټول بدن ته پمپ کوي.',
    },
  );

  assert.equal(searchedQuestions.length, 2);
  assert.match(searchedQuestions[0], /د زړه دنده څه ده؟/);
  assert.match(searchedQuestions[0], /ولې؟/);
  assert.doesNotMatch(searchedQuestions[0], /د WhatsApp د مخکیني پیغام متن|لارښوونه/);
  assert.match(searchedQuestions[1], /دا څنګه کار کوي؟/);
  assert.doesNotMatch(searchedQuestions[1], /د WhatsApp د مخکیني پیغام متن|لارښوونه/);
  assert.equal(context.deliveries.length, 2);
  assert.equal(context.deliveries[0].options.quoted.key.id, 'reply-one');
  assert.equal(context.deliveries[1].options.quoted.key.id, 'reply-two');
});



test('keeps the original question and up to five successive WhatsApp reply turns isolated per sender', async () => {
  const summaryPrompts = [];
  const searchQueries = [];
  const context = makeDependencies({
    readOpenRouterApiKey: () => 'test-key',
    searchInternet: async query => {
      searchQueries.push(query);
      return [];
    },
    summarizeSourcesInPashto: async question => {
      summaryPrompts.push(question);
      return 'د ازموینې ځواب ' + summaryPrompts.length;
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const chat = '12345@g.us';
  const sender = '15551230000@s.whatsapp.net';

  await answer({}, chat, sender, 'افغانستان څو ولایتونه لري؟', 'ازموینه');
  assert.equal(context.messages.length, 1);

  const followups = [
    'نور وضاحت راکړه؟',
    'ولې؟',
    'څنګه؟',
    'یو مثال هم راکړه؟',
    'لنډیز یې راکړه؟',
  ];

  for (let index = 0; index < followups.length; index += 1) {
    const quotedText = context.messages[context.messages.length - 1];
    await answer(
      {},
      chat,
      sender,
      followups[index],
      'ازموینه',
      {
        message: { key: { id: 'reply-' + (index + 1) } },
        quotedText,
      },
    );
  }

  assert.equal(summaryPrompts.length, 6);
  assert.match(summaryPrompts[5], /افغانستان څو ولایتونه لري/);
  for (const followup of followups) {
    assert.ok(summaryPrompts[5].includes(followup), 'د پنځو Reply پړاوونو مخینه باید وساتل شي: ' + followup);
  }
  assert.equal(context.deliveries.length, 6);
  assert.equal(context.deliveries[5].options.quoted.key.id, 'reply-5');
  assert.equal(searchQueries.length, 5);
  assert.doesNotMatch(searchQueries[4], /د همدې کارن د وروستي بحث مخینه|د کارن پوښتنه\/تعقیب/);
});


test('routes a requested Pashto article through the configured free creative text generator', async () => {
  let creativePrompt = '';
  const context = makeDependencies({
    generateCreativeText: async prompt => {
      creativePrompt = prompt;
      return '## د چاپېریال په اړه مقاله\n\nدا د ازموینې مقاله ده.';
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'مقاله: د چاپېریال په اړه مقاله ولیکه؟',
    'member',
  );

  assert.equal(handled, true);
  assert.match(creativePrompt, /د لیکنې دنده/);
  assert.match(creativePrompt, /چاپېریال/);
  assert.match(context.messages[0], /د چاپېریال په اړه مقاله/);
  assert.equal(context.state.searches, 0);
});


test('answers only messages ending in a question mark, including replies', async () => {
  const context = makeDependencies({
    ENABLE_INTERNET_SEARCH: false,
    ENABLE_AI_SUMMARIZATION: false,
    looksLikeQuestion: value => {
      const text = String(value || '').trim();
      return text.endsWith('؟') || text.endsWith('?');
    },
    answerCommonPashtoQuestion: value => {
      const text = String(value || '').trim();
      return text.endsWith('؟') || text.endsWith('?')
        ? 'دا د پوښتنې ازمویښتي ځواب دی.'
        : null;
    },
  });
  const answer = createAnswerEngine(context.dependencies);

  const ordinaryRequest = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'معلومات راکړه',
    'member',
    {
      message: { key: { id: 'reply-without-mark' } },
      quotedText: 'د چاپېریال په اړه مخکینی ځواب',
    },
  );
  assert.equal(ordinaryRequest, false);
  assert.equal(context.messages.length, 0);

  const actualQuestion = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د چاپېریال ساتنه ولې مهمه ده؟',
    'member',
  );
  assert.equal(actualQuestion, true);
  assert.equal(context.messages.length, 1);
  assert.match(context.messages[0], /د پوښتنې ازمویښتي ځواب/);
});

test('does not invoke any creative service if its prefixed command lacks a final question mark', async () => {
  let creativeCalls = 0;
  let imageCalls = 0;
  const context = makeDependencies({
    ENABLE_INTERNET_SEARCH: false,
    ENABLE_AI_SUMMARIZATION: false,
    generateCreativeText: async () => { creativeCalls += 1; return 'no'; },
    generateImage: async () => { imageCalls += 1; return { buffer: Buffer.from('x') }; },
  });
  const answer = createAnswerEngine(context.dependencies);
  for (const command of [
    'لیکنه: د چاپېریال په اړه لیکنه ولیکه',
    'مقاله: د تعلیم په اړه مقاله ولیکه',
    'کتاب: د پښتو ژبې کتاب پیل کړه',
    'عکس: د افغانستان غرونه جوړ کړه',
  ]) {
    const handled = await answer({}, 'group@g.us', 'sender@s.whatsapp.net', command, 'member');
    assert.equal(handled, false, command);
  }
  assert.equal(creativeCalls, 0);
  assert.equal(imageCalls, 0);
  assert.equal(context.messages.length, 0);
});

test('does not send an ordinary article request to the creative generator without a prefix', async () => {
  let creativeCalls = 0;
  const context = makeDependencies({
    ENABLE_INTERNET_SEARCH: false,
    ENABLE_AI_SUMMARIZATION: false,
    generateCreativeText: async () => {
      creativeCalls += 1;
      return 'دا باید د عادي غوښتنې لپاره ونه کارول شي.';
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د چاپېریال په اړه مقاله ولیکه',
    'member',
  );
  assert.equal(handled, false);
  assert.equal(creativeCalls, 0);
  assert.equal(context.state.searches, 0);
  assert.equal(context.messages.length, 0);
});

test('clearly disables image generation even when an old generator is supplied', async () => {
  let imageGeneratorCalled = false;
  const context = makeDependencies({
    generateImage: async () => {
      imageGeneratorCalled = true;
      return { buffer: Buffer.from('should-not-be-generated'), mimeType: 'image/jpeg' };
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'عکس: د ښوونځي عکس جوړ کړه؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(imageGeneratorCalled, false);
  assert.match(context.messages[0], /د عکس جوړولو ځانګړنه اوس نه کارول کېږي/);
});

test('routes Afghanistan weather questions directly to the live weather service', async () => {
  const context = makeDependencies({
    getWeatherAnswer: async question => 'د هوا ازموینې ځواب: ' + question,
    searchInternet: async () => {
      throw new Error('weather must not fall through to general web search');
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'د کابل د هوا ککړتیا څه ده؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 0);
  assert.match(context.messages[0], /د هوا ازموینې ځواب: د کابل د هوا ککړتیا/);
});


test('routes an unfamiliar local prayer phrase through the normal answer path', async () => {
  const context = makeDependencies({
    readOpenRouterApiKey: () => 'test-key',
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'فرکټ یا فلنګ لمونځ روا ده او که نه؟',
    'member',
  );

  assert.equal(handled, true);
  assert.doesNotMatch(context.messages[0], /کلمه لږ روښانه کړه/);
  assert.equal(context.state.searches, 0);
  assert.equal(context.state.summaries, 1);
});

test('answers a wudu-faraid count question from a verified Hanafi source when AI summarization fails', async () => {
  const { isWuduFaraidEvidenceSource } = require('../lib/religious-source-policy');
  const source = {
    title: 'Death by Wudu?',
    url: 'https://seekersguidance.org/answers/hanafi-fiqh/death-by-wudu/',
    snippet: 'The obligatory acts of wudu are merely four: washing the entire face, arms up to the elbows, a quarter of the head, and the feet up to the ankles.',
  };
  const context = makeDependencies({
    buildAnswerPlan: () => ({ category: 'religion', detailed: false }),
    requiresAuthoritativeReligiousSource: () => true,
    searchInternet: async () => {
      context.state.searches += 1;
      return [source];
    },
    filterTrustedReligiousSources: results => results.filter(isWuduFaraidEvidenceSource),
    summarizeSourcesInPashto: async () => {
      context.state.summaries += 1;
      return null;
    },
  });
  const answer = createAnswerEngine(context.dependencies);
  const handled = await answer(
    {},
    'group@g.us',
    'sender@s.whatsapp.net',
    'په اوداسه کې څو فرضونه دي؟',
    'member',
  );

  assert.equal(handled, true);
  assert.equal(context.state.searches, 1);
  assert.equal(context.state.summaries, 1);
  assert.match(context.messages[0], /د حنفي فقهې له مخې/);
  assert.match(context.messages[0], /څلور فرضونه/);
  assert.match(context.messages[0], /ټول مخ مینځل/);
  assert.match(context.messages[0], /تر څنګلو پورې/);
  assert.match(context.messages[0], /څلورمې برخې مسح/);
  assert.match(context.messages[0], /تر بجلکو پورې/);
  assert.match(context.messages[0], /SeekersGuidance/);
  assert.doesNotMatch(context.messages[0], /https?:\/\//i);
});
