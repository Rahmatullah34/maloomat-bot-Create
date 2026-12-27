'use strict';

function normalizeQuestionForIntent(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\uFEFF]/gu, '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/gu, '')
    .replace(/ـ/gu, '')
    .replace(/[أإآٱ]/gu, 'ا')
    .replace(/[يى]/gu, 'ی')
    .replace(/ك/gu, 'ک')
    .replace(/[ۀة]/gu, 'ه')
    .replace(/گ/gu, 'ګ')
    // د پوښتنې نښې «؟» او «?» قصداً ساتل کېږي.
    .replace(/[،,:;.!(){}\[\]"'«»“”’]/gu, ' ')
    .replace(/(?:کنکور|کونکور)/gu, 'کانکور')
    .replace(/(?:آ?ماده[\s-]*ګ(?:ي|ۍ|ی)|آ?ماد(?:ګي|ګی|ګۍ|گی)|آ?مادگی|امادگی)/gu, 'آمادګي')
    .replace(/مالومات/gu, 'معلومات')
    .replace(/(?:انټرنټ|انترنت)/gu, 'انټرنېټ')
    .replace(/(?:فېسبوک|فيسبوک|فیس\s*بوک)/gu, 'فیسبوک')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isQuestionLike(value) {
  const raw = String(value || '').trim();
  if (raw.length < 2 || raw.length > 700) return false;
  if (/[؟?]\s*["'»”’)}\]]*$/u.test(raw)) return true;

  const question = normalizeQuestionForIntent(raw);
  if (!question) return false;

  const hasInterrogativeWord =
    /(?:^|\s)(?:ایا|آیا|څه|څوک|ولې|څنګه|کله|چېرته|چیرته|څومره|څو|کوم|کومه|کومې|کومو)(?=\s|[؟?]|$)/u.test(question) ||
    /(?:او\s*که\s*نه|که\s*نه)\s*[؟?]?\s*$/u.test(question);
  if (hasInterrogativeWord) return true;

  const hasInformationNoun =
    /(?:معلومات|تشریح|توضیح|تفصیل|تعریف|معنا|مطلب|حکم|لارښوونه|لارښود|طریقه|ځواب|پلان)/u.test(question);
  const hasRequestVerb =
    /(?:راکړه|راکړئ|وښایه|وښیه|بیان\s*کړه|تشریح\s*کړه|تعریف\s*کړه|ووایه|جوړ\s*کړه)/u.test(question);
  if (hasInformationNoun && hasRequestVerb) return true;

  return /^(?:explain|define|describe|tell\s+me|what\s+is|who\s+is|how\s+to|give\s+me|show\s+me|where\s+is|when\s+is)\b/iu.test(question);
}

module.exports = { normalizeQuestionForIntent, isQuestionLike };
