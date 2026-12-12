'use strict';

const fs = require('fs');
const path = require('path');

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  WAMessageStubType,
} = require('@whiskeysockets/baileys');

const P = require('pino');
const { installSensitiveLogRedaction } = require('./lib/safe-console');
installSensitiveLogRedaction();
const express = require('express');
const { classifyRemoteJid, shouldHandleNotifyEvent } = require('./lib/message-router');
const { runtimeConfig, readOpenRouterApiKey, readCloudflareApiToken } = require('./lib/runtime-config');
const { buildHealthPayload } = require('./lib/health');
const { createAnswerEngine } = require('./lib/answer-engine');
const { createOpenRouterCreativeGenerator } = require('./lib/creative-services');
const { createCloudflareCreativeGenerator } = require('./lib/cloudflare-chat');
const { createCloudflareImageGenerator } = require('./lib/cloudflare-image-generator');
const { createMessageHandler } = require('./lib/message-handler');
const { createImageQuestionExtractor } = require('./lib/image-question');
const { createWeatherService } = require('./lib/weather-service');
const { normalizePashto } = require('./lib/moderation');
const {
  OFFLINE_KNOWLEDGE,
  rememberGroupMember,
  answerIdentityQuestion,
  answerFromOfflineKnowledge,
  answerSimpleMathQuestion,
  answerCommonPashtoQuestion,
  isSensitiveSafetyRequest,
} = require('./lib/local-knowledge');
const {
  searchInternet,
  requestsInternetSearch,
  isTimeSensitiveQuestion,
  getAfghanistanDateContext,
  summarizeSourcesInPashto,
  formatVerifiedSourceLinks,
  formatInternetResults,
} = require('./lib/research-engine');
const { buildAnswerPlan } = require('./lib/answer-plan');
const { requiresFactualSourceEvidence, filterAuthoritativeFactualSources } = require('./lib/factual-source-policy');
const { isTafsirYaseerAuthorshipQuestion, filterTafsirYaseerAuthorSources } = require('./lib/book-source-policy');
const { splitWhatsAppText } = require('./lib/answer-delivery');
const {
  filterTrustedReligiousSources,
  hasTrustedReligiousReferenceText,
  requiresAuthoritativeReligiousSource,
  asksForReligiousReferences,
} = require('./lib/religious-source-policy');
const { buildVerifiedQuranLongestWordAnswer } = require('./lib/quran-text-policy');
const { startAutoPublisher, getAutoPublisherStatus } = require('./lib/auto-publisher');
const { createEnglishCourseService } = require('./lib/english-course');
const { createGroupRejoinControl } = require('./lib/group-rejoin-control');

// د نظم ساتنې خالصې کړنې او حالت له جلا ماډول اخیستل کیږي
// (lib/moderation.js) څو په ازموینو کې و ازمویل شي.
const {
  isGroupAllowed,
  allowedGroupsCount,
  isHistoryCleanupEnabled,
  hasMatchingPhoneNumber,
  isGroupRulesCommand,
  containsBadWord,
  LINK_PATTERN,
  isForwardedChannelMessage,
  isWhatsAppStatusShare,
  isReactionMessage,
  isStickerMessage,
  extractText,
  rememberMessage,
  recordGroupMessage,
  recordRepeatedMessage,
  BURST_LIMIT,
  recordViolationWarning,
  shouldSendWarningNow,
  looksLikeQuestion,
  setTemporaryMute,
  getTemporaryMuteStatus,
  isLinkPermitted,
  findGroupParticipant,
  isGroupAdminParticipant,
  getCanonicalParticipantIdentifier,
  isGroupAdminSender,
} = require('./lib/moderation');

// د WhatsApp د اتصال ریښتیایي حالت؛ د /health په ځواب کې ښودل کیږي.
let whatsappConnectionState = 'unknown';
let whatsappLastDisconnectCode = null;
let whatsappLastDisconnectAt = null;

// ======================================================
// 1. د بوټ HTTP روغتیا او حالت
// ======================================================

// د ټولو Runtime تنظیماتو سرچینه: lib/runtime-config.js.
const ENABLE_GROUP_QA = runtimeConfig.features.groupQA;
const ENABLE_PRIVATE_QA = runtimeConfig.features.privateQA;
const ENABLE_INTERNET_SEARCH = runtimeConfig.features.internetSearch;
const ENABLE_AI_SUMMARIZATION = runtimeConfig.features.aiSummarization;
const ENABLE_LINK_MODERATION = runtimeConfig.features.linkModeration;
const PRIVATE_QA_ALLOWED_NUMBERS = runtimeConfig.security.privateQaAllowedNumbers;
const PRIVATE_QA_ALLOWED_LIDS = runtimeConfig.security.privateQaAllowedLids;
const PRIVATE_QA_OWNER_CLAIM_CODE = runtimeConfig.security.privateQaOwnerClaimCode;
const PRIVATE_QA_OWNER_CLAIMED = runtimeConfig.security.privateQaOwnerClaimed;
const FULL_MODERATION_EXEMPT_PHONE_NUMBER = runtimeConfig.security.fullModerationExemptPhoneNumber;
const FULL_MODERATION_EXEMPT_PHONE_NUMBERS = runtimeConfig.security.fullModerationExemptPhoneNumbers;
const GROUP_REJOIN_APPROVER_PHONE = runtimeConfig.security.groupRejoinApproverPhone;
const PRIVATE_QA_OWNER_NUMBER = String(FULL_MODERATION_EXEMPT_PHONE_NUMBER || '').replace(/\D/g, '');
const PRIVATE_QA_OWNER_ONLY = Boolean(
  PRIVATE_QA_OWNER_NUMBER.length >= 7 &&
  PRIVATE_QA_ALLOWED_NUMBERS.size === 1 &&
  PRIVATE_QA_ALLOWED_NUMBERS.has(PRIVATE_QA_OWNER_NUMBER)
);

// د انځور دننه پوښتنه د OpenRouter د وړیا vision ماډل په مرسته لوستل کېږي.
const extractQuestionFromImage = createImageQuestionExtractor({
  downloadMediaMessage,
  readOpenRouterApiKey,
  visionModel: runtimeConfig.ai.visionModel,
  logger: P({ level: 'silent' }),
});

