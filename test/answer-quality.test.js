'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assessAnswerQuality } = require('../lib/answer-quality');

test('rejects the malformed mixed-language Pashto answer seen in production', () => {
  const question = 'په اوداسه کې څو فرضونه دي؟';
  const answer = 'پوښتنه کې د موضوع او شواهدې پېژندې نېټه نېټه دی. لپاره د څو فرضونه، تحلیل یا جواب کې، لطفاً د موضوع، پوښتنه یا شواهد راځي ده. د ترتیبه کې، د موضوع او د preuve له توګه وارزوي ده.';
  const result = assessAnswerQuality(question, answer);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'garbled_or_template_leak');
});

test('accepts a clear Pashto answer that includes the requested count', () => {
  const result = assessAnswerQuality(
    'په اوداسه کې څو فرضونه دي؟',
    'د حنفي فقهې له مخې د اوداسه څلور فرضونه دي: د مخ مینځل، د لاسونو مینځل تر څنګلو، د سر د څلورمې برخې مسح، او د پښو مینځل تر بجلکو.',
  );
  assert.equal(result.ok, true);
});

test('rejects a count question when the answer does not contain a count', () => {
  const result = assessAnswerQuality(
    'د لمانځه شرطونه څو دي؟',
    'د لمانځه شرطونه د لمانځه د سمون لپاره اړین دي او باید مراعات شي.',
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing_requested_count');
});

test('rejects an English-only answer to a Pashto question', () => {
  const result = assessAnswerQuality(
    'د اوبو دوران څنګه ترسره کېږي؟',
    'The water cycle is the continuous movement of water between the atmosphere, land, and oceans.',
  );
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'answer_language_mismatch');
});

test('allows short direct Pashto answers and English technical terms inside Pashto', () => {
  assert.equal(assessAnswerQuality('دا څوک دی؟', 'دا احمدشاه بابا دی.').ok, true);
  assert.deepEqual(
    assessAnswerQuality('API څه شی دی؟', 'API د دوو پروګرامونو ترمنځ د اړیکې لاره ده.'),
    { ok: true, reason: 'accepted' },
  );
});

test('rejects empty output and accepts ordinary English questions in English', () => {
  assert.equal(assessAnswerQuality('سلام؟', '').ok, false);
  assert.equal(assessAnswerQuality('What is AI?', 'AI is artificial intelligence.').ok, true);
});
