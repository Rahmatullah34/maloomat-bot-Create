'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isTrustedReligiousDomain,
  isTrustedReligiousSource,
  filterTrustedReligiousSources,
  hasTrustedReligiousReferenceText,
  requiresAuthoritativeReligiousSource,
  isHanafiFiqhQuestion,
  isHanafiFiqhReferenceUrl,
  isPrayerRequirementQuestion,
  isPrayerRequirementEvidenceSource,
  isWuduFaraidQuestion,
  isWuduFaraidEvidenceSource,
  isPrayerConditionsQuestion,
  isPrayerConditionsBookSource,
  asksForReligiousEnumeration,
  isQuranRukuCountQuestion,
  isQuranLongestWordQuestion,
  asksForReligiousReferences,
} = require('../lib/religious-source-policy');

test('accepts established primary-text and academic reference domains', () => {
  assert.equal(isTrustedReligiousDomain('https://sunnah.com/bukhari:8'), true);
  assert.equal(isTrustedReligiousDomain('https://quran.com/2'), true);
  assert.equal(isTrustedReligiousDomain('https://www.britannica.com/topic/religion'), true);
  assert.equal(isTrustedReligiousDomain('https://www.vatican.va/'), true);
  assert.equal(isTrustedReligiousDomain('https://www.sefaria.org/'), true);
  assert.equal(isTrustedReligiousDomain('https://pashtonlegacylibrarykandahar.com/books1/3974'), true);
});

test('recognizes established Hanafi fiqh answer paths', () => {
  assert.equal(isTrustedReligiousDomain('https://islamqa.org/hanafi/daruliftaa-birmingham/172251/'), true);
  assert.equal(isTrustedReligiousDomain('https://seekersguidance.org/answers/hanafi-fiqh/repeat-prayers/'), true);
  assert.equal(isHanafiFiqhReferenceUrl('https://islamqa.org/hanafi/daruliftaa-birmingham/172251/'), true);
  assert.equal(isHanafiFiqhReferenceUrl('https://islamqa.org/shafii/example/'), false);
  assert.equal(isHanafiFiqhReferenceUrl('https://seekersguidance.org/answers/shafii-fiqh/example/'), false);
});

test('does not accept lookalike or unrelated domains', () => {
  assert.equal(isTrustedReligiousDomain('https://sunnah.com.fake-example.org/page'), false);
  assert.equal(isTrustedReligiousDomain('https://fake.sunnah.com/bukhari:8'), false);
  assert.equal(isTrustedReligiousDomain('https://notquran.com/'), false);
  assert.equal(isTrustedReligiousDomain('javascript:alert(1)'), false);
  assert.equal(isTrustedReligiousDomain('not a URL'), false);
  assert.equal(isTrustedReligiousDomain('https://random-blog.example/religion'), false);
  assert.equal(isTrustedReligiousDomain('http://sunnah.com/bukhari:8'), false);
});

test('requires a title and actual excerpt text, not only a trusted URL', () => {
  assert.equal(isTrustedReligiousSource({
    title: 'Sahih al-Bukhari',
    url: 'https://sunnah.com/bukhari:8',
    snippet: 'The text of the report is available in this excerpt and supports a claim.',
  }), true);

  assert.equal(isTrustedReligiousSource({
    title: 'Sahih al-Bukhari',
    url: 'https://sunnah.com/bukhari:8',
    snippet: '',
  }), false);

  assert.equal(isTrustedReligiousSource({
    title: 'x',
    url: 'https://sunnah.com/bukhari:8',
    snippet: 'This is a usable excerpt but the title is not meaningful.',
  }), false);
});

test('accepts an offline religious answer only when it includes an approved reference link', () => {
  assert.equal(hasTrustedReligiousReferenceText('حواله: https://sunnah.com/bukhari:8'), true);
  assert.equal(hasTrustedReligiousReferenceText('حواله: https://random-blog.example/article'), false);
  assert.equal(hasTrustedReligiousReferenceText('د سرچینې لینک نشته'), false);
});

test('allows encyclopedic references for general religious background questions', () => {
  const wiki = {
    title: 'Islam',
    url: 'https://en.wikipedia.org/wiki/Islam',
    snippet: 'Islam is an Abrahamic monotheistic religion whose central text is the Quran.',
  };
  assert.equal(isTrustedReligiousSource(wiki, 'What is Islam?'), true);
  assert.deepEqual(filterTrustedReligiousSources([wiki], 'What is Islam?').map(item => item.title), ['Islam']);
});

