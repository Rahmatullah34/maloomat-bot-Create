'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizePoliticalTopicText,
  isRestrictedPoliticalTopic,
  isNewsOrMediaRequest,
  RESTRICTED_POLITICAL_REPLY,
} = require('../lib/restricted-political-topic');

test('blocks explicit Pashto political topics', () => {
  const questions = [
    'په افغانستان کې سیاست څه ډول دی؟',
    'سیاسي بحث پیل کړو؟',
    'د افغانستان د ټاکنو مهالوېش څه دی؟',
    'د ولسمشر دندې څه دي؟',
    'د پارلمان جوړښت څه دی؟',
    'د سیاسي ګوندونو په اړه معلومات راکړه؟',
    'د حکومت سیاست څه ډول دی؟',
    'د طالبانو په اړه معلومات راکړه؟',
  ];
  for (const question of questions) assert.equal(isRestrictedPoliticalTopic(question), true, question);
});

test('blocks Dari political topics', () => {
  const questions = [
    'سیاست در افغانستان چیست؟',
    'انتخابات چه زمانی برگزار می‌شود؟',
    'رئیس جمهور چه وظایفی دارد؟',
    'احزاب سیاسی چه هستند؟',
    'حکومت و پارلمان چه صلاحیت‌هایی دارند؟',
  ];
  for (const question of questions) assert.equal(isRestrictedPoliticalTopic(question), true, question);
});

test('blocks English political topics', () => {
  const questions = [
    'What is politics?',
    'Who is the president?',
    'What are the latest election results?',
    'Explain the parliament structure.',
    'What is the opposition?',
    'What does the prime minister do?',
  ];
  for (const question of questions) assert.equal(isRestrictedPoliticalTopic(question), true, question);
});

test('political news and media requests are also blocked', () => {
  const questions = [
    'د طالبانو تازه خبرونه راکړه؟',
    'د اسلامي امارت په اړه رسنۍ څه وايي؟',
    'د افغانستان د ټاکنو تازه خبرونه څه دي؟',
    'Latest news about the Taliban',
    'What are media reports saying about the Islamic Emirate?',
    'Find recent news articles about the government',
  ];
  for (const question of questions) {
    assert.equal(isNewsOrMediaRequest(question), true, question);
    assert.equal(isRestrictedPoliticalTopic(question), true, question);
  }
});

test('does not block unrelated religious, science, or school questions', () => {
  const questions = [
    'د اسلام پنځه بناوې څه دي؟',
    'د زړه دنده څه ده؟',
    'طالب علم څه معنا لري؟',
    'اسلامي تاریخ څه ته وایي؟',
    'د افغانستان غرونه کوم دي؟',
    'د ښوونځي د ریاضي مضمون څنګه زده کړم؟',
  ];
  for (const question of questions) assert.equal(isRestrictedPoliticalTopic(question), false, question);
});

test('normalizes Arabic-script letter variants and punctuation', () => {
  assert.equal(normalizePoliticalTopicText('امارت اسلامی'), normalizePoliticalTopicText('امارت اسلامي'));
  assert.equal(isRestrictedPoliticalTopic('ا م ا ر ت اسلامي'), false);
});

test('political restriction reply states the group rule clearly', () => {
  assert.match(RESTRICTED_POLITICAL_REPLY, /بښنه غواړم/);
  assert.match(RESTRICTED_POLITICAL_REPLY, /سیاسي موضوعات/);
  assert.match(RESTRICTED_POLITICAL_REPLY, /منع دي/);
});
