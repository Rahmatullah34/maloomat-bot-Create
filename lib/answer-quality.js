'use strict';

const GARBLED_PASHTO_PATTERNS = Object.freeze([
  /پوښتنه کې د موضوع/iu,
  /شواهد[ېي] پېژند/iu,
  /تا بتوانم/iu,
  /جواب راځي ده/iu,
  /د موضوع، پوښتنه/iu,
  /د موضوع او د preuve/iu,
  /د ترتیبه کې/iu,
]);

const COUNT_QUESTION_PATTERN = /(?:څومره|(?:^|[\s،؟?!])څو(?=[\s،؟?!]|$)|شمېر|شمير|شمیره|تعداد|how many|number of|count)/iu;
const COUNT_ANSWER_PATTERN = /(?:[0-9۰-۹٠-٩]|یوولس|دولس|دیارلس|څوارلس|پنځلس|شپاړس|اوولس|اتلس|نولس|شل|دېرش|څلوېښت|پنځوس|سل|زر|یو|يو|یوه|يوه|دوه|درې|څلور|پنځه|شپږ|اووه|اوه|اته|نهه|لس|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)/iu;

function assessAnswerQuality(question, answer) {
  const prompt = String(question || '').normalize('NFKC').trim();
  const text = String(answer || '').normalize('NFKC').trim();

  if (!text || text.length < 8) {
    return { ok: false, reason: 'empty_or_too_short' };
  }

  if (GARBLED_PASHTO_PATTERNS.some(pattern => pattern.test(text))) {
    return { ok: false, reason: 'garbled_or_template_leak' };
  }

  const inputUsesArabicScript = /[\u0600-\u06FF\u0750-\u077F]/u.test(prompt);
  if (inputUsesArabicScript && text.length > 32) {
    const scriptLetters = (text.match(/[\u0600-\u06FF\u0750-\u077F]/gu) || []).length;
    const latinLetters = (text.match(/[A-Za-z]/gu) || []).length;
    if (scriptLetters < 12 || (latinLetters >= 18 && scriptLetters < latinLetters * 0.4)) {
      return { ok: false, reason: 'answer_language_mismatch' };
    }
  }

  if (COUNT_QUESTION_PATTERN.test(prompt) && !COUNT_ANSWER_PATTERN.test(text)) {
    return { ok: false, reason: 'missing_requested_count' };
  }

  return { ok: true, reason: 'accepted' };
}

module.exports = { assessAnswerQuality };
