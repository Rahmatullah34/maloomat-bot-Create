'use strict';

const { runtimeConfig, readOpenRouterApiKey } = require('./runtime-config');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

function formatStudentToolsMenu() {
  return [
    '🎓 *د محصلینو او زده‌کوونکو نوې اسانتیاوې*',
    '',
    'لاندې کمانډونه په ګروپ او شخصي چټ دواړو کې کار کولی شئ:',
    '',
    '1. *ژباړه:* یا *translate:*',
    '   د پښتو ↔ انګلیسي دقیقه ژباړه، تلفظ او ۲ مثالونه.',
    '   بېلګه: ژباړه: Knowledge is power',
    '',
    '2. *معنا:* / *لغت:* / *dict:*',
    '   قاموس: د کلمې ډول، پښتو معنا، تلفظ، مترادفات او ۲ جملې.',
    '   بېلګه: معنا: resilience',
    '',
    '3. *سمول:* / *ګرامر:* / *grammar:*',
    '   د انګلیسي یا پښتو متن املايي او ګرامري سمون او لنډه تشریح.',
    '   بېلګه: سمول: He go to school yesterday',
    '',
    '4. *لنډیز:* / *خلاصه:* / *summary:*',
    '   د اوږد متن یا درسي یادښت لنډیز په مهمو ټکو کې.',
    '   بېلګه: لنډیز: [خپل متن دلته ولیکئ]',
    '',
    '5. *کوئز:* / *quiz:*',
    '   پر غوښتل شوې موضوع ۵ چهار‌جوابه (A/B/C/D) پوښتنې له حل سره.',
    '   بېلګه: کوئز: انګلیسي زمانې',
    '',
    '6. *پلان:* / *study:*',
    '   د ازموینې یا مطالعې عملي مهالوېش او ګام په ګام پلان.',
    '   بېلګه: پلان: د کانکور لپاره ۳۰ ورځنی مهالوېش',
    '',
    '7. *ساده کړه:* / *explain:*',
    '   د یوې سختې موضوع خورا ساده تشریح له ورځني مثال سره.',
    '   بېلګه: ساده کړه: فوتوسنتېز څنګه کېږي',
    '',
    '8. *فلاش کارډ:* / *flashcard:*',
    '   ۵ چټک درسي کارتونه (پوښتنه ↔ ځواب) د یادولو لپاره.',
    '   بېلګه: فلاش کارډ: د کمپیوټر اساسات',
    '',
    '9. *انګېزه* / *حکمت* / *متل*',
    '   یوه الهام بښونکې وینا، پښتو متل یا علمي حکمت له لنډ درس سره.',
    '',
    '10. *اسانتیاوې* / *tools* / *زده‌کړه*',
    '    د همدې ټولو کمانډونو لنډ لارښود مېنو.',
  ].join('\n');
}

