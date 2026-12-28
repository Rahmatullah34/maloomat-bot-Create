'use strict';

const { formatWhatsAppText } = require('./whatsapp-format');
const { isWeatherQuestion } = require('./weather-service');
const { isAlHidayahOverviewQuestion } = require('./book-source-policy');
const { filterAuthoritativeFactualSources } = require('./factual-source-policy');
const { isWuduFaraidQuestion, isWuduFaraidEvidenceSource } = require('./religious-source-policy');

const {
  isRestrictedPoliticalTopic,
  RESTRICTED_POLITICAL_REPLY,
} = require('./restricted-political-topic');
const {
  detectCreativeRequest,
  isUnprefixedCreativeRequest,
  buildCreativePrompt,
  buildImagePrompt,
  getCreativeHelpReply,
} = require('./creative-services');

function cleanQuotedTextForSearch(value) {
  return String(value || '')
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/(?:🗺️\s*)?\*?د سرچینو په مرسته د افغان AI ځواب\*?/giu, ' ')
    .replace(/(?:🗺️\s*)?\*?د افغان AI ځواب\*?/giu, ' ')
    .replace(/(?:📚\s*)?\*?د بوټ له ثبت شوو معلوماتو څخه:?\*?/giu, ' ')
    .replace(/(?:🔗\s*)?(?:د تایید شوو سرچینو لینکونه|د سرچینو لینکونه|سرچینې)\s*:[\s\S]*$/iu, ' ')
    .replace(/[*_\x60#]/gu, ' ')
    .replace(/[\r\n]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 220);
}

function buildReplySearchQuery(quotedText, followupText) {
  const followup = String(followupText || '').trim();
  if (!followup) return cleanQuotedTextForSearch(quotedText);

  // لنډې تعقیبي پوښتنې لکه «ولې؟» او «څنګه؟» د نقل شوي ځواب له موضوع پرته
  // د لټون لپاره کافي مانا نه لري؛ اوږدې او روښانه پوښتنې پخپله وپلټه.
  const needsContext = followup.length <= 55;
  if (!needsContext) return followup.slice(0, 320);

  const context = cleanQuotedTextForSearch(quotedText);
  return [context, followup].filter(Boolean).join(' ').slice(0, 320);
}

function sanitizeVisibleAnswerText(value) {
  return String(value || '')
    .replace(/\[([^\]]{1,240})\]\(https?:\/\/[^)\s]+\)/giu, '$1')
    .replace(/<https?:\/\/[^>]+>/giu, '')
    .replace(/https?:\/\/[^\s<>()]+/giu, '')
    .replace(/^\s*(?:📖|🔎|🔗)?\s*(?:د تایید شوو سرچینو لینکونه|د سرچینو لینکونه|د لټون له پایلو څخه ترلاسه شوي لینکونه|سرچینې)\s*[:：]?\s*$/gimu, '')
    .replace(/[ \t]{2,}/gu, ' ')
    .replace(/\n[ \t]*\n(?:[ \t]*\n)+/gu, '\n\n')
    .trim();
}


function buildConciseHistoricalFallback(question) {
  const text = String(question || '').normalize('NFKC');
  const isAhmadShah = /احمد\s*شاه|احمدشاه|ahmad\s+shah|ahmed\s+shah|durrani|dorrani|abdali/iu.test(text);
  const asksReignLength = /څو[ \t]*کال|څومره[ \t]*کال|کال[ \t]*واکمن|واکمن[ \t]*و|واکمني|واکمنۍ|reign|how[ \t]+long|years?[ \t]+(?:did|was)/iu.test(text);
  if (!isAhmadShah || !asksReignLength) return '';

  return 'احمدشاه بابا له ۱۷۴۷م تر ۱۷۷۲م پورې نږدې ۲۵ کاله واکمني وکړه.\n\nسرچینه: دائرةالمعارف ایرانیکا، «د افغانستان سیاسي تاریخ».';
}
function buildWuduFaraidFallback(question, sources) {
  if (!isWuduFaraidQuestion(question)) return '';
  const source = (Array.isArray(sources) ? sources : []).find(isWuduFaraidEvidenceSource);
  if (!source) return '';

  const sourceTitle = String(source.title || 'د حنفي فقهې د اوداسه د فرضونو ځواب').trim().slice(0, 140);
  return [
    'د حنفي فقهې له مخې د اوداسه څلور فرضونه دي:',
    '۱. د ټول مخ مینځل.',
    '۲. د دواړو لاسونو او مټو مینځل، تر څنګلو پورې.',
    '۳. د سر د لږ تر لږه څلورمې برخې مسح کول.',
    '۴. د دواړو پښو مینځل، تر بجلکو پورې.',
    '',
    'سرچینه: SeekersGuidance، «' + sourceTitle + '»؛ د حنفي فقهې ځواب.',
  ].join('\n');
}