test('distinguishes general religious background from precise religious claims', () => {
  assert.equal(requiresAuthoritativeReligiousSource('د قیامت وړې نښې مفصل او کتابونو معلومات راکړه؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('What is a hadith?'), false);
  assert.equal(requiresAuthoritativeReligiousSource('د لمانځه فرضونه کوم دي؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('د حنفي فقهې له مخې د لمانځه فرضونه څو دي؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('د روژې فرضونه کوم دي؟'), true);
  assert.equal(isPrayerRequirementQuestion('د لمانځه فرضونه کوم دي؟'), true);
  assert.equal(isHanafiFiqhQuestion('د حنفي فقهې له مخې د لمانځه فرضونه؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('د دې حدیث کره حواله او شمېره راکړه؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('ایا دا عمل حلال دی که حرام؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('د قرآن د دې آیت کره متن او شمېره راکړه؟'), true);
});

test('requires the selected Hanafi book for prayer-condition lists and rejects Wikipedia/other mixed lists', () => {
  const question = 'د حنفي فقهې له مخې د لمانځه شرطونه څو دي؟';
  const selectedBook = {
    title: 'شروط الصلاة | مجلد 1 | صفحة 5 | فقه حنفي',
    url: 'https://ketabonline.com/ar/books/29352/read?page=1&part=1',
    snippet: 'باب شروط الصلاة، وهي ثمانية: الوضوء بالماء المطلق أو التيمم، طهارة الثوب، طهارة المكان، طهارة البدن، ستر العورة، استقبال القبلة، النية، ومعرفة أوقات الصلاة.',
  };
  const wikipedia = {
    title: 'Salah',
    url: 'https://en.wikipedia.org/wiki/Salah',
    snippet: 'Salah is the ritual prayer in Islam. It has several conditions and obligatory acts in Islamic law.',
  };
  const otherHanafiList = {
    title: 'Conditions of Salah',
    url: 'https://islamqa.org/hanafi/daruliftaa-birmingham/136138/',
    snippet: 'Hanafi Fiqh. A different fatwa lists the conditions of Salah with separate subcategories and a different count.',
  };

  assert.equal(isPrayerConditionsQuestion(question), true);
  assert.equal(isPrayerConditionsBookSource(selectedBook), true);
  assert.equal(requiresAuthoritativeReligiousSource(question), true);
  assert.equal(isTrustedReligiousSource(selectedBook, question), true);
  assert.equal(isTrustedReligiousSource(wikipedia, question), false);
  assert.equal(isTrustedReligiousSource(otherHanafiList, question), false);
  assert.equal(hasTrustedReligiousReferenceText(selectedBook.url, question), true);
  assert.equal(hasTrustedReligiousReferenceText(wikipedia.url, question), false);
  assert.deepEqual(filterTrustedReligiousSources([selectedBook, wikipedia, otherHanafiList], question), [selectedBook]);
});

test('requires a reliable source for enumerations across different religious traditions', () => {
  assert.equal(asksForReligiousEnumeration('د حنفي فقهې له مخې د لمانځه شرطونه څو دي؟'), true);
  assert.equal(asksForReligiousEnumeration('د روژې فرضونه کوم دي؟'), true);
  assert.equal(asksForReligiousEnumeration('What are the four noble truths in Buddhism?'), true);
  assert.equal(asksForReligiousEnumeration('How many books are in the Bible?'), true);
  assert.equal(asksForReligiousEnumeration('د قیامت وړې نښې مفصل او کتابونو معلومات راکړه؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('How many books are in the Bible?'), true);
});

test('applies the Shurut al-Salah special source only to Islamic Salah conditions', () => {
  assert.equal(isPrayerConditionsQuestion('د لمانځه شرطونه څو دي؟'), true);
  assert.equal(isPrayerConditionsQuestion('باب شروط الصلاة وهي ثمانية'), true);
  assert.equal(isPrayerConditionsQuestion('What are the conditions of Christian prayer?'), false);
  assert.equal(isPrayerConditionsQuestion('What are Buddhist prayer conditions?'), false);
});

test('recognizes Quran ruku-count questions and permits only its targeted references', () => {
  const question = 'قرآن کریم څو رکوع ګانې لري؟';
  assert.equal(isQuranRukuCountQuestion(question), true);
  assert.equal(isQuranRukuCountQuestion('د لمانځه رکوع څنګه ادا کېږي؟'), false);
  assert.equal(requiresAuthoritativeReligiousSource(question), true);

  const apiSource = {
    title: 'List Rukus — Quran Foundation Content API',
    url: 'https://api-docs.quran.foundation/docs/content_apis_versioned/4.0.0/list-rukus/',
    snippet: 'The Quran Foundation Content API documents the ruku numbering convention and values from 1 through 558.',
  };
  const scholarlySource = {
    title: 'مصطلح الركوع في المصاحف: مدلوله، نشأته، وأقوال العلماء فيه',
    url: 'https://search.mandumah.com/Record/771156',
    snippet: 'A peer-reviewed 2016 research article discusses differing Ruku divisions, including 540 and 558 in different printed mushaf conventions.',
  };
  const wiki = {
    title: 'Quran',
    url: 'https://en.wikipedia.org/wiki/Quran',
    snippet: 'The Quran is the central religious text of Islam, believed by Muslims to be a revelation from God.',
  };

  assert.equal(isTrustedReligiousSource(apiSource, question), true);
  assert.equal(isTrustedReligiousSource(scholarlySource, question), true);
  assert.equal(isTrustedReligiousSource(wiki, question), false);
  assert.equal(hasTrustedReligiousReferenceText(apiSource.url, question), true);
  assert.equal(hasTrustedReligiousReferenceText(scholarlySource.url, question), true);
  assert.equal(hasTrustedReligiousReferenceText(wiki.url, question), false);
});

test('rejects Wikipedia for prayer faraidh and accepts topic-specific Hanafi fatwa sources', () => {
  const question = 'د حنفي فقهې له مخې د لمانځه فرضونه کوم دي؟';
  const wiki = {
    title: 'Salah',
    url: 'https://en.wikipedia.org/wiki/Salah',
    snippet: 'Salah is the ritual prayer in Islam and one of the Five Pillars of Islam. It includes obligatory daily prayers.',
  };
  const genericHanafiSite = {
    title: 'Islamic Prayer Overview',
    url: 'https://islamqa.org/general/prayer/',
    snippet: 'A general overview of prayer in Islam, without a Hanafi school label or a list of compulsory acts.',
  };
  const hanafiFatwa = {
    title: 'What Are the Compulsory Acts of Salah',
    url: 'https://islamqa.org/hanafi/daruliftaa-birmingham/172251/what-are-the-compulsory-acts-of-salah/',
    snippet: 'Hanafi Fiqh. Darul Ifta Birmingham explains six compulsory acts (Faraidh) of Salah: first Takbir, standing, recitation, Ruku, both Sajdahs, and final sitting.',
  };
  const officialHanafiSource = {
    title: 'What Are the Compulsory Acts of Salah — Darul Ifta Birmingham',
    url: 'https://daruliftabirmingham.co.uk/what-are-the-compulsory-acts-of-salah/',
    snippet: 'Darul Ifta Birmingham answers under Hanafi Fiqh and lists six compulsory acts (Faraidh) of Salah: Takbeer Tahreemah, Qiyaam, Qiraa-ah, Rukoo, both Sajdahs, and Qa’dah Akheerah.',
  };

  assert.equal(isPrayerRequirementQuestion(question), true);
  assert.equal(isPrayerRequirementEvidenceSource(hanafiFatwa), true);
  assert.equal(isTrustedReligiousSource(wiki, question), false);
  assert.equal(isTrustedReligiousSource(genericHanafiSite, question), false);
  assert.equal(isTrustedReligiousSource(hanafiFatwa, question), true);
  assert.equal(isTrustedReligiousSource(officialHanafiSource, question), true);
  assert.equal(hasTrustedReligiousReferenceText(hanafiFatwa.url, question), true);
  assert.deepEqual(
    filterTrustedReligiousSources([wiki, genericHanafiSite, hanafiFatwa, officialHanafiSource], question)
      .map(item => item.title),
    [hanafiFatwa.title, officialHanafiSource.title]
  );
});

test('requires authoritative Islamic sources for hadith, citations, and rulings', () => {
  const wiki = {
    title: 'Signs of the Hour',
    url: 'https://en.wikipedia.org/wiki/Signs_of_the_hour',
    snippet: 'An explanatory overview that mentions several traditions and beliefs about the end times.',
  };
  const hadith = {
    title: 'Sahih al-Bukhari 1036',
    url: 'https://sunnah.com/bukhari:1036',
    snippet: 'A source text containing the narrated wording and the identified hadith reference.',
  };

  assert.equal(isTrustedReligiousSource(wiki, 'د حدیث کره حواله او شمېره راکړه'), false);
  assert.equal(isTrustedReligiousSource(wiki, 'د قیامت وړې نښې مفصل او کتابونو معلومات راکړه؟'), false);
  assert.deepEqual(
    filterTrustedReligiousSources([wiki, hadith], 'د حدیث کره حواله او شمېره راکړه').map(item => item.title),
    ['Sahih al-Bukhari 1036'],
  );
  assert.equal(hasTrustedReligiousReferenceText('https://en.wikipedia.org/wiki/Signs_of_the_hour', 'کتابونو حوالې راکړه'), false);
  assert.equal(hasTrustedReligiousReferenceText('https://sunnah.com/bukhari:1036', 'کتابونو حوالې راکړه'), true);
});

test('filters untrusted blogs and empty snippets from religious search results', () => {
  const results = [
    {
      title: 'Primary hadith text',
      url: 'https://sunnah.com/bukhari:8',
      snippet: 'A substantive passage from a primary text, long enough to serve as evidence.',
    },
    {
      title: 'Religious advice blog',
      url: 'https://random-blog.example/post',
      snippet: 'A substantive passage that is not on a recognized primary text or reference site.',
    },
    {
      title: 'Trusted URL without content',
      url: 'https://quran.com/2',
      snippet: '',
    },
  ];

  assert.deepEqual(
    filterTrustedReligiousSources(results).map(item => item.title),
    ['Primary hadith text'],
  );
  assert.deepEqual(filterTrustedReligiousSources(null), []);
});

test('distinguishes explicit source requests from general religious questions', () => {
  assert.equal(asksForReligiousReferences('د قیامت وړې نښې مفصل او د کتابونو له حوالو سره راکړه؟'), true);
  assert.equal(asksForReligiousReferences('د اسلام معنا څه ده؟'), false);
  assert.equal(asksForReligiousReferences('Give me the source references for this claim'), true);
});

test('requires authoritative sources for specific questions about the articles of faith', () => {
  assert.equal(requiresAuthoritativeReligiousSource('د ایمان شپږ ارکان کوم دي؟'), true);
  assert.equal(requiresAuthoritativeReligiousSource('Are seven articles of faith separate from belief in resurrection after death?'), true);
});

test('requires authoritative sources for Quran longest-word questions and rejects generic Wikipedia pages', () => {
  const question = 'په قرآن کریم کې تر ټولو اوږده کلمه کومه ده؟';
  const quranVerse = {
    title: 'Surah Al-Hijr 15:22 — Quran.com',
    url: 'https://quran.com/ar/al-hijr/22/translations/224',
    snippet: 'Quran text for Surah Al-Hijr 15:22 includes the exact Mushaf wording فَأَسۡقَيۡنَٰكُمُوهُ in its verse context.',
  };
  const islamweb = {
    title: 'Longest word in the Quran — IslamWeb',
    url: 'https://islamweb.net/en/printfatwa.php?id=81317',
    snippet: 'IslamWeb identifies فأسقيناكموه as the longest word in the Quran and locates it in Surah 15, verse 22.',
  };
  const wiki = {
    title: 'Quran',
    url: 'https://en.wikipedia.org/wiki/Quran',
    snippet: 'The Quran is the central religious text of Islam.',
  };

  assert.equal(isQuranLongestWordQuestion(question), true);
  assert.equal(isQuranLongestWordQuestion('What is the longest word in the Quran?'), true);
  assert.equal(isQuranLongestWordQuestion('په قرآن کې څو رکوع ګانې دي؟'), false);
  assert.equal(requiresAuthoritativeReligiousSource(question), true);
  assert.equal(isTrustedReligiousSource(quranVerse, question), true);
  assert.equal(isTrustedReligiousSource(islamweb, question), true);
  assert.equal(isTrustedReligiousSource(wiki, question), false);
  assert.deepEqual(filterTrustedReligiousSources([wiki, quranVerse, islamweb], question).map(item => item.title), [
    'Surah Al-Hijr 15:22 — Quran.com',
    'Longest word in the Quran — IslamWeb',
  ]);
});

test('requires a Hanafi fiqh source for wudu faraid counts and validates the actual four-fard evidence', () => {
  const question = 'په اوداسه کې څو فرضونه دي؟';
  const source = {
    title: 'Death by Wudu?',
    url: 'https://seekersguidance.org/answers/hanafi-fiqh/death-by-wudu/',
    snippet: 'The obligatory acts of wudu are merely four: washing the face, arms up to elbows, a quarter of the head, and feet up to ankles.',
  };
  const irrelevant = {
    title: 'General ritual purity',
    url: 'https://seekersguidance.org/answers/hanafi-fiqh/example/',
    snippet: 'A general discussion of ablution that does not state the number or acts of obligatory wudu.',
  };

  assert.equal(isWuduFaraidQuestion(question), true);
  assert.equal(isWuduFaraidQuestion('اودس څنګه وکړم؟'), false);
  assert.equal(requiresAuthoritativeReligiousSource(question), true);
  assert.equal(isWuduFaraidEvidenceSource(source), true);
  assert.equal(isWuduFaraidEvidenceSource(irrelevant), false);
  assert.equal(isTrustedReligiousSource(source, question), true);
  assert.equal(isTrustedReligiousSource(irrelevant, question), false);
  assert.equal(hasTrustedReligiousReferenceText(source.url, question), true);
});