function isFullModerationExemptSender(senderIdentifiers) {
  const exemptNumbers = FULL_MODERATION_EXEMPT_PHONE_NUMBERS instanceof Set
    ? [...FULL_MODERATION_EXEMPT_PHONE_NUMBERS]
    : [FULL_MODERATION_EXEMPT_PHONE_NUMBER].filter(Boolean);
  return exemptNumbers.length > 0 && hasMatchingPhoneNumber(senderIdentifiers, exemptNumbers);
}

const WARNING_MUTE_ENABLED = runtimeConfig.warningMute.enabled;
const WARNING_MUTE_DURATION_MINUTES = runtimeConfig.warningMute.durationMinutes;
const WARNING_MUTE_DURATION_MS = runtimeConfig.warningMute.durationMs;

// د AI خدمت د AI_PROVIDER له مخې ټاکل کېږي. د ازموینې لپاره OpenRouter لا هم موجود ساتل شوی.
const cloudflareAIConfigured = Boolean(runtimeConfig.image.cloudflareAccountId && readCloudflareApiToken());
const activeAIConfigured = runtimeConfig.ai.provider === 'cloudflare'
  ? cloudflareAIConfigured
  : Boolean(readOpenRouterApiKey());
const generateCreativeText = runtimeConfig.ai.provider === 'cloudflare'
  ? createCloudflareCreativeGenerator({
      accountId: runtimeConfig.image.cloudflareAccountId,
      apiToken: readCloudflareApiToken(),
      model: runtimeConfig.ai.cloudflareTextModel,
      maxTokens: runtimeConfig.ai.maxOutputTokens,
      dailyLimit: 30,
    })
  : createOpenRouterCreativeGenerator({
      apiKey: readOpenRouterApiKey(),
      model: runtimeConfig.ai.creativeModel,
      maxTokens: runtimeConfig.ai.maxOutputTokens,
      dailyLimit: 30,
    });

// د عکس تولید اختیاري دی؛ تر Cloudflare حساب او API Token مخکې نه چلېږي.
const generateImage = createCloudflareImageGenerator({
  accountId: runtimeConfig.image.cloudflareAccountId,
  apiToken: readCloudflareApiToken(),
  model: runtimeConfig.image.cloudflareModel,
  dailyLimit: 50,
});

// د افغانستان لپاره د هوا ژوندی خدمت؛ د OpenRouter کیلي ته اړتیا نه لري.
const getWeatherAnswer = createWeatherService();

// د ځواب منطق د محلي معلوماتو، سرچینو او AI خدماتو ترمنځ همغږي کوي.
const answerWithKnowledge = createAnswerEngine({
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
  formatVerifiedSourceLinks,
  formatInternetResults,
  readOpenRouterApiKey,
  isAIConfigured: () => activeAIConfigured,
  getAfghanistanDateContext,
  generateCreativeText,
  generateImage,
  getWeatherAnswer,
});


const app = express();

app.get('/', (_req, res) => {
  res.status(200).send(
    '🌐 Maloomat AI | معلومات AI — WhatsApp Group Moderation Bot'
  );
});

app.get('/health', (_req, res) => {
  res.status(200).json(buildHealthPayload({
    runtimeConfig,
    whatsappConnectionState,
    whatsappLastDisconnectCode,
    whatsappLastDisconnectAt,
    reconnectScheduled: Boolean(reconnectTimer),
    authSessionSaved: fs.existsSync(path.join(AUTH_DIR, 'creds.json')),
    sessionResetRequested: runtimeConfig.whatsapp.resetSessionRequested,
    sessionResetMarkerPresent: fs.existsSync(RESET_MARKER),
    allowedGroups: allowedGroupsCount(),
    historyCleanup: isHistoryCleanupEnabled(),
    autoPublishing: getAutoPublisherStatus(),
    englishCourse: englishCourse.getStatus(),
    aiKeyConfigured: activeAIConfigured,
    creativeTextConfigured: activeAIConfigured,
    imageGenerationConfigured: Boolean(
      runtimeConfig.image.cloudflareAccountId && readCloudflareApiToken()
    ),
    knowledgeEntries: OFFLINE_KNOWLEDGE.length,
  }));
});

app.get('/keepalive', (_req, res) => {
  res.status(200).json({ ok: true, service: 'maloomat-bot' });
});

app.listen(
  runtimeConfig.serverPort,
  '0.0.0.0',
  () => {
    console.log('✅ د بوټ د روغتیا HTTP خدمت فعال شو.');
  }
);

// د WhatsApp ناسته یوازې په محلي فایلونو کې ساتل کېږي.
async function getWhatsAppAuthState() {
  prepareAuthSessionForOneTimeReset();
  return useMultiFileAuthState(AUTH_DIR);
}

// 2. د WhatsApp تنظیمات
// ======================================================

// د pairing شمېره د lib/runtime-config.js له محرم Environment یا محلي ignored فایل څخه لوستل کېږي.
const PHONE = runtimeConfig.whatsapp.phone;

// د پخوانۍ ناستې فولډر.
const AUTH_DIR = path.resolve(
  process.cwd(),
  'session_auth_1'
);

// د یو ځل لپاره د ناستې د پاکولو نښه.
// دا د دې لپاره ده چې د RESET متغیر په فعال پاتې کېدو
// سره په هر عادي Restart کې ناسته بیا بیا پاکه نه شي.
const RESET_MARKER = path.resolve(
  process.cwd(),
  '.whatsapp-session-reset-done'
);

// ======================================================
// 3. د نوي اتصال لپاره د پخوانۍ ناستې پاکول
// ======================================================

// که د WhatsApp ناسته بیا نښلول غواړې، د چاپېریال متغیر تنظیم کړه:
//
// RESET_WHATSAPP_SESSION=true
//
// بیا Deploy کړه.
//
// کوډ به پخوانۍ ناسته یوازې یو ځل پاکه کړي.
// د نښې فایل تر موجودیت پورې به دا کار تکرار نه شي.
//
// وروسته له دې چې نوی اتصال بشپړ شو،
// RESET_WHATSAPP_SESSION متغیر له Environment څخه لرې کړه
// یا یې false کړه.