const TOOL_RULES = [
  {
    key: 'translate',
    regex: /^(?:ژباړه|translate)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ د ژباړې لپاره متن ولیکئ.\nبېلګه: ژباړه: Education changes the world',
    systemPrompt: [
      'ته یو دقیق پښتو ↔ انګلیسي ژباړن یې.',
      'ځواب تل په ساده، پاکه پښتو او منظم فارمېټ ولیکه:',
      '۱) دقیقه ژباړه (که متن انګلیسي وي پښتو ته یې وژباړه، که پښتو وي انګلیسي ته یې وژباړه).',
      '۲) اسانه تلفظ (په پښتو/لاتین حروفو).',
      '۳) ۲ عملي مثالونه له ژباړې سره.',
    ].join('\n'),
  },
  {
    key: 'dict',
    regex: /^(?:معنا|لغت|dict)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ یو لغت یا کلمه ولیکئ.\nبېلګه: معنا: persistence',
    systemPrompt: [
      'ته یو مسلکي پښتو-انګلیسي قاموس یې.',
      'د راکړل شوې کلمې لپاره په ساده پښتو او منظم فارمېټ دا ټکي ورکړه:',
      '۱) د کلمې ډول (اسم، فعل، صفت، قید...).',
      '۲) دقیقه پښتو معنا.',
      '۳) اسانه تلفظ.',
      '۴) مترادفات (Synonyms).',
      '۵) ۲ واضح جملې له پښتو ژباړې سره.',
    ].join('\n'),
  },
  {
    key: 'grammar',
    regex: /^(?:سمول|ګرامر|grammar)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ د سمولو لپاره انګلیسي یا پښتو متن ولیکئ.\nبېلګه: سمول: She don\'t like coffee',
    systemPrompt: [
      'ته یو تکړه د انګلیسي او پښتو ژبې د املا او ګرامر ښوونکی یې.',
      'راکړل شوی متن وڅېړه او په پاک فارمېټ ولیکه:',
      '۱) سم شوی متن.',
      '۲) مهم بدلونونه او غلطۍ.',
      '۳) لنډه او اسانه پښتو تشریح چې ولې سمونه وشوه.',
    ].join('\n'),
  },
  {
    key: 'summary',
    regex: /^(?:لنډیز|خلاصه|summary)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ هغه متن یا درسي یادښت ولیکئ چې غواړئ لنډ شي.\nبېلګه: لنډیز: [ستاسې متن]',
    systemPrompt: [
      'ته یو ماهر درسي لنډیزکوونکی یې.',
      'راکړل شوی متن په ساده پښتو کې په مهمو ټکو (Bullet Points) کې لنډ کړه، او په پای کې د ۱ کرښې کلیدي نتیجه ولیکه.',
    ].join('\n'),
  },
  {
    key: 'quiz',
    regex: /^(?:کوئز|quiz)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ د کوئز موضوع ولیکئ.\nبېلګه: کوئز: انګلیسي ګرامر یا کمپیوټر',
    systemPrompt: [
      'ته یو تجربه‌کار ښوونکی یې.',
      'د غوښتل شوې موضوع (انګلیسي، ساینس، کمپیوټر، ریاضي، کانکور یا هره بله موضوع) په اړه دقیقاً ۵ چهار‌جوابه (A/B/C/D) پوښتنې په ساده پښتو جوړې کړه.',
      'په پای کې د "سم ځوابونه او لنډ حل" تر سرلیک لاندې د پنځو پوښتنو سم ځوابونه له لنډې تشریح سره ورکړه.',
    ].join('\n'),
  },
  {
    key: 'study',
    regex: /^(?:پلان|study)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ د ازموینې یا مطالعې موضوع او موده ولیکئ.\nبېلګه: پلان: د ریاضي ازموینې لپاره ۷ ورځنی پلان',
    systemPrompt: [
      'ته یو د زده‌کړو او ازموینې د چمتووالي مشاور یې.',
      'د کارونکي د غوښتنې له مخې په ساده پښتو یو عملي مهالوېش او ګام په ګام د مطالعې پلان جوړ کړه چې ورځني هدفونه، د دمې وخت او د تکرار طریقه پکې شامله وي.',
    ].join('\n'),
  },
  {
    key: 'explain',
    regex: /^(?:ساده\s*کړه|explain)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ هغه موضوع ولیکئ چې غواړئ ساده تشریح شي.\nبېلګه: ساده کړه: جاذبه څه شی ده',
    systemPrompt: [
      'ته یو مهربان او خورا واضح ښوونکی یې.',
      'راکړل شوې سخته موضوع په داسې ساده پښتو تشریح کړه چې یو نوی زده‌کوونکی پرې سمدستي پوه شي.',
      'ضرور یو اسانه ورځنی مثال او لنډه پایله ورکړه.',
    ].join('\n'),
  },
  {
    key: 'flashcard',
    regex: /^(?:فلاش\s*کارډ|flashcard)\s*[:：]\s*([\s\S]*)$/iu,
    requiresInput: true,
    emptyReply: '⚠️ مهرباني وکړئ د فلاش کارډونو موضوع ولیکئ.\nبېلګه: فلاش کارډ: د بیولوژي حجره',
    systemPrompt: [
      'ته د چټکې زده‌کړې لارښود یې.',
      'پر غوښتل شوې موضوع دقیقاً ۵ لنډ او اغېزناک فلاش کارډونه په دې فارمېټ جوړ کړه:',
      'کارت ۱:',
      'پوښتنه: ...',
      'ځواب: ...',
      'ژبه باید ساده، پاکه پښتو وي.',
    ].join('\n'),
  },
  {
    key: 'motivation',
    regex: /^(?:انګېزه|انګيزه|حکمت|متل)$/iu,
    requiresInput: false,
    userPrompt: 'یوه الهام بښونکې وینا، پښتو متل یا علمي حکمت په ساده پښتو ولیکه، او ورسره یو لنډ عملي درس (۲ تر ۳ کرښې) ورکړه.',
    systemPrompt: 'ته یو فرهنګي او علمي لارښود یې. ځواب تل په پاکه، ساده او زړه راښکونکې پښتو ولیکه.',
  },
];