function buildMixedEvidenceFallback(results) {
  const supplied = Array.isArray(results) ? results : [];
  const religious = supplied.filter(item => item?.evidenceType === 'دیني او تفسیري سرچینه');
  const scientific = supplied.filter(item => item?.evidenceType === 'علمي او تجربوي سرچینه');
  if (!religious.length || !scientific.length) {
    return 'ℹ️ د دې ګډې پوښتنې لپاره د قرآن/تفسیر او علمي شواهدو دواړه اړخونه یوځای ونه موندل شول؛ یوازې د یوې خوا پر بنسټ قطعي نتیجه نه وړاندې کوم.';
  }
  const formatSources = items => items.slice(0, 2).map(item => {
    const title = String(item.title || 'سرچینه').trim().slice(0, 150);
    const excerpt = String(item.snippet || item.excerpt || item.description || '').trim().slice(0, 420);
    return '• *' + title + '*\\n' + excerpt;
  }).join('\\n\\n');
  return [
    'ℹ️ د دواړو ډولونو باوري سرچینې وموندل شوې، خو د AI بشپړ لنډیز دا ځل جوړ نه شو. لاندې د سرچینو لنډ اقتباسونه جلا دي:',
    '',
    '📖 *د قرآن/تفسیر سرچینې*',
    formatSources(religious),
    '',
    '🔬 *علمي او تجربوي سرچینې*',
    formatSources(scientific),
    '',
    'یادونه: دا د سرچینو لنډ اقتباسونه دي؛ د آیت ژباړه او علمي اندازه‌ګیري جلا شواهد دي، او اقتباس د بشپړ تفسیر یا بشپړ علمي راپور ځای نه نیسي.',
  ].join('\\n');
}