function prepareAuthSessionForOneTimeReset() {
  const resetRequested = runtimeConfig.whatsapp.resetSessionRequested;

  if (!resetRequested) {
    return;
  }

  // که د پاکولو نښه موجوده وي، بیا ناسته مه پاکوه.
  if (fs.existsSync(RESET_MARKER)) {
    console.log(
      'ℹ️ د ناستې د پاکولو یو ځلنی کار مخکې ترسره شوی.'
    );

    return;
  }

  try {
    // د زړې WhatsApp ناستې پاکول.
    fs.rmSync(AUTH_DIR, {
      recursive: true,
      force: true,
    });

    // ثبتول چې د پاکولو کار ترسره شو.
    fs.writeFileSync(
      RESET_MARKER,
      new Date().toISOString(),
      'utf8'
    );

    console.log(
      '🔄 پخوانۍ WhatsApp ناسته پاکه شوه.'
    );

    console.log(
      '🔐 بوټ به د نوي اتصال کوډ جوړولو هڅه وکړي.'
    );

  } catch (err) {
    console.error(
      '❌ د پخوانۍ ناستې پاکول ناکام شول:',
      err?.message || err
    );

    throw err;
  }
}

// ======================================================
// 5. د ګروپ رسمي قوانین
// ======================================================

const GROUP_RULES = `📜 *Maloomat AI | معلومات AI — د ګروپ رسمي او مهم قوانین* 📜

🎯 *۱ ـ د ګروپ موخه:* دا ډله د علم، زده‌کړې، ټکنالوژۍ او ګټورو معلوماتو د شریکولو لپاره ده؛ خبرې مو له همدې موخې سره برابرې وساتئ.

🤝 *۲ ـ متقابل درناوی:* له ټولو غړو سره په ادب چلند وکړئ. کنځل، سپکاوی، ګواښ، ځورول، ملنډې او شخصي شخړې منع دي.

🔗 *۳ ـ لینکونه او اعلانونه:* نامجاز لینکونه او تکراري تبلیغاتي پیغامونه مه خپروئ؛ بوټ به یې حذف کړي او اخطار به ورکړي. یوازې د بوټ د اجازې لېست لینکونه او د ګروپ د تایید شوو مدیرانو لینکونه مستثنا دي.

🚫 *۴ ـ سپم او تکراري پیغامونه:* یو پیغام بیا بیا مه استوئ؛ ډېر پرله‌پسې پیغامونه، بې‌ځایه ټګونه او د ګروپ ګډوډول منع دي.

🛡️ *۵ ـ خوندي محتوا:* فریب، درغلۍ، جعلي جایزې، د پیسو غوښتلو مشکوک پیغامونه، ناوړه فایلونه او د حسابونو د غلا هڅې مه شریکوئ.

✅ *۶ ـ د معلوماتو کره‌والی:* خبرونه او ادعاوې تر شریکولو مخکې له باوري سرچینې وڅېړئ. اوازې او ناتایید شوي خبرونه د حقیقت په توګه مه خپروئ؛ سرچینه ورسره ولیکئ.

🔐 *۷ ـ محرمیت:* د چا شخصي شمېره، عکسونه، غږیز پیغامونه، شخصي خبرې یا نور معلومات د هغه له اجازې پرته مه خپروئ. د بل چا هویت مه جعلوئ.

🌿 *۸ ـ مناسبه محتوا:* فحش، جنسي، تاوتریخوالي ته هڅوونکې، کرکجنه، توهینوونکې یا د غیرقانوني کارونو لارښوونې لرونکې محتوا منع ده.

🎙️ *۹ ـ غږیز، Status او رسنیز پیغامونه:* بې‌اړتیا غږیز پیغامونه، اوږده ویډیوګانې، نامناسب فایلونه، د WhatsApp Status شریک شوي پوسټونه او د WhatsApp چینلونو فارورډ شوي پوسټونه مه خپروئ؛ د اړوند موضوع لنډیز او سرچینه په لیکلې بڼه شریک کړئ.

📚 *۱۰ ـ موضوعي ګډون:* پوښتنې په روښانه ډول ولیکئ، اړوند ځواب ورکړئ او د نورو د زده‌کړې لپاره ګټور معلومات شریک کړئ. له موضوع سره بې‌اړخې خبرې کمې کړئ.

👮 *۱۱ ـ د ادارې لارښوونې:* د ګروپ د مدیرانو او بوټ د نظم ساتنې لارښوونې مراعات کړئ. د سرغړونې پیغام حذف کېدای شي؛ د تکراري یا جدي سرغړونو په صورت کې مدیران د اخطار یا له ګروپ څخه د ایستلو پرېکړه کولی شي.

⚠️ *۱۲ ـ د بوټ محدودیتونه:* بوټ د نظم ساتلو لپاره مرسته کوي، خو هره سرغړونه یا پټ لینک نه شي پېژندلای. که ستونزه ووینئ، د ګروپ مدیر خبر کړئ.

💚 *۱۳ ـ ګډ مسؤلیت:* د ګروپ ښه فضا د ټولو په همکارۍ جوړېږي. د نورو وخت، نظر او ارامتیا ته ارزښت ورکړئ.

🌟 *زموږ شعار:* معلومات زده کړه، پوهه خپره کړه!

🤝 د قوانینو د مراعاتولو او د Maloomat AI | معلومات AI د لا ښه کولو لپاره مننه!`;



// ======================================================
// 11. د پیغام لېږلو خوندي طریقه
// ======================================================