const MENU_REGEX = /^(?:اسانتیاوې|اسانتياوې|tools|زده[\u200c\s]?کړه)$/iu;

function parseStudentToolCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (MENU_REGEX.test(raw)) {
    return { key: 'menu', input: '' };
  }
  for (const rule of TOOL_RULES) {
    const match = raw.match(rule.regex);
    if (match) {
      return {
        key: rule.key,
        rule,
        input: match[1] ? String(match[1]).trim() : '',
      };
    }
  }
  return null;
}

function isStudentToolCommand(text) {
  return Boolean(parseStudentToolCommand(text));
}

async function callOpenRouter(systemPrompt, userPrompt) {
  const apiKey = String(
    (runtimeConfig && runtimeConfig.ai && runtimeConfig.ai.apiKey) ||
    (typeof readOpenRouterApiKey === 'function' ? readOpenRouterApiKey() : '') ||
    process.env.OPENROUTER_API_KEY ||
    ''
  ).trim();

  if (!apiKey) {
    throw new Error('د OpenRouter API کیلي ونه موندل شوه.');
  }

  const model = String(
    (runtimeConfig && runtimeConfig.ai && runtimeConfig.ai.model) ||
    process.env.OPENROUTER_MODEL ||
    'openai/gpt-6-luna'
  ).trim();

  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/Rahmatullah34/maloomat-bot-Create',
      'X-Title': 'Maloomat AI Student Tools',
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 1800,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error('OpenRouter HTTP ' + response.status + (errText ? ': ' + errText.slice(0, 180) : ''));
  }

  const data = await response.json();
  const content = data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    typeof data.choices[0].message.content === 'string'
    ? data.choices[0].message.content.trim()
    : '';

  if (!content) {
    throw new Error('د AI له خوا تش ځواب راغی.');
  }
  return content;
}

async function handleStudentToolCommand({ text, senderName, sendText }) {
  const parsed = parseStudentToolCommand(text);
  if (!parsed) return false;
  if (typeof sendText !== 'function') return false;

  const prefix = senderName ? '👤 ' + String(senderName).trim().slice(0, 60) + '،\n\n' : '';

  if (parsed.key === 'menu') {
    await sendText(prefix + formatStudentToolsMenu());
    return true;
  }

  const rule = parsed.rule;
  if (rule.requiresInput && !parsed.input) {
    await sendText(prefix + rule.emptyReply);
    return true;
  }

  const prompt = rule.requiresInput ? parsed.input : rule.userPrompt;
  try {
    const answer = await callOpenRouter(rule.systemPrompt, prompt);
    await sendText(prefix + answer);
  } catch (error) {
    console.error('❌ د محصلینو اسانتیا کې تېروتنه (' + rule.key + '):', error && error.message ? error.message : error);
    await sendText(
      prefix +
      '⚠️ بښنه غواړو، دا مهال د AI له خدمتونو سره اړیکه ونه شوه.\n' +
      'مهرباني وکړئ لږ وروسته بیا هڅه وکړئ.'
    );
  }
  return true;
}

module.exports = {
  parseStudentToolCommand,
  isStudentToolCommand,
  formatStudentToolsMenu,
  handleStudentToolCommand,
};
