'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TIME_ZONE = 'Asia/Kabul';
const CHECK_INTERVAL_MS = 20 * 1000;
const SLOT_GRACE_MINUTES = 120;
const DEFAULT_STATE_PATH = path.resolve(process.cwd(), 'data', 'english-course-state.json');
const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), 'auto-publisher-config.json'); const COURSE_SEQUENCE = [{ index: 0, levelLabel: 'Level 1: Beginner / A1', file: path.join('data', 'english-beginner-30-day-course.json') }, { index: 1, levelLabel: 'Level 2: Elementary / A2', file: path.join('data', 'english-elementary-30-day-course.json') }];
const DIGITS = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  return /^(1|true|yes|on|enabled)$/iu.test(String(value).trim());
}

function getKabulTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    dateKey: values.year + '-' + values.month + '-' + values.day,
  };
}

function isValidDateKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/u.test(String(value || '')) &&
    Number.isFinite(Date.parse(String(value) + 'T00:00:00Z'));
}

function dayNumberFromStart(startDate, today) {
  if (!isValidDateKey(startDate) || !isValidDateKey(today)) return 1;
  const start = Date.parse(startDate + 'T00:00:00Z');
  const current = Date.parse(today + 'T00:00:00Z');
  return Math.floor((current - start) / 86400000) + 1;
}

function normalizeAnswer(value) {
  return String(value || '')
    .replace(/[۰-۹٠-٩]/gu, (digit) => DIGITS[digit] || digit)
    .toLocaleLowerCase('en')
    .replace(/['’]/gu, '')
    .replace(/[.,!?؟،؛:()[\]{}"“”]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function answerVariants(value) {
  return String(value || '')
    .split(/\s*\/\s*|\s+or\s+/iu)
    .map(normalizeAnswer)
    .filter(Boolean);
}

function defaultState() {
  return { version: 1, startDate: null, activeCourseIndex: 0, courseHistory: [], posts: {}, progress: {}, announcedLeaderboards: {}, pendingCourseStartNotice: false, lastCourseCompletedDate: null, repostedFixes: {} };
}

function readState(statePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (!parsed || parsed.version !== 1 ||
        typeof parsed.posts !== 'object' || typeof parsed.progress !== 'object') {
      throw new Error('د انګلیسي کورس د حالت فایل جوړښت ناسم دی.');
    }
    if (!Number.isInteger(parsed.activeCourseIndex) || parsed.activeCourseIndex < 0) parsed.activeCourseIndex = 0; if (!Array.isArray(parsed.courseHistory)) parsed.courseHistory = []; if (!parsed.announcedLeaderboards || typeof parsed.announcedLeaderboards !== 'object') parsed.announcedLeaderboards = {}; if (typeof parsed.pendingCourseStartNotice !== 'boolean') parsed.pendingCourseStartNotice = false; if (!parsed.repostedFixes || typeof parsed.repostedFixes !== 'object') parsed.repostedFixes = {}; return parsed;
  } catch (error) {
    if (error && error.code === 'ENOENT') return defaultState();
    throw error;
  }
}

function writeState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const temporaryPath = statePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(temporaryPath, statePath);
}

function readTargetConfig(env = process.env, configPath = DEFAULT_CONFIG_PATH) {
  let fileConfig = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) fileConfig = parsed;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      return { enabled: false, groupJid: '', configError: String(error.message || error).slice(0, 250) };
    }
  }

  const allowedGroups = String(env.ALLOWED_GROUPS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const groupJid = String(
    env.ENGLISH_COURSE_GROUP_JID ||
    env.AUTO_POST_GROUP_JID ||
    fileConfig.groupJid ||
    (allowedGroups.length === 1 ? allowedGroups[0] : '')
  ).trim();
  const fallbackEnabled = parseBoolean(env.AUTO_POST_ENABLED, fileConfig.enabled === true);

  return {
    enabled: parseBoolean(env.ENGLISH_COURSE_ENABLED, fallbackEnabled),
    groupJid: /^[0-9-]+@g\.us$/u.test(groupJid) &&
      (allowedGroups.length === 0 || allowedGroups.includes(groupJid)) ? groupJid : '',
    configError: null,
  };
}

function parseAnswerSubmission(text) {
  const value = String(text || '').trim();
  let match = value.match(/^ځواب\s*[:：]\s*([0-9۰-۹٠-٩]{1,2})\s*(?:[-–—).:：]\s*)?(.+)$/iu);

  if (match) {
    return {
      questionNumber: Number(match[1].replace(/[۰-۹٠-٩]/gu, (digit) => DIGITS[digit] || digit)),
      submitted: String(match[2] || '').trim(),
    };
  }

  match = value.match(/^([0-9۰-۹٠-٩]{1,2})\s*[-–—.)]\s*(.+)$/iu);
  if (match) {
    return {
      questionNumber: Number(match[1].replace(/[۰-۹٠-٩]/gu, (digit) => DIGITS[digit] || digit)),
      submitted: String(match[2] || '').trim(),
    };
  }

  // د زده‌کوونکي د اسانتیا لپاره «ځواب - شمېره» بڼه هم منل کېږي.
  match = value.match(/^(.{1,200})\s*[-–—]\s*([0-9۰-۹٠-٩]{1,2})$/iu);
  if (match) {
    return {
      questionNumber: Number(match[2].replace(/[۰-۹٠-٩]/gu, (digit) => DIGITS[digit] || digit)),
      submitted: String(match[1] || '').trim(),
    };
  }

  return null;
}

function isCourseCommand(text) {
  const value = String(text || '').trim();
  return /^(?:درس|تمرین|ازموینه|تکرار|مرسته|نمرې|نمري|scores|جدول|leaderboard|غلطې|غلطي|mistakes)$/iu.test(value) ||
    Boolean(parseAnswerSubmission(value));
}

function formatList(title, values, mapper) {
  if (!Array.isArray(values) || !values.length) return '';
  return title + '\n' + values.map((value, index) => mapper(value, index)).join('\n');
}