async function safeSend(
  socket,
  jid,
  content,
  sendOptions = undefined
) {
  try {
    if (!socket || !jid || !content) {
      return null;
    }

    // اوږده عادي متني ځوابونه په جلا WhatsApp پیغامونو وېشه؛ نورې رسنۍ مه تکراروه.
    const canSplitText = typeof content.text === 'string' &&
      Object.keys(content).every((key) => key === 'text' || key === 'mentions');
    const messageParts = canSplitText ? splitWhatsAppText(content.text) : [null];

    if (canSplitText && messageParts.length > 1) {
      let lastResult = null;
      for (let index = 0; index < messageParts.length; index += 1) {
        const partContent = { ...content, text: messageParts[index] };
        // یوازې لومړۍ برخه دې د پوښتونکي اصلي پیغام ته Reply وي؛ نورې برخې عادي لېږل کېږي.
        lastResult = index === 0 && sendOptions
          ? await socket.sendMessage(jid, partContent, sendOptions)
          : await socket.sendMessage(jid, partContent);
        if (index < messageParts.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
      }
      return lastResult;
    }

    return sendOptions
      ? await socket.sendMessage(jid, content, sendOptions)
      : await socket.sendMessage(jid, content);
  } catch (err) {
    console.error(
      '❌ د WhatsApp پیغام لېږلو ستونزه:',
      err?.message || err
    );

    return null;
  }
}

// د انګلیسي کورس خپل مهال‌وېش او د زده‌کوونکو امرونه؛ د عمومي معلوماتو مهال‌وېش نه بدلوي.
const englishCourse = createEnglishCourseService({ safeSend });
const groupRejoinControl = createGroupRejoinControl();

// ======================================================
// 12. د منع شوي پیغام د حذف هڅه
// ======================================================

async function deleteGroupMessage(
  socket,
  jid,
  messageKey,
  participantName,
  reason,
  sendWarning = true,
  warningParticipantIdentifier = null
) {
  let deleted = false;

  try {
    const result = await socket.sendMessage(jid, {
      delete: messageKey,
    });

    if (result) {
      deleted = true;
    }

    console.log(
      `🗑️ د حذف غوښتنه واستول شوه: ${reason}`
    );

  } catch (err) {
    console.error(
      '❌ د پیغام حذف ناکام شو. ' +
      'وګوره چې بوټ د ګروپ مدیر دی که نه:',
      err?.message || err
    );
  }

  if (sendWarning) {
    // د PN/LID بدیلونو پر ځای د metadata له مخې ثابت کلید استعمال کړه؛
    // که WhatsApp د یوه غړي JID په بل ترتیب راولېږي، اخطار بیا له صفره نه شمېرل کېږي.
    const offenderJid =
      warningParticipantIdentifier ||
      messageKey?.participant ||
      messageKey?.participantAlt ||
      participantName ||
      'unknown';

    // شریک throttle: که دې غړي ته په تېرو پنځو دقیقو کې اخطار استول شوی وي،
    // نوی اخطار نه استوي — دې سره د بوټ اخطارونه پخپله سپم نه کیږي.
    if (!shouldSendWarningNow(jid, offenderJid)) {
      return;
    }

    const warningCount = recordViolationWarning(jid, offenderJid);
    if (warningCount >= 3 && WARNING_MUTE_ENABLED) {
      setTemporaryMute(jid, offenderJid, WARNING_MUTE_DURATION_MS);
    }
    const statusText = deleted
      ? 'د پیغام د حذف غوښتنه واستول شوه.'
      : 'د پیغام حذف تایید نه شو؛ د بوټ د مدیر اجازه او د اتصال حالت وګوره.';

    const escalationText = warningCount >= 3
      ? (WARNING_MUTE_ENABLED
        ? '\n\n⛔ دا درېیم یا ورپسې اخطار دی. د ' +
          WARNING_MUTE_DURATION_MINUTES +
          ' دقیقو لنډمهاله محدودیت فعال شو؛ په دې موده کې د دې غړي راتلونکي پیغامونه به بوټ حذف کړي.'
        : '\n\n⛔ دا په تېرو ۲۴ ساعتونو کې درېیم یا ورپسې اخطار دی. د ګروپ مدیر دې موضوع وڅېړي.')
      : '\n\n📌 اخطار: ' + warningCount + ' له ۳ څخه. مهرباني وکړئ قوانین مراعات کړئ.';

    await safeSend(socket, jid, {
      text:
        `⚠️ محترم ${participantName} جانه!\n\n` +
        `${reason}\n` +
        `${statusText}` +
        escalationText +
        '\n🤝 د بیا تکرار په صورت کې به د ګروپ مدیر ته د اقدام سپارښتنه وشي.',
    });
  }
}

// د ګروپ مېټاډاټا لنډمهاله cache: په هر پیغام کې د WhatsApp API مه رابوله.
// د اډمین رول په عادي حالت کې ۶۰ ثانیې cache کېږي؛ ناکامي ۱۰ ثانیې cache کېږي
// څو د metadata ستونزې پر مهال پر هر پیغام نوې غوښتنه ونه شي.
const GROUP_METADATA_CACHE_TTL_MS = 60 * 1000;
const GROUP_METADATA_FAILURE_CACHE_TTL_MS = 10 * 1000;
const GROUP_METADATA_CACHE = new Map();
const GROUP_METADATA_INFLIGHT = new Map();

async function getGroupMetadataCached(socket, groupJid) {
  const key = String(groupJid || '');
  const now = Date.now();
  const cached = GROUP_METADATA_CACHE.get(key);
  if (cached && cached.expiresAt > now) return cached.metadata;

  if (GROUP_METADATA_INFLIGHT.has(key)) {
    return GROUP_METADATA_INFLIGHT.get(key);
  }

  const request = (async () => {
    try {
      const metadata = await socket.groupMetadata(key);
      const usableMetadata = metadata && Array.isArray(metadata.participants)
        ? metadata
        : null;
      GROUP_METADATA_CACHE.set(key, {
        metadata: usableMetadata,
        expiresAt: Date.now() + (
          usableMetadata ? GROUP_METADATA_CACHE_TTL_MS : GROUP_METADATA_FAILURE_CACHE_TTL_MS
        ),
      });
      while (GROUP_METADATA_CACHE.size > 500) {
        const oldestKey = GROUP_METADATA_CACHE.keys().next().value;
        if (!oldestKey) break;
        GROUP_METADATA_CACHE.delete(oldestKey);
      }
      return usableMetadata;
    } catch (err) {
      GROUP_METADATA_CACHE.set(key, {
        metadata: null,
        expiresAt: Date.now() + GROUP_METADATA_FAILURE_CACHE_TTL_MS,
      });
      throw err;
    } finally {
      GROUP_METADATA_INFLIGHT.delete(key);
    }
  })();

  GROUP_METADATA_INFLIGHT.set(key, request);
  return request;
}

// د هر پیغام لپاره اډمین رول او ثابت پېژندپاڼه له یوه metadata غوښتنې څخه ترلاسه کړه.
// یوازې د WhatsApp تایید شوی admin role د سپم له معافیت سره تړلی دی؛ ښکاره نوم نه کارول کېږي.
function getParticipantPrimaryJid(participant) {
  if (typeof participant === 'string') return participant;
  return participant?.id || participant?.jid || participant?.phoneNumber ||
    participant?.lid || participant?.participantPn || participant?.pn || '';
}

async function resolveGroupParticipantIdentity(socket, participant) {
  const identifiers = typeof participant === 'object' && participant
    ? [
        participant.id,
        participant.jid,
        participant.lid,
        participant.phoneNumber,
        participant.phone,
        participant.participantPn,
        participant.pn,
      ]
    : [participant];
  const result = identifiers.filter((value) => typeof value === 'string' && value.trim());
  const mapping = socket?.signalRepository?.lidMapping;
  if (mapping && typeof mapping.getPNForLID === 'function') {
    for (const identifier of [...result]) {
      if (!/@lid$/iu.test(identifier)) continue;
      try {
        const phoneJid = await mapping.getPNForLID(identifier);
        if (typeof phoneJid === 'string' && phoneJid) result.push(phoneJid);
      } catch (error) {
        console.warn('⚠️ د ګروپ د غړي د LID/شمېرې پېژندنه ناکامه شوه:', error?.message || error);
      }
    }
  }
  return [...new Set(result)];
}

function parseParticipantStubValue(value) {
  if (value && typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

async function resolveGroupSender(socket, groupJid, senderIdentifiers) {
  let participants = [];
  try {
    const metadata = await getGroupMetadataCached(socket, groupJid);
    participants = Array.isArray(metadata?.participants) ? metadata.participants : [];
  } catch (err) {    console.warn('⚠️ د ګروپ د اډمین رول کتنه ناکامه شوه:', err?.message || err);
  }

  const participant = findGroupParticipant(participants, senderIdentifiers);
  return {
    isAdmin: isGroupAdminParticipant(participant),
    participantKey: getCanonicalParticipantIdentifier(participants, senderIdentifiers),
    phoneNumber: participant?.phoneNumber || null,
  };
}

// د لینک اجازه: لومړی د شمېرې/اجازه لرونکي ډومېن لېست وګوره، بیا د ګروپ رول.
// د اډمینانو د لینکونو او سپم معافیت لپاره هماغه cache شوی metadata شریکېږي.
async function isLinkPermittedForSender(socket, groupJid, text, senderIdentifiers) {
  const senders = [...new Set(
    (Array.isArray(senderIdentifiers) ? senderIdentifiers : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  )];

  if (senders.some((sender) => isLinkPermitted(text, sender))) {
    return true;
  }

  try {
    const metadata = await getGroupMetadataCached(socket, groupJid);
    return isGroupAdminSender(metadata?.participants, senders);
  } catch (err) {
    console.error('⚠️ د لینک د اډمین اجازې کتنه ناکامه شوه:', err?.message || err);
    return false;
  }
}

// ======================================================
// 13. د اتصال او بیا وصل کېدو مدیریت
// ======================================================

let isStarting = false;
let reconnectTimer = null;
let currentSocket = null;
let pairingTimer = null;

function scheduleReconnect() {
  if (reconnectTimer) {
    return;
  }

  console.log(
    '🔄 بوټ به پنځه ثانیې وروسته بیا وصل شي.'
  );

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;

    startBot().catch((err) => {
      console.error(
        '❌ بیا وصل کېدل ناکام شول:',
        err?.message || err
      );

      scheduleReconnect();
    });
  }, 5000);
}

// ======================================================
// 14. د WhatsApp بوټ پیل
// ======================================================

async function startBot() {
  if (isStarting) {
    return;
  }

  isStarting = true;

  try {
    const {
      state,
      saveCreds,
    } = await getWhatsAppAuthState();

    let version;

    try {
      const latest =
        await fetchLatestBaileysVersion();

      version = latest.version;

      console.log(
        '✅ د WhatsApp نسخه:',
        version.join('.')
      );

    } catch (err) {
      console.log(
        '⚠️ د WhatsApp نسخه نه شوه ترلاسه کېدای؛ ' +
        'اصلي تنظیمات به وکارول شي.'
      );
    }

    const socketConfig = {
      auth: state,

      logger: P({
        level: 'silent',
      }),

      browser: [
        'Ubuntu',
        'Chrome',
        '20.0.0',
      ],

      markOnlineOnConnect: true,
      printQRInTerminal: false,

      // د WhatsApp اتصال ژوندی ساتلو لپاره واضح timeout/keepalive ارزښتونه.
      // Linked device باید د اصلي موبایل له بندېدو سره سم له منځه ولاړ نه شي.
      keepAliveIntervalMs: 20_000,
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,

      // د حافظې د سپما لپاره د WhatsApp د بشپړ پخواني تاریخ همغږي بنده ده.
      // د نامجازو لینکونو اتومات مدیریت فعال دی؛ Status/چینل فارورډونه هم جلا کتنه کېږي.
      syncFullHistory: false,
    };

    if (version) {
      socketConfig.version = version;
    }

    const socket = makeWASocket(socketConfig);

    currentSocket = socket;

    socket.ev.on('creds.update', () => {
      saveCreds().catch((err) => {
        console.error(
          '❌ د ناستې د معلوماتو خوندي کولو ستونزه:',
          err?.message || err
        );
      });
    });

    // ==================================================
    // 15. د نوي اتصال کوډ جوړول
    // ==================================================

    if (!state.creds.registered) {
      if (pairingTimer) {
        clearTimeout(pairingTimer);
      }

      pairingTimer = setTimeout(async () => {
        pairingTimer = null;

        try {
          if (
            currentSocket !== socket ||
            state.creds.registered
          ) {
            return;
          }

          if (!PHONE) {
            console.error(
              '❌ د نوي اتصال لپاره WHATSAPP_PHONE تنظیم کړه یا ' +
              'په سرور کې whatsapp-phone.txt فایل جوړ کړه.'
            );

            return;
          }

          console.log(
            '🔐 د WhatsApp د نوي اتصال کوډ غوښتنه روانه ده...'
          );

          const code =
            await socket.requestPairingCode(PHONE);

          console.log(
            '✅ د نوي اتصال کوډ جوړ شو.'
          );

          // امنیتي یادونه:
          // دا کوډ محرم دی؛ له هیچا سره یې مه شریکوه.
          console.log(`PAIRING CODE: ${code}`);

          console.log(
            '📱 په خپل موبایل کې WhatsApp > Linked Devices > Link a device > Link with phone number وکاروه.'
          );

        } catch (err) {
          console.error(
            '❌ د اتصال کوډ جوړول ناکام شول:',
            err?.message || err
          );

          console.error(
            'ℹ️ د شمېره بڼه، د شبکې اتصال او د WhatsApp حالت وګوره.'
          );
        }
      }, 5000);
    }

    // ==================================================
    // 16. د اتصال حالت
    // ==================================================

    socket.ev.on(
      'connection.update',
      (update) => {
        const {
          connection,
          lastDisconnect,
        } = update;

        if (connection === 'connecting') {
          whatsappConnectionState = 'connecting';
        }

        if (connection === 'open') {
          whatsappConnectionState = 'connected';
          console.log(
            '✅ د Maloomat AI | معلومات AI WhatsApp بوټ فعال شو!'
          );

          console.log(
            '🛡️ د ګروپ مدیریت فعال دی: کنځل، دیني پارونه، د Status/چینل فارورډونه، چټک او تکراري سپم؛ لینک اخطارونه: ' + (ENABLE_LINK_MODERATION ? 'فعال' : 'بند') + '; ' +
            'د پوښتنو ځوابونه: ' + (ENABLE_GROUP_QA ? 'فعال' : 'موقتي بند') +
            '؛ ویب لټون: ' + (ENABLE_GROUP_QA && ENABLE_INTERNET_SEARCH ? 'فعال' : 'بند') +
            '؛ شخصي چټ: ' + (ENABLE_PRIVATE_QA && ENABLE_GROUP_QA && PRIVATE_QA_OWNER_ONLY ? 'فعال (یوازې مالک)' : 'بند/یوازې د مالک شمېره تنظیم کړئ') +
            '؛ تخلیقي لیکنې/مقالې/کتاب: ' + (activeAIConfigured ? 'فعال (' + (runtimeConfig.ai.provider === 'cloudflare' ? 'Cloudflare Workers AI' : 'OpenRouter') + ')' : 'د AI حسابي تنظیماتو ته اړتیا لري') +
            '؛ د عکس جوړول: ' + (runtimeConfig.image.cloudflareAccountId && readCloudflareApiToken() ? 'فعال' : 'د Cloudflare تنظیماتو ته اړتیا لري') +
            '؛ د محلي معلوماتو شمېر: ' + OFFLINE_KNOWLEDGE.length
          );

          if (pairingTimer) {
            clearTimeout(pairingTimer);
            pairingTimer = null;
          }
        }

        if (connection === 'close') {
          whatsappConnectionState = 'disconnected';

          if (pairingTimer) {
            clearTimeout(pairingTimer);
            pairingTimer = null;
          }

          if (currentSocket === socket) {
            currentSocket = null;
          }

          const statusCode =
            lastDisconnect?.error?.output?.statusCode;
          whatsappLastDisconnectCode = statusCode || null;
          whatsappLastDisconnectAt = new Date().toISOString();
          const disconnectReason = String(lastDisconnect?.error?.message || '').slice(0, 180);

          console.error(
            '⚠️ د WhatsApp اتصال بند شو؛ حالت:',
            statusCode || 'نامعلوم',
            '; دلیل:', disconnectReason || 'نه دی ورکړل شوی'
          );

          if (
            statusCode === DisconnectReason.loggedOut
          ) {
            whatsappConnectionState = 'logged_out';
            console.error(
              '❌ حساب له WhatsApp څخه وتلی؛ ' +
              'د نوي اتصال اړتیا شته.'
            );

            return;
          }

          scheduleReconnect();
        }
      }
    );

    // ==================================================
    // 17. نویو غړو ته ښه راغلاست
    // ==================================================

    socket.ev.on(
      'group-participants.update',
      async (event) => {
        try {
          // د اډمین د لوړولو/ټیټولو یا د غړو د بدلون وروسته زوړ رول مه کاروه.
          if (event?.id) GROUP_METADATA_CACHE.delete(String(event.id));
          if (
            event.action !== 'add' ||
            !Array.isArray(event.participants) ||
            !isGroupAllowed(event.id)
          ) return;

          for (const participant of event.participants) {
            const participantJid = getParticipantPrimaryJid(participant);
            const identifiers = await resolveGroupParticipantIdentity(socket, participant);
            if (!participantJid || !identifiers.length) continue;

            // یوازې هغه کسان محدود دي چې پخپله یې ګروپ پرې ایښی وي؛ نوي غړي عادي ښه راغلاست اخلي.
            let wasDeparted = false;
            try {
              wasDeparted = groupRejoinControl.hasDeparted(event.id, identifiers);
            } catch (stateError) {
              console.error('❌ د پخوانیو وتلو حالت ونه لوستل شو؛ د نوي غړي د داخلېدو مخه نه نیول کېږي:', stateError?.message || stateError);
            }

            if (wasDeparted) {
              let approved = false;
              try {
                approved = groupRejoinControl.consumeApproval(event.id, identifiers);
              } catch (stateError) {
                console.error('❌ د بېرته ننوتلو اجازه ونه لوستل شوه:', stateError?.message || stateError);
              }

              if (!approved) {
                try {
                  if (typeof socket.groupParticipantsUpdate !== 'function') {
                    throw new Error('د Baileys د غړي ایستلو طریقه موجوده نه ده.');
                  }
                  await socket.groupParticipantsUpdate(event.id, [participantJid], 'remove');
                  await safeSend(socket, event.id, {
                    text:
                      '⛔ دا غړی مخکې پخپله له ګروپ څخه وتلی و. د بېرته داخلېدو لپاره باید ټاکل شوی مدیر لومړی اجازه ورکړي.\n' +
                      'د اجازې امر: «بېرته اجازه 07XXXXXXXXX»',
                  });
                  console.log('🛡️ د پخواني وتلي غړي بې‌اجازې بېرته ننوتل لغوه شول.');
                } catch (removeError) {
                  console.error('❌ پخوانی وتلی غړی ونه ایستل شو؛ بوټ ته د مدیر اجازه وګورئ:', removeError?.message || removeError);
                  await safeSend(socket, event.id, {
                    text: '⚠️ یو پخوانی وتلی غړی بېرته ورزیات شو، خو بوټ یې د ایستلو اجازه ونه لرله. مهرباني وکړئ د بوټ مدیرتوب وګورئ.',
                  });
                }
                continue;
              }

              console.log('✅ د ټاکل شوي مدیر یو ځل اجازه ومنل شوه؛ پخوانی غړی بېرته داخل شو.');
            }

            const number = String(participantJid).split('@')[0];
            await safeSend(socket, event.id, {
              text:
                `👋 سلام @${number} جانه! ګروپ ته ښه راغلاست. ❤️\n` +
                '📜 مهرباني وکړئ قوانین مراعات کړئ: کنځل، سپم او نامجاز لینکونه منع دي.\n' +
                'د قوانینو لوستلو لپاره «قوانین» ولیکئ.',
              mentions: [participantJid],
            });
          }
        } catch (err) {
          console.error('❌ د ګروپ د غړو د بدلون اداره ناکامه شوه:', err?.message || err);
        }
      }
    );

    // د بلنې لینک له لارې د پخواني وتلي غړي غوښتنه هم د اجازې له مخې اداره کېږي.
    socket.ev.on('group.join-request', async (event) => {
      try {
        if (
          event?.action !== 'created' ||
          !event?.id ||
          !isGroupAllowed(event.id)
        ) return;

        const identifiers = await resolveGroupParticipantIdentity(socket, {
          id: event.participant,
          phoneNumber: event.participantPn,
        });
        if (!identifiers.length || !groupRejoinControl.hasDeparted(event.id, identifiers)) return;

        const participantJid = event.participantPn || event.participant;
        const approved = groupRejoinControl.hasApproval(event.id, identifiers);
        if (typeof socket.groupRequestParticipantsUpdate !== 'function' || !participantJid) {
          throw new Error('د غړیتوب غوښتنې د تایید/رد طریقه موجوده نه ده.');
        }

        await socket.groupRequestParticipantsUpdate(
          event.id,
          [participantJid],
          approved ? 'approve' : 'reject'
        );
        if (approved) groupRejoinControl.consumeApproval(event.id, identifiers);
        await safeSend(socket, event.id, {
          text: approved
            ? '✅ د ټاکل شوي مدیر اجازه تایید شوه او د پخواني غړي غوښتنه ومنل شوه.'
            : '⛔ د پخواني وتلي غړي د بېرته ننوتلو غوښتنه رد شوه؛ د اجازې لپاره ټاکلي مدیر ته مراجعه وکړئ.',
        });
      } catch (err) {
        console.error('❌ د پخواني وتلي غړي د ننوتلو غوښتنه اداره نه شوه:', err?.message || err);
      }
    });

    // ==================================================
    // 17.5 د همغږي شوي پخواني تاریخ د لینکونو پاکول
    // ==================================================

    socket.ev.on('messaging-history.set', async (event) => {
      try {
        // د پخواني تاریخ د پاکولو کېنچ: که ENABLE_HISTORY_CLEANUP=false وي،
        // د پخوانیو پیغامونو لینکونه نه حذفیږي.
        if (!isHistoryCleanupEnabled()) {
          console.log('ℹ️ د پخواني تاریخ پاکول له چاپېریال متغیره بند دی.');
          return;
        }

        const historyMessages = Array.isArray(event?.messages)
          ? event.messages
          : [];

        let checked = 0;
        let attempted = 0;
        const maxDeletesPerSync = 100;

        for (const msg of historyMessages) {
          if (!msg?.message || !msg.key || msg.key.fromMe) continue;

          const groupJid = msg.key.remoteJid || '';
          if (!groupJid.endsWith('@g.us')) continue;
          if (!isGroupAllowed(groupJid)) continue;

          const historySenderIdentifiers = [
            msg.key?.participant,
            msg.key?.participantAlt,
            msg.key?.participantPn,
          ].filter(Boolean);
          let historySenderIsExempt = isFullModerationExemptSender(historySenderIdentifiers);
          let historySenderResolution = { isAdmin: false, phoneNumber: null };
          if (!historySenderIsExempt && historySenderIdentifiers.length) {
            // د PN او LID دواړه ډولونه د ګروپ د تایید شوي مدیر د پېژندلو لپاره وکاروه.
            historySenderResolution = await resolveGroupSender(
              socket,
              groupJid,
              historySenderIdentifiers
            );
            historySenderIsExempt = Boolean(historySenderResolution?.isAdmin) ||
              isFullModerationExemptSender([
                ...historySenderIdentifiers,
                historySenderResolution?.phoneNumber,
              ]);
          }
          if (historySenderIsExempt) continue;

          const messageId = msg.key.id;
          if (messageId && !rememberMessage(`${groupJid}:${messageId}`)) {
            continue;
          }

          checked += 1;
          const text = extractText(msg.message);
          const channelForward = isForwardedChannelMessage(msg);
          const statusShare = isWhatsAppStatusShare(msg);
          const hasLink = ENABLE_LINK_MODERATION && LINK_PATTERN.test(text);

          const historyParticipantJid =
            msg.key?.participant || msg.key?.participantAlt || '';
          const permittedHistoryLink =
            hasLink &&
            !channelForward &&
            !statusShare &&
            await isLinkPermittedForSender(
              socket,
              groupJid,
              text,
              [...historySenderIdentifiers, historySenderResolution.phoneNumber]
            );

          // د لینک کنټرول چې بند وي، یوازې د URL لرونکي پخواني پیغامونه مه حذفوه.
          if (permittedHistoryLink) continue;
          if (!hasLink && !channelForward && !statusShare) continue;

          if (attempted >= maxDeletesPerSync) {
            console.log('⚠️ د پخواني Status/چینل پاکول په دې همغږي کې ۱۰۰ پیغامونو ته محدود شول؛ د WhatsApp د تاریخ او حذف محدودیتونه هم شته.');
            break;
          }

          attempted += 1;
          await deleteGroupMessage(
            socket,
            groupJid,
            msg.key,
            'غړی',
            statusShare
              ? 'پخوانی شریک شوی WhatsApp Status'
              : channelForward
                ? 'د پخواني چینل فارورډ شوی پوسټ'
                : 'پخوانی لینک',
            false
          );

          // د WhatsApp سرور ته ډېرې پرله‌پسې حذف غوښتنې نه لېږل کېږي.
          await new Promise((resolve) => setTimeout(resolve, 800));
        }

        console.log(
          `🧹 د پخواني تاریخ پاکول: ${checked} ګروپي پیغامونه وکتل شول؛ ${attempted} د پخواني Status/چینل پوسټ حذف ته وسپارل شول.`
        );
      } catch (err) {
        console.error(
          '❌ د پخواني Status/چینل د تاریخ پاکول ناکام شول:',
          err?.message || err
        );
      }
    });

    // د Baileys له اصلي Stub څخه یوازې د خپل سر وتل ثبتېږي؛ د اډمین له خوا ایستل ثبت نه کېږي.
    socket.ev.on('messages.upsert', async (event) => {
      try {
        const messages = Array.isArray(event?.messages) ? event.messages : [];
        for (const msg of messages) {
          if (
            !msg?.messageStubType ||
            msg.messageStubType !== WAMessageStubType.GROUP_PARTICIPANT_LEAVE
          ) continue;

          const groupJid = String(msg.key?.remoteJid || '');
          if (!groupJid.endsWith('@g.us') || !isGroupAllowed(groupJid)) continue;

          const participants = Array.isArray(msg.messageStubParameters)
            ? msg.messageStubParameters
            : [];
          for (const rawParticipant of participants) {
            const participant = parseParticipantStubValue(rawParticipant);
            const identifiers = await resolveGroupParticipantIdentity(socket, participant);
            if (!identifiers.length) continue;

            const botPhone = socket.user?.id || runtimeConfig.whatsapp.phone;
            if (botPhone && hasMatchingPhoneNumber(identifiers, botPhone)) continue;

            if (groupRejoinControl.recordDeparture(groupJid, identifiers)) {
              console.log('🛡️ د ګروپ خپل‌سری وتل ثبت شول؛ بېرته ننوتل به د ټاکلي مدیر اجازې ته اړتیا ولري.');
            }
          }
        }
      } catch (err) {
        console.error('❌ د ګروپ څخه د وتلو ثبت ناکام شو:', err?.message || err);
      }
    });

    // ==================================================
    // 18. د ګروپ پیغامونه
    // ==================================================

    socket.ev.on('messages.upsert', createMessageHandler({
      socket,
      shouldHandleNotifyEvent,
      classifyRemoteJid,
      isReactionMessage,
      isStickerMessage,
      ENABLE_PRIVATE_QA,
      PRIVATE_QA_ALLOWED_NUMBERS,
      PRIVATE_QA_ALLOWED_LIDS,
      PRIVATE_QA_OWNER_CLAIM_CODE,
      PRIVATE_QA_OWNER_CLAIMED,
      FULL_MODERATION_EXEMPT_PHONE_NUMBER,
      FULL_MODERATION_EXEMPT_PHONE_NUMBERS,
      GROUP_REJOIN_APPROVER_PHONE,
      groupRejoinControl,
      hasMatchingPhoneNumber,
      BOT_PHONE_NUMBER: runtimeConfig.whatsapp.phone,
      rememberMessage,
      extractText,
      extractQuestionFromImage,
      safeSend,
      answerWithKnowledge,
      isGroupAllowed,
      isForwardedChannelMessage,
      isWhatsAppStatusShare,
      isGroupRulesCommand,
      GROUP_RULES,
      resolveGroupSender,
      isFullModerationExemptSender,
      WARNING_MUTE_ENABLED,
      getTemporaryMuteStatus,
      deleteGroupMessage,
      recordGroupMessage,
      BURST_LIMIT,
      containsBadWord,
      ENABLE_LINK_MODERATION,
      LINK_PATTERN,
      isLinkPermittedForSender,
      recordRepeatedMessage,
      rememberGroupMember,
      handleEnglishCourseCommand: (courseSocket, groupJid, text, context) =>
        englishCourse.handleCommand(courseSocket, groupJid, text, context),
    }));

  } catch (err) {
    console.error(
      '❌ د بوټ د پیل ستونزه:',
      err?.stack || err?.message || err
    );

    scheduleReconnect();

  } finally {
    isStarting = false;
  }
}

// ======================================================
// 25. د بوټ پیل
// ======================================================

// د مهالوېش سیستم د اوسني WhatsApp socket callback له لارې اداره کېږي.
// دا مهال د SillyDev اصلي چلولو چاپېریال کارول کېږي؛ Render ته اړتیا نشته.
startAutoPublisher(() => whatsappConnectionState === 'connected' ? currentSocket : null);
englishCourse.start(() => whatsappConnectionState === 'connected' ? currentSocket : null);

startBot().catch((err) => {
  console.error(
    '❌ د بوټ د پیل عمومي ستونزه:',
    err?.stack || err?.message || err
  );

  scheduleReconnect();
});
