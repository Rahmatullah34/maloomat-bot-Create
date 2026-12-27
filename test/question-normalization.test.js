'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeQuestionForIntent, isQuestionLike } = require('../lib/question-normalization');

test('normalizes Pashto and Dari spelling variants and preserves question marks', () => {
  const normalized = normalizeQuestionForIntent('د کونکور آماده‌ګۍ او مالوماتو په اړه؟');
  assert.match(normalized, /کانکور/);
  assert.match(normalized, /آمادګي/);
  assert.match(normalized, /معلومات/);
  assert.equal(normalized.endsWith('؟'), true);
  assert.equal(normalizeQuestionForIntent('پرکټ یا فلنګ؟').endsWith('؟'), true);
});

test('detects clear question intent without requiring a question mark', () => {
  assert.equal(isQuestionLike('د انسان د زړه دنده څه ده'), true);
  assert.equal(isQuestionLike('د زغرې په اړه معلومات راکړه'), true);
  assert.equal(isQuestionLike('پرکټ یا فلنګ لمونځ روا ده او که نه'), true);
  assert.equal(isQuestionLike('Explain photosynthesis'), true);
});

test('does not treat greetings, ordinary statements, or creative commands as questions', () => {
  assert.equal(isQuestionLike('سلام علیکم'), false);
  assert.equal(isQuestionLike('نن هوا ښه ده'), false);
  assert.equal(isQuestionLike('د چاپېریال په اړه مقاله ولیکه'), false);
  assert.equal(isQuestionLike('دا پوښتنه؟ خو دلته نور متن شته'), false);
});