function getLatestPublishedPost(state, local) {
  const posts = state && state.posts && typeof state.posts === 'object' ? state.posts : {};
  let latest = null;

  for (const [slotId, post] of Object.entries(posts)) {
    const match = slotId.match(/^(\d{4}-\d{2}-\d{2})@20:00$/u);
    if (!match || !post || post.status !== 'sent') continue;
    const dateKey = match[1];
    const day = Number(post.day);
    if (!Number.isInteger(day) || day < 1 || dateKey > local.dateKey) continue;
    if (dateKey === local.dateKey && local.hour < 20) continue;

    if (!latest || dateKey > latest.dateKey) {
      latest = { slotId, dateKey, day, post };
    }
  }

  return latest;
}

function createEnglishCourseService(options = {}) {
  const courseCache = new Map(); function getEnvCourseFile() { const env = options.getEnv ? options.getEnv() : process.env; return String(env.ENGLISH_COURSE_FILE || '').trim(); } function hasExplicitCourseOverride() { return Boolean(options.courseData) || Boolean(getEnvCourseFile()); } function normalizeCourseIndex(index) { const num = Number(index); if (!Number.isInteger(num) || num < 0) return 0; return num >= COURSE_SEQUENCE.length ? COURSE_SEQUENCE.length - 1 : num; } function loadCourseByIndex(courseIndex) { const idx = normalizeCourseIndex(courseIndex); const meta = COURSE_SEQUENCE[idx]; const key = 'seq:' + idx; if (courseCache.has(key)) return courseCache.get(key); const fullPath = path.resolve(process.cwd(), meta.file); const data = JSON.parse(fs.readFileSync(fullPath, 'utf8')); courseCache.set(key, data); return data; } function getActiveCourseInfo(state = null) { if (options.courseData) { const lessons = Array.isArray(options.courseData.lessons) ? options.courseData.lessons : []; return { course: options.courseData, courseIndex: 0, courseFile: 'options.courseData', levelLabel: options.courseData.level || 'English Course', totalDays: lessons.length || 30, isExplicitOverride: true }; } const envFile = getEnvCourseFile(); if (envFile) { const key = 'env:' + envFile; let data = courseCache.get(key); if (!data) { const resolved = path.isAbsolute(envFile) ? envFile : path.resolve(process.cwd(), envFile); data = JSON.parse(fs.readFileSync(resolved, 'utf8')); courseCache.set(key, data); } const lessons = Array.isArray(data.lessons) ? data.lessons : []; return { course: data, courseIndex: 0, courseFile: envFile, levelLabel: data.level || 'English Course', totalDays: lessons.length || 30, isExplicitOverride: true }; } const idx = normalizeCourseIndex(state && state.activeCourseIndex); const meta = COURSE_SEQUENCE[idx]; const data = loadCourseByIndex(idx); const lessons = Array.isArray(data.lessons) ? data.lessons : []; return { course: data, courseIndex: idx, courseFile: meta.file, levelLabel: meta.levelLabel, totalDays: lessons.length || 30, isExplicitOverride: false }; } let course = getActiveCourseInfo(defaultState()).course; let totalDays = getActiveCourseInfo(defaultState()).totalDays; function syncActiveCourse(state) { const info = getActiveCourseInfo(state); course = info.course; totalDays = info.totalDays; return info; } function hasFinalDayPost(state, maxDays) { const posts = state && state.posts && typeof state.posts === 'object' ? state.posts : {}; let latestFinal = null; for (const [slotId, post] of Object.entries(posts)) { const match = slotId.match(/^(\d{4}-\d{2}-\d{2})@20:00$/u); if (!match || !post || post.status !== 'sent') continue; if (Number(post.day) >= maxDays) { const dateKey = match[1]; if (!latestFinal || dateKey > latestFinal.dateKey) latestFinal = { slotId, dateKey, day: Number(post.day), post }; } } return latestFinal; } function hasFinalLeaderboardAnnounced(state, maxDays) { const announced = state && state.announcedLeaderboards && typeof state.announcedLeaderboards === 'object' ? state.announcedLeaderboards : {}; return Object.values(announced).some((entry) => entry && Number(entry.day) >= maxDays); } function maybeAdvanceCourse(state, now = getNow(), shouldPersist = true) { if (hasExplicitCourseOverride()) return false; const currentIndex = normalizeCourseIndex(state.activeCourseIndex); if (currentIndex >= COURSE_SEQUENCE.length - 1) return false; const currentMeta = COURSE_SEQUENCE[currentIndex]; const currentCourseData = loadCourseByIndex(currentIndex); const currentTotalDays = Array.isArray(currentCourseData.lessons) && currentCourseData.lessons.length ? currentCourseData.lessons.length : 30; const local = getKabulTimeParts(now); const finalPost = hasFinalDayPost(state, currentTotalDays); const finalDatePassed = Boolean(finalPost && finalPost.dateKey < local.dateKey); const finalLeaderboardDone = Boolean(finalPost && hasFinalLeaderboardAnnounced(state, currentTotalDays)); if (!finalDatePassed && !finalLeaderboardDone) return false; if (!Array.isArray(state.courseHistory)) state.courseHistory = []; state.courseHistory.push({ courseIndex: currentIndex, levelLabel: currentMeta.levelLabel, courseFile: currentMeta.file, startDate: state.startDate || null, completedAt: now.toISOString(), completedDate: finalPost ? finalPost.dateKey : local.dateKey, posts: state.posts || {}, progress: state.progress || {}, announcedLeaderboards: state.announcedLeaderboards || {} }); const nextIndex = currentIndex + 1; state.activeCourseIndex = nextIndex; state.startDate = null; state.posts = {}; state.progress = {}; state.announcedLeaderboards = {}; state.pendingCourseStartNotice = true; state.lastCourseCompletedDate = finalPost ? finalPost.dateKey : local.dateKey; audioCache.clear(); syncActiveCourse(state); if (shouldPersist) { try { writeState(statePath, state); } catch (error) { console.error('❌ د نوي کورس د حالت خوندي کول ناکام شول:', error.message); } } console.log('🚀 اتومات بدلون: اوسنی کورس', COURSE_SEQUENCE[nextIndex].levelLabel, 'ته لوړ شو.'); return true; }
  const statePath = options.statePath || DEFAULT_STATE_PATH;
  const configPath = options.configPath || DEFAULT_CONFIG_PATH;
  const getEnv = options.getEnv || (() => process.env);
  const getNow = options.getNow || (() => new Date());
  const getConfig = options.getConfig || (() => readTargetConfig(getEnv(), configPath));
  const safeSend = options.safeSend || (async (socket, jid, content) => {
    if (!socket || typeof socket.sendMessage !== 'function') return null;
    return socket.sendMessage(jid, content);
  });

  // د Microsoft Edge آنلاین نارینه TTS غږ په ډیفالټ فعال دی؛ API key او ElevenLabs کریډیټ نه غواړي.
  const audioEnabled = () => parseBoolean(getEnv().ENGLISH_COURSE_AUDIO_ENABLED, true);
  const audioCache = new Map();
  const generateAudioParts = options.generateAudioParts || ((lesson) => {
    const env = getEnv();
    return require('./english-course-audio').createLessonAudioParts(lesson, {
      englishVoice: env.ENGLISH_COURSE_TTS_VOICE || 'en-US-GuyNeural',
      englishRate: env.ENGLISH_COURSE_TTS_RATE || '-5%',
      pashtoVoice: env.PASHTO_COURSE_TTS_VOICE || 'ps-AF-GulNawazNeural',
      pashtoRate: env.PASHTO_COURSE_TTS_RATE || '-5%',
      timeoutMs: Number(env.ENGLISH_COURSE_TTS_TIMEOUT_MS) || 30000,
    });
  });

  let timer = null;
  let ticking = false;
  let lastTickAt = null;
  let lastResult = 'not-started';
  let lastAudioResult = 'not-started';

  function getState() {
    return readState(statePath);
  }

  function getCurrentDay(state, now = getNow()) {
    const local = getKabulTimeParts(now);
    const configuredStart = String(getEnv().ENGLISH_COURSE_START_DATE || '').trim();
    const startDate = state.startDate ||
      (isValidDateKey(configuredStart) ? configuredStart : null);
    const latest = getLatestPublishedPost(state, local);

    return {
      // یوازې وروستی بریالی خپور شوی درس فعال دی؛ راتلونکی درس تر ۲۰:۰۰ مخکې نه ښکاري.
      day: latest ? latest.day : 0,
      today: local.dateKey,
      startDate,
      publishedDate: latest ? latest.dateKey : null,
      preview: false,
    };
  }

  function findLesson(day) {
    return Array.isArray(course.lessons)
      ? course.lessons.find((lesson) => Number(lesson.day) === Number(day)) || null
      : null;
  }

  async function getLessonAudioParts(day) {
    if (audioCache.has(day)) return audioCache.get(day);
    const lesson = findLesson(day);
    if (!lesson) return [];

    const pending = Promise.resolve().then(() => generateAudioParts(lesson));
    audioCache.set(day, pending);
    try {
      const parts = await pending;
      if (!Array.isArray(parts) || parts.some((part) =>
        !part || !Buffer.isBuffer(part.buffer) || part.buffer.length < 100
      )) {
        throw new Error('د غږیز فایل یوه برخه ناسمه ده.');
      }
      return parts;
    } catch (error) {
      audioCache.delete(day);
      throw error;
    }
  }

  async function sendLessonAudio(socket, groupJid, day) {
    if (!audioEnabled()) {
      lastAudioResult = 'disabled-by-config';
      return { status: 'disabled', parts: 0 };
    }

    const parts = await getLessonAudioParts(day);
    if (!parts.length) {
      lastAudioResult = 'no-lesson-text';
      return { status: 'skipped', parts: 0 };
    }

    const partLabels = parts.map((part, index) =>
      (index + 1) + '. ' + String(part.label || 'غږیزه برخه')
    ).join('\n');
    const header = await safeSend(socket, groupJid, {
      text: '🎧 *د نن ورځې د انګلیسي درس غږیز تلفظ او د پښتو تشریح*\n' +
        'غږیزې برخې په همدې ترتیب واورئ:\n' + partLabels,
    });
    if (!header) throw new Error('د غږیز تلفظ د سرلیک لېږل ناکام شول.');

    for (const part of parts) {
      const sent = await safeSend(socket, groupJid, {
        audio: part.buffer,
        mimetype: 'audio/mpeg',
        ptt: false,
      });
      if (!sent) throw new Error('د غږیز فایل لېږل ناکام شول.');
    }

    lastAudioResult = 'sent';
    return { status: 'sent', parts: parts.length };
  }

  function formatLesson(day, preview = false) {
    const lesson = findLesson(day);
    if (!lesson) return '🏁 د ۳۰ ورځو د انګلیسي کورس ټول درسونه بشپړ شوي دي.';
    const vocab = formatList('📖 نوې کلمې:', lesson.vocab, (item, index) =>
      (index + 1) + '. ' + item[0] + ' — ' + item[1] + ' (تلفظ: ' + item[2] + ')');
    const examples = formatList('✍️ بېلګې:', lesson.examples, (item, index) =>
      (index + 1) + '. ' + item);
    const dialogue = formatList('💬 لنډه مکالمه:', lesson.dialogue, (item) => item);
    const practice = formatList('📝 د نن ورځې تمرین:', lesson.exercises, (item, index) =>
      (index + 1) + '. ' + item[0]);
    return [
      '📚 *Maloomat AI – English Learning Class*',
      '📅 ورځ: ' + lesson.day + ' له ۳۰ څخه',
      '📌 *موضوع: ' + lesson.topic + '*',
      preview ? 'ℹ️ دا د کورس د پیل تر مخه لومړنی مخکینی درس دی.' : '',
      '',
      '🎯 موخه: ' + lesson.goal,
      '',
      vocab,
      '',
      '📘 تشریح:',
      lesson.grammar || '',
      '',
      examples,
      '',
      dialogue,
      '',
      practice,
      '',
      '🏠 کورنۍ دنده: ' + (lesson.homework || ''),
      '',
      '📨 د تمرین ځواب داسې واستوئ: 3 - Goodbye',
      'یوازې د پوښتنې شمېره او ځواب ولیکئ؛ د «ځواب:» لیکلو ته اړتیا نشته.',
      audioEnabled()
        ? '🎧 د انګلیسي کلمو، بېلګو او مکالمې غږیز تلفظ هم ورسره لېږل کېږي.'
        : '🔇 د غږیز تلفظ برخه اوس موقتي بنده ده؛ درس په لیکلي بڼه خپرېږي.',
      '🕗 د درس وخت: هره شپه ۸:۰۰، د افغانستان وخت',
    ].filter((line) => line !== '').join('\n');
  }

  function formatPractice(day) {
    const lesson = findLesson(day);
    if (!lesson) return 'د کورس ټول درسونه بشپړ شوي دي.';
    return [
      '📝 *د انګلیسي تمرین – ورځ ' + lesson.day + '*',
      'موضوع: ' + lesson.topic,
      'هرې پوښتنې ته جلا ځواب ورکړئ.',
      '',
      ...lesson.exercises.map((item, index) => (index + 1) + '. ' + item[0]),
      '',
      'یوازې د پوښتنې شمېره او ځواب ولیکئ. بېلګه: 3 - Goodbye',
      'د «ځواب:» لیکلو ته اړتیا نشته.',
    ].join('\n');
  }

  function formatQuiz(day) {
    const lesson = findLesson(day);
    if (!lesson) return 'د کورس ټول درسونه بشپړ شوي دي.';
    if (!lesson.quiz && !lesson.final) {
      const nextQuiz = course.lessons.find((item) => item.day > day && (item.quiz || item.final));
      return 'نن د اونۍ ازموینه نشته. عادي تمرین وکړئ.\nراتلونکې ازموینه: ' +
        (nextQuiz ? 'ورځ ' + nextQuiz.day + ' — ' + nextQuiz.topic : 'د کورس وروستۍ ازموینه.');
    }
    return [
      '🧪 *' + (lesson.final ? 'وروستۍ ازموینه' : 'د اونۍ ازموینه') + ' – ورځ ' + lesson.day + '*',
      'موضوع: ' + lesson.topic,
      'پوښتنې: ' + lesson.exercises.length,
      'د ځواب بڼه: 3 - Goodbye',
      '',
      ...lesson.exercises.map((item, index) => (index + 1) + '. ' + item[0]),
      '',
      lesson.final
        ? 'ټولې نمرې: ۵۰. وروستۍ لیکنیزه پوښتنه د ښوونکي کتنې ته اړتیا لري.'
        : 'ټولې نمرې: ۲۰. هره پوښتنه ۲ نمرې لري.',
    ].join('\n');
  }

  function formatReview(day) {
    if (day <= 1) return 'دا د کورس لومړۍ ورځ ده؛ تر اوسه پخوانی درس نشته. د «درس» امر وکاروئ.';
    const previous = findLesson(day - 1);
    if (!previous) return 'د تکرار لپاره پخوانی درس ونه موندل شو.';
    const vocab = (previous.vocab || []).slice(0, 5)
      .map((item, index) => (index + 1) + '. ' + item[0] + ' — ' + item[1]);
    const examples = (previous.examples || []).slice(0, 3);
    return [
      '🔁 *د تېر درس تکرار – ورځ ' + previous.day + '*',
      'موضوع: ' + previous.topic,
      '',
      '📖 مهمې کلمې:',
      ...vocab,
      '',
      '✍️ بېلګې:',
      ...examples,
      '',
      'د نوې موضوع لپاره «درس» ولیکئ.',
    ].join('\n');
  }

  function formatMistakesMessage(state, groupJid, participantKey, currentDay) { const userKey = String(participantKey || 'unknown-member').slice(0, 160); const groupProgress = state && state.progress && state.progress[groupJid]; const member = groupProgress && groupProgress[userKey]; const items = []; if (member && typeof member === 'object') { const days = Object.keys(member).map(Number).filter((d) => Number.isInteger(d) && d >= 1).sort((a, b) => b - a); for (const dayNum of days) { const dayProgress = member[String(dayNum)]; if (!dayProgress || typeof dayProgress !== 'object') continue; const lesson = findLesson(dayNum); const qNums = Object.keys(dayProgress).map(Number).filter((q) => Number.isInteger(q) && q >= 1).sort((a, b) => a - b); for (const qNum of qNums) { const entry = dayProgress[String(qNum)]; if (!entry || entry.correct) continue; const exercise = lesson && Array.isArray(lesson.exercises) ? lesson.exercises[qNum - 1] : null; const status = entry.pendingReview ? 'د ښوونکي بیاکتنې ته پاتې' : 'غلطه (' + (Number(entry.attempts) || 1) + ' هڅې)'; const hint = entry.pendingReview ? '' : (exercise && exercise[1] ? ' — سم ځواب: ' + exercise[1] : ''); items.push('• ورځ ' + dayNum + '، پوښتنه ' + qNum + ': ' + status + hint); } } } if (!items.length) { return '🎉 آفرین! تر اوسه مو هېڅ غلطه یا نه‌بشپړه شوې پوښتنه نه ده ثبت شوې.' + String.fromCharCode(10) + 'د نن ورځې د تمرین لپاره «تمرین» ولیکئ (ورځ ' + currentDay + ').'; } return ['📌 *ستاسې د غلطو او نه‌بشپړو شویو پوښتنو لېست*', '', ...items.slice(0, 25), '', 'د بیا هڅې لپاره یوازې د پوښتنې شمېره او سم ځواب ولیکئ (لکه: 3 - Goodbye).'].join(String.fromCharCode(10)); } function formatHelp() {
    return [
      '📚 *د انګلیسي کورس لارښود*',
      audioEnabled() ? 'درس — د نن ورځې بشپړ درس او غږیز تلفظ' : 'درس — د نن ورځې بشپړ لیکلی درس',
      'تمرین — د نن ورځې تمرینونه',
      'ازموینه — د اونۍ یا وروستۍ ازموینه',
      'تکرار — د تېر درس لنډ تکرار',
      '3 - Goodbye — د یوې پوښتنې ځواب',
      'مرسته — د همدې لارښود بیا ښودل',
      '',
      'یوازې د پوښتنې شمېره او ځواب ولیکئ؛ د «ځواب:» لیکلو ته اړتیا نشته.',
    ].join('\n');
  }

  function scoreAnswer(state, groupJid, participantKey, day, questionNumber, submitted) {
    const lesson = findLesson(day);
    if (!lesson) return { type: 'missing-lesson' };
    const index = questionNumber - 1;
    const exercise = lesson.exercises[index];
    if (!exercise) return { type: 'bad-question-number', count: lesson.exercises.length };
    if (lesson.final && questionNumber === 16) { const userKey = String(participantKey || 'unknown-member').slice(0, 160); const groupProgress = state.progress[groupJid] || (state.progress[groupJid] = {}); const member = groupProgress[userKey] || (groupProgress[userKey] = {}); const dayProgress = member[String(day)] || (member[String(day)] = {}); const key = String(questionNumber); const previous = dayProgress[key]; const maxPoints = Number(lesson.mark_plan && lesson.mark_plan[index]) || 6; dayProgress[key] = { attempts: Number(previous && previous.attempts || 0) + 1, correct: false, pendingReview: true, points: Number(previous && previous.points || 0), maxPoints, submissionText: String(submitted || '').slice(0, 1500), submittedAt: new Date().toISOString() };
      return {
        type: 'teacher-review',
        points: Number(lesson.mark_plan && lesson.mark_plan[index]) || 6,
      };
    }

    const accepted = answerVariants(exercise[1]);
    const correct = accepted.includes(normalizeAnswer(submitted));
    const userKey = String(participantKey || 'unknown-member').slice(0, 160);
    const groupProgress = state.progress[groupJid] || (state.progress[groupJid] = {});
    const member = groupProgress[userKey] || (groupProgress[userKey] = {});
    const dayProgress = member[String(day)] || (member[String(day)] = {});
    const key = String(questionNumber);
    const previous = dayProgress[key];
    const points = lesson.final
      ? Number(lesson.mark_plan && lesson.mark_plan[index]) || 0
      : lesson.quiz ? 2 : 1;

    if (!correct) {
      dayProgress[key] = {
        attempts: Number(previous && previous.attempts || 0) + 1,
        correct: Boolean(previous && previous.correct),
        points: Number(previous && previous.points || 0),
      };
      return { type: 'incorrect', correctAnswer: exercise[1], points: 0 };
    }

    if (previous && previous.correct) {
      dayProgress[key].attempts = Number(previous.attempts || 0) + 1;
      return { type: 'already-scored', points: 0, correctAnswer: exercise[1] };
    }

    dayProgress[key] = {
      attempts: Number(previous && previous.attempts || 0) + 1,
      correct: true,
      points,
      scoredAt: new Date().toISOString(),
    };
    return { type: 'correct', points, correctAnswer: exercise[1] };
  }

  function getGroupLeaderboard(groupJid, stateOverride = null) { const state = stateOverride || getState(); const groupProgress = state && state.progress && state.progress[groupJid]; if (!groupProgress || typeof groupProgress !== 'object') return []; const rows = []; for (const [userKey, memberDays] of Object.entries(groupProgress)) { if (!memberDays || typeof memberDays !== 'object') continue; let totalPoints = 0; let correctCount = 0; let pendingReviews = 0; for (const dayEntry of Object.values(memberDays)) { if (!dayEntry || typeof dayEntry !== 'object') continue; for (const item of Object.values(dayEntry)) { if (!item || typeof item !== 'object') continue; totalPoints += Number(item.points || 0); if (item.correct) correctCount += 1; if (item.pendingReview) pendingReviews += 1; } } rows.push({ userKey, totalPoints, correctCount, pendingReviews }); } rows.sort((a, b) => (b.totalPoints - a.totalPoints) || (b.correctCount - a.correctCount)); return rows; } function formatLeaderboardMessage(groupJid, title = '', stateOverride = null) { const rows = getGroupLeaderboard(groupJid, stateOverride); const heading = title || '🏆 د انګلیسي کورس د نمرو جدول'; if (!rows.length) return heading + '\n\nلا تر اوسه د هېڅ زده‌کوونکي نمره نه ده ثبت شوې.'; const lines = rows.slice(0, 15).map((row, index) => { const rank = index + 1; const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank + '.'; const shortName = String(row.userKey || 'زده‌کوونکی').split('@')[0].slice(0, 24); const pending = row.pendingReviews ? ' (لیکنه تر ارزونې لاندې)' : ''; return medal + ' ' + shortName + ' — ' + row.totalPoints + ' نمرې (' + row.correctCount + ' سم ځوابونه)' + pending; }); return heading + '\n\n' + lines.join('\n'); } async function handleCommand(socket, groupJid, text, context = {}) {
    const commandText = String(text || '').trim();
    if (!isCourseCommand(commandText)) return false;
    const config = getConfig();
    if (!config.groupJid || groupJid !== config.groupJid) return false;

    let state;
    try {
      state = getState();
    } catch (error) {
      await safeSend(socket, groupJid, {
        text: '⚠️ د انګلیسي کورس د معلوماتو د لوستلو ستونزه ده؛ د بوټ مدیر دې د حالت فایل وڅېړي.',
      });
      lastResult = 'state-read-error';
      return true;
    }

    maybeAdvanceCourse(state, getNow(), true); const activeCourse = syncActiveCourse(state); const today = getCurrentDay(state);
    if (today.day < 1) {
      await safeSend(socket, groupJid, {
        text: '⏳ لا نوی درس نه دی خپور شوی. نوی درس هر ماښام ۸:۰۰ بجې تر اتومات خپرېدو وروسته ښکاري؛ تر هغه مخکې نوی درس نه ښودل کېږي.',
      });
      return true;
    }
    if (today.day > totalDays) {
      await safeSend(socket, groupJid, {
        text: '🏁 د ۳۰ ورځو کورس پای ته رسېدلی دی. د نوې دورې د پیل لپاره د ګروپ له مدیر سره اړیکه ونیسئ.',
      });
      return true;
    }

    let response = '';
    if (commandText === 'درس') {
      response = formatLesson(today.day, today.preview);
    } else if (commandText === 'تمرین') {
      response = formatPractice(today.day);
    } else if (commandText === 'ازموینه') {
      response = formatQuiz(today.day);
    } else if (commandText === 'تکرار') {
      response = formatReview(today.day);
    } else if (/^(?:نمرې|نمري|scores|جدول|leaderboard)$/iu.test(commandText)) { response = formatLeaderboardMessage(groupJid, '', state); } else if (/^(?:غلطې|غلطي|mistakes)$/iu.test(commandText)) { response = formatMistakesMessage(state, groupJid, context.participantKey, today.day); } else if (commandText === 'مرسته') {
      response = formatHelp();
    } else {
      const parsedAnswer = parseAnswerSubmission(commandText);
      if (parsedAnswer) {
        const result = scoreAnswer(
          state,
          groupJid,
          context.participantKey,
          today.day,
          parsedAnswer.questionNumber,
          parsedAnswer.submitted
        );
        if (result.type === 'teacher-review') {
          response = '📝 ستاسې لیکنه ثبت شوه. دا ازاده لیکنیزه پوښتنه ده؛ د ' + result.points +
            ' نمرو وروستۍ ارزونه د ښوونکي له خوا کېږي، نو بوټ په خپله نمره نه ټاکي.';
        } else if (result.type === 'bad-question-number') {
          response = '⚠️ د پوښتنې شمېره له ۱ تر ' + result.count + ' پورې وټاکئ.';
        } else if (result.type === 'incorrect') {
          response = '❌ دا ځواب سم نه دی. سم ځواب: ' + result.correctAnswer +
            '\nبیا هڅه وکړئ؛ د سم ځواب لپاره نمره یو ځل ثبتېږي.';
        } else if (result.type === 'already-scored') {
          response = '✅ دا پوښتنه مخکې سمه حل شوې او نمره یې ثبت شوې ده؛ بیا نمره نه زیاتېږي.';
        } else if (result.type === 'correct') {
          response = '✅ ډېر ښه! ځواب مو سم دی.\n⭐ د دې پوښتنې نمرې: ' + result.points +
            '\nستاسې نمره د همدې ورځې لپاره یو ځل ثبت شوه.';
        } else {
          response = '⚠️ پوښتنه ونه موندل شوه؛ «تمرین» ولیکئ.';
        }
        writeState(statePath, state);
      }
    }

    const prefix = context.name ? '👤 ' + String(context.name).slice(0, 60) + '،\n\n' : '';
    const sent = await safeSend(socket, groupJid, { text: prefix + response });
    if (commandText === 'درس' && sent && audioEnabled()) {
      try {
        await sendLessonAudio(socket, groupJid, today.day);
      } catch (error) {
        lastAudioResult = 'send-failed';
        console.error('❌ د غوښتل شوي درس غږیز تلفظ ونه لېږل شو:', error.message || error);
        await safeSend(socket, groupJid, {
          text: '⚠️ لیکلی درس مو ترلاسه کړ، خو غږیز تلفظ اوس جوړ یا لېږل نه شو.',
        });
      }
    }
    return true;
  }

  async function tick(getSocket, now = new Date()) {
    const config = getConfig();
    if (config.configError) {
      lastResult = 'config-read-error';
      console.error('❌ د انګلیسي کورس تنظیماتي فایل ستونزه لري:', config.configError);
      return;
    }
    if (!config.enabled) {
      lastResult = 'disabled-by-config';
      return;
    }
    if (!config.groupJid) {
      lastResult = 'waiting-for-valid-course-group';
      return;
    }

    const local = getKabulTimeParts(now);
    try { const launchState = getState(); if (!launchState.repostedFixes || typeof launchState.repostedFixes !== 'object') launchState.repostedFixes = {}; if (!launchState.repostedFixes['student-tools-launch-2026-12-23']) { const launchSocket = typeof getSocket === 'function' ? getSocket() : null; if (launchSocket) { const launchText = ['🎉 *خبرتیا: د محصلینو او زده‌کوونکو نوې AI اسانتیاوې فعالې شوې!*', '', 'له نن څخه کولی شئ په ګروپ او شخصي چټ دواړو کې دا نوي کمانډونه وکاروئ:', '', '• *ژباړه:* — پښتو ↔ انګلیسي ژباړه، تلفظ او ۲ مثالونه (بېلګه: ژباړه: Knowledge is power)', '• *معنا:* — لغت، ډول، تلفظ، مترادفات او ۲ جملې (بېلګه: معنا: resilience)', '• *سمول:* — املايي او ګرامري سمون له تشریح سره (بېلګه: سمول: He go to school yesterday)', '• *لنډیز:* — د اوږد متن یا یادښت لنډیز (بېلګه: لنډیز: [خپل متن])', '• *کوئز:* — ۵ چهار‌جوابه پوښتنې له حل سره (بېلګه: کوئز: انګلیسي زمانې)', '• *پلان:* — د مطالعې یا ازموینې عملي مهالوېش (بېلګه: پلان: د کانکور ۳۰ ورځنی پلان)', '• *ساده کړه:* — د سختې موضوع ساده تشریح له مثال سره (بېلګه: ساده کړه: فوتوسنتېز)', '• *فلاش کارډ:* — ۵ چټک درسي کارتونه (بېلګه: فلاش کارډ: د کمپیوټر اساسات)', '• *انګېزه* — الهام بښونکې وینا، متل یا حکمت له لنډ درس سره', '• *غلطې* — ستاسې د غلطو او نه‌بشپړو شویو پوښتنو لېست', '• *نمرې* / *جدول* — ستاسې نمرې او د ګروپ د غوره زده‌کوونکو جدول', '• *اسانتیاوې* — د ټولو کمانډونو لنډ لارښود مېنو', '', 'په همدې پیغامونو کې خپلې پوښتنې او زده‌کړې لا اسانه کړئ! 📚✨'].join(String.fromCharCode(10)); const launchSent = await safeSend(launchSocket, config.groupJid, { text: launchText }); if (launchSent) { launchState.repostedFixes['student-tools-launch-2026-12-23'] = new Date().toISOString(); writeState(statePath, launchState); console.log('✅ د محصلینو د نوو اسانتیاوو یو ځلنی اعلان خپور شو.'); } } } } catch (launchError) { console.error('❌ د محصلینو د نوو اسانتیاوو اعلان ناکام شو:', launchError && launchError.message ? launchError.message : launchError); } try { const dailyState = getState(); if (!dailyState.repostedFixes || typeof dailyState.repostedFixes !== 'object') dailyState.repostedFixes = {}; if (!dailyState.repostedFixes['daily-services-launch-2026-12-23']) { const dailySocket = typeof getSocket === 'function' ? getSocket() : null; if (dailySocket) { const dailyText = ['📢 *خبرتیا: نوي ورځني، دیني او مدیریتي خدمات فعال شول!*', '', 'له نن څخه کولی شئ په ګروپ او شخصي چټ کې دا نوي کمانډونه وکاروئ:', '', '• *هوا:* [ولایت] — د اوسنۍ هوا، تودوخې، رطوبت او باد تازه راپور (بېلګه: هوا: کابل یا weather: Herat)', '• *لمونځ:* [ولایت] — د ۵ وختونو لمانځه او لمر خاته اوقات (بېلګه: لمونځ: کندهار یا prayer: Kabul)', '• *اسعار* / *ډالر* — د افغاني (AFN)، یورو (EUR)، کلدارې (PKR) او ایراني ریال (IRR) نړیوال رسمي نرخونه', '• *خبرونه* — د نن ورځې ۵ مهم خبرونه', '• *دعا* / *اذکار* — مسنونې دعاګانې او د سهار/ماښام اذکار په عربي او پښتو ژباړه', '• *آیت* / *حدیث* — د ورځې آیت یا حدیث له پښتو ژباړې او لنډ درس سره', '', 'هيله ده له دې نوو اسانتیاوو څخه ګټه واخلئ! 🌟'].join(String.fromCharCode(10)); const dailySent = await safeSend(dailySocket, config.groupJid, { text: dailyText }); if (dailySent) { dailyState.repostedFixes['daily-services-launch-2026-12-23'] = new Date().toISOString(); writeState(statePath, dailyState); console.log('✅ د نوو ورځنیو خدماتو یو ځلنی اعلان خپور شو.'); } } } } catch (dailyError) { console.error('❌ د نوو ورځنیو خدماتو اعلان ناکام شو:', dailyError && dailyError.message ? dailyError.message : dailyError); } const minuteOfDay = local.hour * 60 + local.minute;
    const delta = minuteOfDay - (20 * 60);
    if (delta < 0 || delta >= SLOT_GRACE_MINUTES) {
      lastResult = 'waiting-for-20-00-slot';
      return;
    }

    let state;
    try {
      state = getState();
    } catch (error) {
      lastResult = 'state-read-error';
      console.error('❌ د انګلیسي کورس حالت ولوستل نه شو:', error.message);
      return;
    }

    maybeAdvanceCourse(state, now, true); const activeCourse = syncActiveCourse(state); if (state.lastCourseCompletedDate && local.dateKey <= state.lastCourseCompletedDate) { lastResult = 'waiting-for-next-course-day'; return; } const slotId = local.dateKey + '@20:00';
    if (state.activeCourseIndex === 1 && (getCurrentDay(state, now).day === 1 || Object.values(state.posts || {}).some((p) => p && p.status === 'sent' && Number(p.day) === 1)) && !(state.repostedFixes && state.repostedFixes['a2-day1-fix-2026-12-23'])) { const repostSocket = typeof getSocket === 'function' ? getSocket() : null; if (!repostSocket) { lastResult = 'waiting-for-whatsapp-connection'; return; } const apologyText = '🙏 بښنه غواړو!' + String.fromCharCode(10) + 'د یوې تخنیکي ستونزې له امله د نن ورځې (ورځ ۱) لومړی پوسټ کې ځینې لغتونه او تمرینونه سم نه وو ښودل شوي (undefined). ستونزه اوس په بشپړه توګه حل شوې ده؛ مهرباني وکړئ لاندې سم شوی درس تعقیب کړئ:'; try { await safeSend(repostSocket, config.groupJid, { text: apologyText }); await safeSend(repostSocket, config.groupJid, { text: formatLesson(1) }); if (audioEnabled()) { try { await sendLessonAudio(repostSocket, config.groupJid, 1); } catch (audioError) { console.error('❌ د سم شوي درس غږیز تلفظ ونه لېږل شو:', audioError.message || audioError); } } if (!state.repostedFixes || typeof state.repostedFixes !== 'object') state.repostedFixes = {}; state.repostedFixes['a2-day1-fix-2026-12-23'] = new Date().toISOString(); writeState(statePath, state); lastResult = 'reposted-a2-day1-fix'; } catch (repostError) { console.error('❌ د سم شوي درس بیا لېږل ناکام شول:', repostError.message || repostError); } return; } const existing = state.posts[slotId];
    if (existing && ['sent', 'sending', 'uncertain'].includes(existing.status)) {
      lastResult = existing.status === 'sent' ? 'already-sent-today' : 'slot-already-attempted';
      return;
    }

    const socket = typeof getSocket === 'function' ? getSocket() : null;
    if (!socket) {
      lastResult = 'waiting-for-whatsapp-connection';
      return;
    }

    const configuredStart = String(
      state.startDate || getEnv().ENGLISH_COURSE_START_DATE || ''
    ).trim();
    if (isValidDateKey(configuredStart) && local.dateKey < configuredStart) {
      lastResult = 'waiting-for-course-start-date';
      return;
    }
    if (!state.startDate) {
      state.startDate = isValidDateKey(configuredStart) ? configuredStart : local.dateKey;
    }

    // د درس شمېر د بریالیو خپرونو پر بنسټ لوړېږي، نه یوازې د تقویم د ورځې پر بدلېدو.
    const latestPublished = getLatestPublishedPost(state, local);
    const day = latestPublished ? latestPublished.day + 1 : 1;
    if (day > totalDays) {
      lastResult = 'course-completed';
      return;
    }
    if (day < 1) {
      lastResult = 'waiting-for-course-start-date';
      return;
    }

    state.posts[slotId] = {
      status: 'sending',
      day,
      startedAt: new Date().toISOString(),
      group: config.groupJid,
    };
    try {
      writeState(statePath, state);
    } catch (error) {
      lastResult = 'state-write-error';
      console.error('❌ د انګلیسي درس د لېږلو حالت خوندي نه شو؛ پیغام نه لېږل کېږي:', error.message);
      return;
    }

    try {
      if (state.pendingCourseStartNotice && day === 1 && !activeCourse.isExplicitOverride) { const startNoticeText = ['🎉 *د انګلیسي کورس نوی پړاو پیل شو!*', '',

'پخوانی کورس (Level 1: Beginner / A1) په بریالیتوب سره بشپړ شو.',
'له نن څخه به د *' + activeCourse.levelLabel + '* کورس له لومړۍ ورځې (Day 1) پیل شي. بریالي اوسئ!'].join(String.fromCharCode(10)); const noticeSent = await safeSend(socket, config.groupJid, { text: startNoticeText }); if (noticeSent) { state.pendingCourseStartNotice = false; writeState(statePath, state); } } const response = await safeSend(socket, config.groupJid, { text: formatLesson(day, false) });
      if (!response) throw new Error('د WhatsApp لېږلو تایید ترلاسه نه شو.');

      // د متن خپرېدل لومړی ثبتېږي؛ د غږ ستونزه د درس خپرېدل نه لغوه کوي.
      state.posts[slotId].status = 'sent';
      state.posts[slotId].sentAt = new Date().toISOString();
      state.posts[slotId].audioStatus = audioEnabled() ? 'pending' : 'disabled';
      writeState(statePath, state);
      let audioFailed = false;

      try {
        const audioResult = await sendLessonAudio(socket, config.groupJid, day);
        state.posts[slotId].audioStatus = audioResult.status;
        state.posts[slotId].audioParts = audioResult.parts;
        if (audioResult.status === 'sent') {
          state.posts[slotId].audioSentAt = new Date().toISOString();
        }
      } catch (audioError) {
        state.posts[slotId].audioStatus = 'failed';
        state.posts[slotId].audioError = String(
          audioError && audioError.message ? audioError.message : audioError
        ).slice(0, 250);
        lastAudioResult = 'send-failed';
        audioFailed = true;
        console.error('❌ د انګلیسي درس غږیز تلفظ ونه لېږل شو:', audioError.message || audioError);
      }

      writeState(statePath, state);
      if ([7, 14, 21, 28].includes(day) || day === totalDays) { if (!state.announcedLeaderboards || typeof state.announcedLeaderboards !== 'object') state.announcedLeaderboards = {}; const announceKey = config.groupJid + ':day-' + day; if (!state.announcedLeaderboards[announceKey]) { const lbTitle = day === totalDays ? '🏆 د کورس د پای وروستی د نمرو جدول (ورځ ' + day + ')' : '🏆 د ' + Math.ceil(day / 7) + 'مې اونۍ د ازموینې د نمرو جدول (ورځ ' + day + ')'; const lbText = formatLeaderboardMessage(config.groupJid, lbTitle, state); try { const lbSent = await safeSend(socket, config.groupJid, { text: lbText }); if (lbSent) { state.announcedLeaderboards[announceKey] = { day, announcedAt: new Date().toISOString() }; writeState(statePath, state); if (day === totalDays) { maybeAdvanceCourse(state, now, true); } } } catch (lbError) { console.error('❌ د نمرو جدول اعلان ناکام شو:', lbError.message || lbError); } } } lastResult = audioFailed ? 'sent-with-audio-error' : 'sent';
      console.log('✅ د انګلیسي کورس درس خپور شو:', slotId, 'ورځ=' + day);
    } catch (error) {
      state.posts[slotId].status = 'failed';
      state.posts[slotId].error = String(error && error.message ? error.message : error).slice(0, 250);
      try { writeState(statePath, state); } catch (saveError) {
        console.error('❌ د انګلیسي کورس د ناکام لېږلو حالت خوندي نه شو:', saveError.message);
      }
      lastResult = 'send-failed';
      console.error('❌ د انګلیسي درس خپرول ناکام شول:', error.message || error);
    }
  }

  function getStatus(now = getNow()) {
    const config = getConfig();
    let state = defaultState();
    try { state = getState(); } catch {}
    maybeAdvanceCourse(state, now, true); const activeCourse = syncActiveCourse(state); const current = getCurrentDay(state, now);
    return {
      enabled: config.enabled,
      timeZone: TIME_ZONE,
      schedule: '20:00',
      targetConfigured: Boolean(config.groupJid),
      targetCount: config.groupJid ? 1 : 0,
      started: current.day > 0,
      startDate: state.startDate,
      currentDay: current.day, activeCourseIndex: activeCourse.courseIndex, courseFile: activeCourse.courseFile, courseLevel: activeCourse.levelLabel, totalDays: activeCourse.totalDays, courseHistoryCount: Array.isArray(state.courseHistory) ? state.courseHistory.length : 0,
      audioEnabled: audioEnabled(),
      audioProvider: 'Microsoft Edge TTS (English + Afghan Pashto)',
      audioVoice: String(getEnv().ENGLISH_COURSE_TTS_VOICE || 'en-US-GuyNeural'),
      audioRate: String(getEnv().ENGLISH_COURSE_TTS_RATE || '-5%'),
      pashtoAudioVoice: String(getEnv().PASHTO_COURSE_TTS_VOICE || 'ps-AF-GulNawazNeural'),
      pashtoAudioRate: String(getEnv().PASHTO_COURSE_TTS_RATE || '-5%'),
      lastAudioResult,
      running: Boolean(timer),
      lastTickAt,
      lastResult,
    };
  }

  function start(getSocket) {
    if (timer) return getStatus();
    if (typeof getSocket !== 'function') throw new TypeError('getSocket باید function وي.');
    lastResult = getConfig().enabled ? 'scheduler-started' : 'disabled-by-config';
    const runTick = async () => {
      if (ticking) return;
      ticking = true;
      lastTickAt = new Date().toISOString();
      try {
        await tick(getSocket, new Date());
      } catch (error) {
        lastResult = 'unexpected-error';
        console.error('❌ د انګلیسي کورس مهال‌وېش کې ستونزه:', error && error.stack ? error.stack : error);
      } finally {
        ticking = false;
      }
    };
    timer = setInterval(runTick, CHECK_INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
    runTick().catch(() => {});
    console.log('🗓️ د انګلیسي کورس مهال‌وېش:', JSON.stringify(getStatus()));
    return getStatus();
  }

  return {
    handleCommand,
    tick,
    start,
    getStatus,
    formatLesson,
    formatPractice,
    formatQuiz,
    formatReview,
    getLatestPublishedPost, getGroupLeaderboard, formatLeaderboardMessage,
  };
}

module.exports = {
  TIME_ZONE,
  getKabulTimeParts,
  dayNumberFromStart,
  normalizeAnswer,
  answerVariants,
  isCourseCommand,
  readTargetConfig,
  createEnglishCourseService,
};