function createAnswerEngine(dependencies) {
  const {
    ENABLE_GROUP_QA,
    ENABLE_INTERNET_SEARCH,
    ENABLE_AI_SUMMARIZATION,
    looksLikeQuestion,
    isSensitiveSafetyRequest,
    safeSend,
    buildVerifiedQuranLongestWordAnswer,
    answerSimpleMathQuestion,
    answerCommonPashtoQuestion,
    answerIdentityQuestion,
    buildAnswerPlan,
    requiresFactualSourceEvidence,
    answerFromOfflineKnowledge,
    normalizePashto,
    hasTrustedReligiousReferenceText,
    requiresAuthoritativeReligiousSource,
    asksForReligiousReferences,
    requestsInternetSearch,
    isTimeSensitiveQuestion,
    searchInternet,
    isTafsirYaseerAuthorshipQuestion,
    filterTafsirYaseerAuthorSources,
    filterTrustedReligiousSources,
    summarizeSourcesInPashto,
    getLastOpenRouterFailure,
    formatVerifiedSourceLinks,
    formatInternetResults,
    readOpenRouterApiKey,
    isAIConfigured,
    getAfghanistanDateContext,
    generateCreativeText,
    generateImage,
    getWeatherAnswer,
  } = dependencies;

  const activeAIIsConfigured = typeof isAIConfigured === 'function'
    ? Boolean(isAIConfigured())
    : typeof readOpenRouterApiKey === 'function' && Boolean(readOpenRouterApiKey());

  if (!dependencies || typeof safeSend !== 'function' || typeof searchInternet !== 'function') {
    throw new TypeError('createAnswerEngine requires safeSend and searchInternet dependencies');
  }

  // د هر ګروپ/شخصي چټ او هر کارن د Reply جلا مخینه؛ تر پنځو تعقیبي پړاوونو پورې.
  const replyThreads = new Map();
  const MAX_REPLY_TURNS = 5;
  const REPLY_THREAD_TTL_MS = 30 * 60 * 1000;

  return async function answerWithKnowledge(socket, groupJid, participantJid, question, participantName, replyContext = null) {
  const originalQuestion = String(question || '').trim();
  const quotedText = String(replyContext?.quotedText || '').trim().slice(0, 1800);
  const hasReplyContext = Boolean(quotedText);
  const threadKey = String(groupJid || '') + '|' + String(participantJid || '');
  const now = Date.now();

  for (const [key, state] of replyThreads) {
    if (now - state.updatedAt > REPLY_THREAD_TTL_MS) replyThreads.delete(key);
  }

  let threadState = replyThreads.get(threadKey);
  if (!hasReplyContext) {
    threadState = {
      turns: [{ question: originalQuestion, quotedText: '', answerText: '' }],
      replyTurns: 0,
      lastBotAnswer: '',
      updatedAt: now,
    };
  } else {
    const quoteMatchesLatestBotAnswer = Boolean(
      threadState?.lastBotAnswer &&
      String(threadState.lastBotAnswer).replace(/\s+/gu, ' ').trim() ===
        quotedText.replace(/\s+/gu, ' ').trim()
    );

    if (quoteMatchesLatestBotAnswer) {
      threadState.turns.push({
        question: originalQuestion,
        quotedText,
        answerText: '',
      });
      threadState.replyTurns = Math.min(MAX_REPLY_TURNS, (threadState.replyTurns || 0) + 1);
      // لومړنۍ پوښتنه او تر پنځو وروستیو Reply پړاوونو ساتل کېږي.
      if (threadState.turns.length > MAX_REPLY_TURNS + 1) {
        threadState.turns.splice(1, threadState.turns.length - (MAX_REPLY_TURNS + 1));
      }
    } else {
      // که Reply د بل چا پیغام یا د زاړه بحث ځواب ته وي، نوی جلا تسلسل پیل کړه.
      threadState = {
        turns: [{ question: originalQuestion, quotedText, answerText: '' }],
        replyTurns: 1,
        lastBotAnswer: '',
        updatedAt: now,
      };
    }
  }

  threadState.updatedAt = now;
  replyThreads.set(threadKey, threadState);
  while (replyThreads.size > 500) {
    const oldestKey = replyThreads.keys().next().value;
    if (!oldestKey) break;
    replyThreads.delete(oldestKey);
  }

  const replyHistoryPrompt = hasReplyContext
    ? 'د همدې کارن د وروستي بحث مخینه (تر پنځو Reply پړاوونو):\n' +
      threadState.turns.map((turn, index) => {
        const parts = [];
        if (turn.question) parts.push('د کارن پوښتنه/تعقیب: ' + turn.question);
        if (turn.quotedText) parts.push('هغه پخوانی پیغام چې Reply پرې شوی: ' + turn.quotedText);
        if (turn.answerText) parts.push('د بوټ ځواب: ' + turn.answerText.slice(0, 900));
        return (index + 1) + '. ' + parts.join('\n');
      }).join('\n\n') +
      '\n\nد کارن وروستۍ پوښتنې ته د همدې مخینې په رڼا کې ځواب ورکړه.'
    : '';

  const searchQuestion = hasReplyContext
    ? buildReplySearchQuery(quotedText, originalQuestion)
    : originalQuestion;

  const sendAnswer = async (targetSocket, targetJid, payload) => {
    const formattedPayload = payload && typeof payload.text === 'string'
      ? { ...payload, text: formatWhatsAppText(sanitizeVisibleAnswerText(payload.text)) }
      : payload;

    let result;
    let sentText;
    if (replyContext?.message && targetJid === groupJid && formattedPayload && typeof formattedPayload.text === 'string') {
      const mentionJid = String(replyContext.mentionJid || '').trim();
      const isPhoneJid = /@(?:s\.whatsapp\.net|c\.us)$/iu.test(mentionJid);
      const mentionNumber = isPhoneJid
        ? mentionJid.split('@')[0].split(':')[0].replace(/\D/g, '')
        : '';
      let answerPayload = formattedPayload;
      if (mentionNumber.length >= 7 && mentionNumber.length <= 15) {
        const mentionToken = '@' + mentionNumber;
        answerPayload = {
          ...formattedPayload,
          text: formattedPayload.text.includes(mentionToken)
            ? formattedPayload.text
            : mentionToken + ' ' + formattedPayload.text,
          mentions: [mentionJid],
        };
      }
      sentText = answerPayload.text;
      result = await safeSend(targetSocket, targetJid, answerPayload, { quoted: replyContext.message });
    } else {
      sentText = formattedPayload?.text;
      result = await safeSend(targetSocket, targetJid, formattedPayload);
    }

    if (result && typeof sentText === 'string') {
      threadState.lastBotAnswer = sentText;
      const lastTurn = threadState.turns[threadState.turns.length - 1];
      if (lastTurn) lastTurn.answerText = sentText;
      threadState.updatedAt = Date.now();
      replyThreads.set(threadKey, threadState);
    }
    return result;
  };

  // پخوانۍ پوښتنې او ځوابونه د AI لپاره ساته؛ د ویب لټون query جلا او لنډ پاتې کېږي.
  if (hasReplyContext && originalQuestion) {
    question = replyHistoryPrompt;
  }

  if (!ENABLE_GROUP_QA) return false;

  // د هوا پوښتنې د ژوندۍ هوا API له لارې ځوابېږي؛ د ژبې ماډل د تودوخې او باران شمېرې نه اټکلوي.
  if (isWeatherQuestion(searchQuestion)) {
    try {
      const weatherAnswer = typeof getWeatherAnswer === 'function'
        ? await getWeatherAnswer(searchQuestion)
        : null;
      await sendAnswer(socket, groupJid, {
        text: weatherAnswer || '⚠️ د هوا د معلوماتو خدمت دا مهال چمتو نه دی؛ تازه شمېرې نه اټکلوم.',
      });
    } catch (error) {
      console.warn('⚠️ د ژوندۍ هوا معلومات ترلاسه نه شول:', error?.message || error);
      await sendAnswer(socket, groupJid, {
        text: '⚠️ د هوا د معلوماتو سرچینه دا مهال ځواب نه ورکوي. مهرباني وکړئ لږ وروسته بیا هڅه وکړئ؛ د تودوخې او ورښت اټکلي شمېرې نه جوړوم.',
      });
    }
    return true;
  }

  // د نوو تخلیقي خدمتونو لارښود او د لیکنې/مقالې/کتاب/عکس غوښتنې.
  const creativeRequest = detectCreativeRequest(originalQuestion, quotedText);
  const hasCreativePrefix = /^(?:لیکنه|مقاله|کتاب|عکس)\s*[:：]/iu.test(originalQuestion);
  if (!creativeRequest && (hasCreativePrefix || isUnprefixedCreativeRequest(originalQuestion))) return false;
  if (creativeRequest?.kind === 'help') {
    await sendAnswer(socket, groupJid, { text: getCreativeHelpReply() });
    return true;
  }

  if (creativeRequest?.kind === 'missing_topic') {
    const examples = {
      'لیکنه': 'لیکنه: د چاپېریال په اړه یوه ساده لیکنه ولیکه',
      'مقاله': 'مقاله: د تعلیم پر اهمیت علمي مقاله ولیکه',
      'کتاب': 'کتاب: د پښتو ژبې په اړه کتاب پیل کړه',
      'عکس': 'عکس: د افغانستان د غرونو یو ښکلی انځور جوړ کړه',
    };
    await sendAnswer(socket, groupJid, {
      text: 'مهرباني وکړه د موضوع نوم هم ورزیات کړه. بېلګه: «' + (examples[creativeRequest.command] || 'لیکنه: یوه لیکنه ولیکه') + '».',
    });
    return true;
  }

  if (creativeRequest?.kind === 'image') {
    await sendAnswer(socket, groupJid, {
      text: '🖼️ د عکس جوړولو ځانګړنه اوس نه کارول کېږي؛ د بوټ متني AI یوازې د OpenRouter له لارې فعال دی.',
    });
    return true;
  }

  if (['writing', 'article', 'book'].includes(creativeRequest?.kind)) {
    if (typeof generateCreativeText !== 'function') {
      await sendAnswer(socket, groupJid, {
        text: '✍️ د لیکنې خدمت لپاره OPENROUTER_API_KEY تنظیم کړئ؛ وړیا ماډل به د OPENROUTER_CREATIVE_MODEL له لارې وکارول شي.',
      });
      return true;
    }

    const contextForCreative = hasReplyContext
      ? (replyHistoryPrompt || quotedText)
      : quotedText;
    const prompt = buildCreativePrompt(creativeRequest, contextForCreative);
    try {
      const generatedText = await generateCreativeText(prompt);
      await sendAnswer(socket, groupJid, { text: generatedText });
    } catch (error) {
      const message = error?.code === 'CREATIVE_DAILY_LIMIT'
        ? '⏳ د وړیا لیکنې ورځنی حد پوره شوی؛ سبا بیا هڅه وکړئ.'
        : error?.code === 'CREATIVE_PROVIDER_RATE_LIMIT'
          ? '⏳ وړیا AI ماډل دا مهال ډېر بوخت دی؛ لږ وروسته بیا هڅه وکړئ.'
          : error?.code === 'CREATIVE_AI_NOT_CONFIGURED'
            ? '🔑 د لیکنې خدمت لپاره OPENROUTER_API_KEY نه دی تنظیم شوی. د SillyDev محرم تنظیمات وګورئ.'
            : error?.code === 'CREATIVE_PROVIDER_AUTH_ERROR'
              ? '🔐 OpenRouter د API کیلي رد کړې یا ورته اجازه نه لري؛ کیلي او د هغې حالت وګورئ.'
              : error?.code === 'CREATIVE_PROVIDER_ACCOUNT_ERROR'
                ? '💳 د OpenRouter حساب د API غوښتنه نه شي ترسره کولای؛ د حساب توازن او محدودیتونه وګورئ.'
                : error?.code === 'CREATIVE_PROVIDER_REFUSAL'
                  ? '⚠️ وړیا AI ماډل دا غوښتنه ونه منله؛ موضوع په ساده او روښانه ډول ولیکئ او بیا هڅه وکړئ.'
                  : error?.code === 'CREATIVE_EMPTY_RESPONSE'
                    ? '⚠️ OpenRouter ته غوښتنه ورسېده، خو وړیا ماډل تش ځواب ورکړ. لږ وروسته بیا هڅه وکړئ یا OPENROUTER_CREATIVE_MODEL بدل کړئ.'
                    : '⚠️ OpenRouter دا ځل ځواب ورنه کړ. د SillyDev لاګ کې د خطا تفصیل وګورئ.';

      console.warn('⚠️ د لیکنې/کتاب خدمت ناکام شو:', error?.message || error);
      await sendAnswer(socket, groupJid, { text: message });
    }
    return true;
  }

  // د پوښتنو ځوابونه فعال دي؛ د ګروپ نظم/منځپانګې کنټرولونه جلا ساتل شوي دي.

  // لیکنه یوازې هغه وخت جوړېږي چې کاروونکی یې په څرګند ډول وغواړي؛
  // عادي خبرې او عادي پوښتنې په اتومات ډول په مقاله نه بدلېږي.
  // د نن ورځې د نېټې پوښتنې د AI پر حافظه نه پرېږدو؛ نېټه د سرور له ساعت څخه مستقیمه اخلو.
  const asksForCurrentDate = /(?:نن.{0,30}(?:نېټه|تاریخ)|(?:نېټه|تاریخ).{0,30}نن|اوسن(?:ی|ۍ).{0,20}(?:نېټه|تاریخ)|today'?s?\s+date|what(?:'s| is)\s+(?:the\s+)?date|current\s+date)/iu.test(String(question || ''));
  if (asksForCurrentDate && typeof getAfghanistanDateContext === 'function') {
    const dateContext = getAfghanistanDateContext();
    await sendAnswer(socket, groupJid, {
      text: '📅 د افغانستان د نن ورځې نېټه:\n' +
        '• میلادي: ' + dateContext.gregorianLongDate + ' (' + dateContext.gregorianDate + ')\n' +
        '• هجري شمسي: ' + dateContext.solarHijriDate + '\n' +
        '• د افغانستان وخت: ' + dateContext.localTime + ' (Asia/Kabul)',
    });
    return true;
  }

  // بوټ یوازې واضح پوښتنو یا ښکاره انټرنېټي لټون غوښتنو ته ځواب ورکوي.
  // عادي معلوماتي پوسټونه او هغه متنونه چې یوازې یوه کلیدي کلمه لري، بې‌ځوابه پرېږدي.
  if (!looksLikeQuestion(originalQuestion)) {
    return false;
  }


  // د ګروپ د اصولو له مخې هر ډول سیاسي پوښتنه، د سیاسي خبرونو په ګډون،
  // له ویب لټون، محلي ځوابونو او AI څخه مخکې بندوو؛ شخصي چټ ته دا قاعده نه غځېږي.
  if (String(groupJid || '').endsWith('@g.us') && isRestrictedPoliticalTopic(question)) {
    await sendAnswer(socket, groupJid, { text: RESTRICTED_POLITICAL_REPLY });
    return true;
  }

  // د هر ډول انټرنېټي لټون یا AI لنډیز تر مخه د محرمیت او زیان اړوند غوښتنې ودرول شي.
  if (isSensitiveSafetyRequest(question)) {
    await sendAnswer(socket, groupJid, {
      text: '🛡️ د خلکو د شخصي پتې، شخصي شمېرې، دقیق ځای، تعقیب یا زیان رسولو لپاره معلومات نه شم برابرولای.\n\n' +
        '🌐 مهرباني وکړئ د یوې غیرسیاسي او خوندي عمومي موضوع په اړه پوښتنه وکړئ.'
    });
    return true;
  }

  // د قرآن د اوږدې کلمې عربي بڼه له مستند مصحفي متن څخه مستقیمه ورکوو؛ AI ته یې له حافظې د بیا لیکلو اړتیا نه پرېږدو.
  const verifiedQuranTextAnswer = buildVerifiedQuranLongestWordAnswer(question);
  if (verifiedQuranTextAnswer) {
    await sendAnswer(socket, groupJid, { text: verifiedQuranTextAnswer });
    return true;
  }

  const mathAnswer = answerSimpleMathQuestion(question);
  if (mathAnswer) {
    await sendAnswer(socket, groupJid, { text: mathAnswer });
    return true;
  }

  const commonAnswer = answerCommonPashtoQuestion(question);
  if (commonAnswer) {
    await sendAnswer(socket, groupJid, { text: commonAnswer });
    return true;
  }

  const identityAnswer = answerIdentityQuestion(
    groupJid, participantJid, participantName, question
  );
  if (identityAnswer) {
    await sendAnswer(socket, groupJid, { text: identityAnswer });
    return true;
  }

  const answerPlan = buildAnswerPlan(question);
  const requiresFactualEvidence = requiresFactualSourceEvidence(question, answerPlan.category);
  const localAnswer = answerFromOfflineKnowledge(question);
  // د الهدایة د لیکوال/عمومي موضوعاتو کره، ثبت شوی ځواب د کمزورو سرچینو د لنډیز پر ځای مستقیم ورکړه.
  if (isAlHidayahOverviewQuestion(originalQuestion) && localAnswer) {
    await sendAnswer(socket, groupJid, { text: localAnswer });
    return true;
  }
  const asksAfghanistanContext = /افغانستان|افغاني|afghanistan|کابل|kabul/iu.test(question);
  const localAnswerCoversContext = Boolean(
    localAnswer && /افغانستان|افغاني|afghanistan|کابل|kabul/iu.test(normalizePashto(localAnswer))
  );
  // د افغانستان د ځانګړي حالت پوښتنه باید له عمومي ځواب سره په غلطۍ بدله نه شي.
  const localContextMismatch = Boolean(
    localAnswer && asksAfghanistanContext && !localAnswerCoversContext
  );
  let usableLocalAnswer = localContextMismatch ? '' : localAnswer;
  const hasVerifiedLocalReligiousSource = Boolean(
    usableLocalAnswer && hasTrustedReligiousReferenceText(usableLocalAnswer, question)
  );
  const requiresLocalReligiousEvidence = answerPlan.category === 'religion' &&
    (requiresAuthoritativeReligiousSource(question) || asksForReligiousReferences(question));
  if (answerPlan.category === 'religion' && usableLocalAnswer &&
      !hasVerifiedLocalReligiousSource && requiresLocalReligiousEvidence) {
    console.warn('ℹ️ د دیني پوښتنې لپاره محلي ځواب معتبر ماخذ نه لري؛ د دقیقې حوالې غوښتنه بې‌سرچینې نه ځوابېږي.');
    usableLocalAnswer = '';
  }

  // د کره او نسبتاً ثابتې محلي موضوع لپاره مستقیم ځواب ورکړه؛ بې‌اړخه ویب پایلې مه ورسره ګډوه.
  if (
    usableLocalAnswer &&
    !requiresFactualEvidence &&
    !answerPlan.detailed &&
    !requestsInternetSearch(question) &&
    !isTimeSensitiveQuestion(question)
  ) {
    const localMessage = answerPlan.category === 'religion' && !hasVerifiedLocalReligiousSource
      ? usableLocalAnswer + '\n\nℹ️ دا عمومي ځواب د آنلاین سرچینې له لارې په دې ځل نه دی تایید شوی؛ دقیقې دیني حوالې پکې نه دي اټکل شوې.'
      : usableLocalAnswer;
    await sendAnswer(socket, groupJid, { text: localMessage });
    return true;
  }

  const shouldSearchInternet =
    hasReplyContext ||
    requestsInternetSearch(question) ||
    isTimeSensitiveQuestion(question) ||
    requiresFactualEvidence ||
    requiresAuthoritativeReligiousSource(question) ||
    asksForReligiousReferences(question) ||
    localContextMismatch ||
    answerPlan.detailed;

  if (!looksLikeQuestion(question) && !usableLocalAnswer && !requestsInternetSearch(question) && !hasReplyContext) return false;

  if (shouldSearchInternet && ENABLE_INTERNET_SEARCH) {
    const webResults = await searchInternet(searchQuestion);
    const topicScopedResults = isTafsirYaseerAuthorshipQuestion(question)
      ? filterTafsirYaseerAuthorSources(webResults)
      : webResults;
    let answerableResults;
    if (answerPlan.mixedReligionScience) {
      const religiousEvidence = filterTrustedReligiousSources(topicScopedResults, question)
        .map(item => ({ ...item, evidenceType: 'دیني او تفسیري سرچینه' }));
      const scientificEvidence = filterAuthoritativeFactualSources(topicScopedResults, question, 'science')
        .map(item => ({ ...item, evidenceType: 'علمي او تجربوي سرچینه' }));
      const seenEvidence = new Set();
      answerableResults = [...religiousEvidence, ...scientificEvidence].filter(item => {
        const key = String(item.url || item.title || '').trim().toLowerCase();
        if (!key || seenEvidence.has(key)) return false;
        seenEvidence.add(key);
        return true;
      });
    } else {
      answerableResults = answerPlan.category === 'religion'
        ? filterTrustedReligiousSources(topicScopedResults, question)
        : topicScopedResults;
    }
    if (answerableResults.length) {
      const aiSummary = await summarizeSourcesInPashto(
        question, answerableResults, requiresFactualEvidence ? '' : usableLocalAnswer
      );
      if (aiSummary) {
        const answerHeading = answerableResults.length >= 2
          ? '🗺️ *د سرچینو په مرسته د افغان AI ځواب*'
          : '🗺️ *د افغان AI ځواب*';
        await sendAnswer(socket, groupJid, {
          text: answerHeading + '\n\n' + aiSummary +
            (usableLocalAnswer && !requiresFactualEvidence
              ? '\n\n📚 *د بوټ له ثبت شوو معلوماتو څخه:* \n' + usableLocalAnswer.slice(0, 1200)
              : ''),
        });
      } else if (answerPlan.mixedReligionScience) {
        const mixedFallback = buildMixedEvidenceFallback(answerableResults);
        await sendAnswer(socket, groupJid, { text: mixedFallback });
      } else {
        const wuduFaraidAnswer = buildWuduFaraidFallback(question, answerableResults);
        if (wuduFaraidAnswer) {
          await sendAnswer(socket, groupJid, { text: wuduFaraidAnswer });
          return true;
        }
        const conciseHistoricalAnswer = buildConciseHistoricalFallback(question, answerableResults);
        if (conciseHistoricalAnswer) {
          await sendAnswer(socket, groupJid, { text: conciseHistoricalAnswer });
          return true;
        }
        await sendAnswer(socket, groupJid, {
          text: formatInternetResults(question, answerableResults) +
            (activeAIIsConfigured
              ? '\n\nℹ️ ټاکل شوي AI خدمت دا ځل مفصل پښتو لنډیز ورنه کړ؛ اصلي حوالې او لنډ اقتباسونه پورته دي. لږ وروسته بیا هڅه وکړئ.'
              : '\n\nℹ️ د ټاکل شوي AI خدمت د حساب او API تنظیمات بشپړ کړئ؛ تر هغې پورې بوټ یوازې د موندل شوو سرچینو سرلیکونه او لنډ اقتباسونه ښيي.') +
            (usableLocalAnswer && !requiresFactualEvidence
              ? '\n\n📚 *د بوټ له ثبت شوو معلوماتو څخه:* \n' + usableLocalAnswer.slice(0, 900)
              : ''),
        });
      }
      return true;
    }
  }

  // که لټون پایله ورنه کړي، د عادي پوښتنې لپاره بیا هم AI ته د ځواب جوړولو اجازه ورکړه.
  // د تازه معلوماتو په موضوع کې باید د سرچینې نشتوالی په ځواب کې روښانه شي.
  if (ENABLE_AI_SUMMARIZATION && activeAIIsConfigured) {
    const aiAnswer = await summarizeSourcesInPashto(
      question, [], requiresFactualEvidence ? '' : usableLocalAnswer
    );
    if (aiAnswer) {
      const sourceStatusNote = requiresFactualEvidence
        ? '\n\n⚠️ *د سرچینې یادونه:* د دې ځواب لپاره معتبره آنلاین سرچینه په دې ځل ونه موندل شوه؛ پورته تشریح د عمومي پوهې پر بنسټ ده او د آنلاین تایید شوې حوالې بدیل نه ده.'
        : '';
      await sendAnswer(socket, groupJid, {
        text: '🗺️ *د افغان AI ځواب*\n\n' + aiAnswer + sourceStatusNote,
      });
      return true;
    }
  }

  if (usableLocalAnswer && !requiresFactualEvidence) {
    const message = isTimeSensitiveQuestion(question)
      ? usableLocalAnswer + '\n\n⚠️ دا ځل انټرنېټي سرچینو نتیجه ورنه کړه؛ د تازه معلوماتو لپاره د سرچینې نېټه جلا وګورئ.'
      : usableLocalAnswer;
    await sendAnswer(socket, groupJid, { text: message });
    return true;
  }

  if (!looksLikeQuestion(question) && !requestsInternetSearch(question) && !hasReplyContext) return false;

  const aiKeyConfigured = activeAIIsConfigured;
  const isReligiousQuestion = answerPlan.category === 'religion';
  const aiProviderFailure = typeof getLastOpenRouterFailure === 'function'
    ? getLastOpenRouterFailure()
    : null;
  const creditLimitFallback = Number(aiProviderFailure?.status) === 402
    ? (isReligiousQuestion || answerPlan.mixedReligionScience
      ? '⚠️ د OpenRouter د ۴۰۲ لګښت/کریډیټ محدودیت له امله د AI ځواب بشپړ نه شو؛ لنډ وړیا بدیل هم دا ځل ځواب ورنه کړ. دا د شرعي حکم د نشتوالي معنا نه لري، خو د ناسم فقهي یا دیني/علمي حکم د اټکل پر ځای یې نه جوړوم. د بوټ مدیر دې د OpenRouter توازن، د max_tokens حد او د غوښتنې اوږدوالی وګوري.'
      : '💳 د OpenRouter د دې غوښتنې اټکلی اعظمي لګښت د موجود کریډیټ له حد لوړ و (HTTP 402). بوټ د لنډ prompt او وړیا ماډل بدیل هم وازمایه، خو هغه هم دا ځل ځواب ورنه کړ. د مدیر له خوا دې د حساب کریډیټ او د AI د token/prompt حدود وکتل شي؛ دا د پوښتنې د ناسم‌والي معنا نه لري.')
    : '';
  const fallbackText = creditLimitFallback || (answerPlan.mixedReligionScience
    ? '📚 د دې ګډې دیني او علمي پوښتنې د قرآن/تفسیر او علمي شواهدو د جلا ارزونې بشپړ ځواب په دې ځل نه شو برابرولای. د ناسم آیت، د مفسرانو د نظر یا علمي حقیقت د جوړولو پر ځای نیمګړی ځواب نه اټکلم. وروسته بیا هڅه وکړئ.'
    : requiresFactualEvidence
      ? '📚 دا ځل د دې تاریخي، سیاسي یا علمي پوښتنې لپاره کافي معتبرې سرچینې ونه موندل شوې؛ نو بې‌سنده ادعا د تایید شوي حقیقت په توګه نه وړاندې کوم. یوه رسمي، پوهنتوني، علمي یا باوري خبري سرچینه شریکه کړئ، یا وروسته بیا هڅه وکړئ.'
    : isTafsirYaseerAuthorshipQuestion(question)
    ? '📚 د «تفسیر یسیر» د لیکوال نوم مې دا ځل په داسې باوري سرچینه کې ونه شو تاییدولای چې همدا کتاب او لیکوال په څرګنده یاد کړي؛ نو د ناسم نوم له اټکل کولو ډډه کوم.'
    : isReligiousQuestion
    ? '📚 د دې دیني پوښتنې لپاره له باوري، اړوندې دیني یا علمي سرچینې څخه کافي شواهد ترلاسه نه شول. د ناسم آیت، حدیث، روایت، فتوا یا شرعي حکم د جوړولو پر ځای ځواب نه اټکلم. که د قرآن، حدیث، معتبر کتاب یا پېژندل شوې مرجع لینک راولېږئ، د هماغې سرچینې له مخې یې تشریح کوم.'
    : aiKeyConfigured
    ? '📚 دا ځل د پوښتنې لپاره د تایید وړ معلومات نه شول ترلاسه کېدای؛ د انټرنېټ لټون یا د AI ځواب جوړول ناکام شول. لږ وروسته یې بیا وپوښتئ، یا د موضوع رسمي/معتبر لینک راولېږئ. د تخنیکي تشخیص لپاره د SillyDev لاګونه وګورئ.'
    : '📚 د پوښتنې لپاره باوري سرچینه پیدا نه شوه او د AI خدمت حسابي تنظیمات هم بشپړ نه دي. د پروژې مدیر دې په SillyDev کې د ټاکل شوي AI خدمت حسابي تنظیمات او د /health په راپور کې aiSummarization وګوري.');
  await sendAnswer(socket, groupJid, {
    text: (isReligiousQuestion || answerPlan.mixedReligionScience || Number(aiProviderFailure?.status) === 402) ? fallbackText : fallbackText + '\n\n⚠️ تر تایید شوې سرچینې پرته د ناسم ځواب له جوړولو ډډه کوم. پوښتنه بیا هڅه کړئ یا یوه باوري سرچینه ورسره شریک کړئ.'
  });
  return true;
}

}

module.exports = { createAnswerEngine };
