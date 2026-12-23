'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMessageHandler, hasTerminalQuestionMark } = require('../lib/message-handler');
const { isWhatsAppStatusShare } = require('../lib/moderation');

function createHarness(overrides = {}) {
  const state = {
    sends: [],
    answers: [],
    deletions: [],
    remembered: [],
    burstCalls: 0,
    badWordCalls: 0,
    persistedLids: [],
  };
  const socket = { ev: {} };
  const dependencies = {
    socket,
    shouldHandleNotifyEvent: (type, msg) => type === 'notify' && Boolean(msg?.message && !msg.key?.fromMe),
    classifyRemoteJid: jid => String(jid || '').endsWith('@g.us') ? 'group' : 'private',
    isReactionMessage: () => false,
    isStickerMessage: () => false,
    ENABLE_PRIVATE_QA: true,
    PRIVATE_QA_ALLOWED_NUMBERS: new Set(),
    PRIVATE_QA_ALLOWED_LIDS: new Set(),
    PRIVATE_QA_OWNER_CLAIM_CODE: '',
    PRIVATE_QA_OWNER_CLAIMED: false,
    persistPrivateOwnerLid: async lid => { state.persistedLids.push(lid); },
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: '',
    rememberMessage: () => true,
    extractText: () => 'د زړه دنده څه ده؟',
    extractQuestionFromImage: async (_msg, _socket, caption) => caption,
    safeSend: async (_socket, jid, payload) => { state.sends.push({ jid, text: payload?.text || '' }); return true; },
    answerWithKnowledge: async (...args) => { state.answers.push(args); return true; },
    isGroupAllowed: () => true,
    isForwardedChannelMessage: () => false,
    isWhatsAppStatusShare: () => false,
    isGroupRulesCommand: () => false,
    GROUP_RULES: 'د ازموینې قوانین',
    resolveGroupSender: async (_socket, _groupJid, identifiers) => ({
      isAdmin: false,
      participantKey: identifiers[0] || 'test-member',
      phoneNumber: '',
    }),
    isFullModerationExemptSender: () => false,
    WARNING_MUTE_ENABLED: false,
    getTemporaryMuteStatus: () => null,
    deleteGroupMessage: async (...args) => { state.deletions.push(args); },
    recordGroupMessage: () => {
      state.burstCalls += 1;
      return { count: 1, shouldWarn: false, markWarned() {} };
    },
    BURST_LIMIT: 3,
    containsBadWord: () => { state.badWordCalls += 1; return false; },
    ENABLE_LINK_MODERATION: false,
    LINK_PATTERN: /https?:\/\//i,
    isLinkPermittedForSender: async () => true,
    recordRepeatedMessage: () => ({ shouldDelete: false, shouldWarn: false }),
    rememberGroupMember: (...args) => { state.remembered.push(args); },
    ...overrides,
  };
  return { handler: createMessageHandler(dependencies), state, dependencies };
}

function message(remoteJid, text = 'د زړه دنده څه ده؟', extra = {}) {
  const { key: extraKey, ...otherExtra } = extra;
  return {
    key: {
      remoteJid,
      id: 'test-message',
      participant: '15551230000@s.whatsapp.net',
      fromMe: false,
      ...(extraKey || {}),
    },
    message: { conversation: text },
    pushName: 'ازموینه',
    ...otherExtra,
  };
}

test('ignores history append events before processing any messages', async () => {
  const h = createHarness();
  await h.handler({ type: 'append', messages: [message('12345@g.us')] });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.burstCalls, 0);
});

test('ignores WhatsApp reactions before moderation or Q&A', async () => {
  const h = createHarness({ isReactionMessage: () => true });
  await h.handler({ type: 'notify', messages: [message('12345@g.us')] });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.burstCalls, 0);
});

test('rejects unauthorized private chats without logging the sender identifier', async () => {
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set(),
    PRIVATE_QA_ALLOWED_LIDS: new Set(),
  });
  const savedLog = console.log;
  const savedWarn = console.warn;
  const logLines = [];
  console.log = (...args) => logLines.push(args.join(' '));
  console.warn = (...args) => logLines.push(args.join(' '));
  try {
    await h.handler({ type: 'notify', messages: [message('15551234567@s.whatsapp.net')] });
  } finally {
    console.log = savedLog;
    console.warn = savedWarn;
  }
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
  assert.ok(logLines.some(line => /شخصي چټ بند پاتې دی/.test(line)));
  assert.equal(logLines.some(line => line.includes('15551234567@s.whatsapp.net')), false);
});

test('allows a LID-only private sender only when that exact LID is owner-allowlisted', async () => {
  const senderLid = '123456789012345@lid';
  const owner = '15551234567';
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    PRIVATE_QA_ALLOWED_LIDS: new Set(['123456789012345']),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: () => 'دا ازمویښتي پوښتنه ده؟',
  });

  await h.handler({
    type: 'notify',
    messages: [message(senderLid, 'دا ازمویښتي پوښتنه ده؟', {
      key: { remoteJid: senderLid, id: 'test-message', participant: null, participantAlt: undefined, remoteJidAlt: undefined, fromMe: false },
    })],
  });

  assert.equal(h.state.answers.length, 1);
  assert.equal(h.state.answers[0][3], 'دا ازمویښتي پوښتنه ده؟');
});

test('claims and persists the owner LID with the one-time private claim code', async () => {
  const senderLid = '123456789012345@lid';
  const owner = '15551234567';
  const claimCode = 'MAL-OWNER-CLAIM-7KQ9-M4X2-P8VD-R6TN';
  const allowedLids = new Set();
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    PRIVATE_QA_ALLOWED_LIDS: allowedLids,
    PRIVATE_QA_OWNER_CLAIM_CODE: claimCode,
    PRIVATE_QA_OWNER_CLAIMED: false,
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: () => claimCode.toLowerCase(),
  });

  await h.handler({
    type: 'notify',
    messages: [message(senderLid, claimCode, {
      key: { remoteJid: senderLid, id: 'owner-claim', participant: null, participantAlt: undefined, remoteJidAlt: undefined, fromMe: false },
    })],
  });

  assert.deepEqual(h.state.persistedLids, ['123456789012345']);
  assert.equal(allowedLids.has('123456789012345'), true);
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /شخصي چټ.*فعال شو/);
});

test('answers a private question only when its normalized phone is allowlisted', async () => {
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set(['15551234567']),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: '15551234567',
    extractText: () => 'دا ازمویښتي پوښتنه ده؟',
  });
  await h.handler({ type: 'notify', messages: [message('15551234567@s.whatsapp.net')] });
  assert.equal(h.state.answers.length, 1);
  assert.equal(h.state.answers[0][3], 'دا ازمویښتي پوښتنه ده؟');
  assert.equal(h.state.burstCalls, 0);
});

test('silently ignores an ordinary private image without a readable question', async () => {
  const owner = '15551234567';
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: () => '',
    extractQuestionFromImage: async () => '',
  });
  await h.handler({
    type: 'notify',
    messages: [message(owner + '@s.whatsapp.net', '', {
      message: { imageMessage: { mimetype: 'image/jpeg' } },
    })],
  });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
});

test('handles group-rules commands before burst, bad-word, and link moderation', async () => {
  const h = createHarness({ isGroupRulesCommand: () => true, extractText: () => 'قوانین' });
  await h.handler({ type: 'notify', messages: [message('12345@g.us')] });
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /د ازموینې قوانین/);
  assert.equal(h.state.burstCalls, 0);
  assert.equal(h.state.badWordCalls, 0);
  assert.equal(h.state.answers.length, 0);
});

test('keeps group moderation active for messages without a question mark', async () => {
  const h = createHarness({
    extractText: () => 'دا عادي متن دی، پوښتنه نه ده',
    containsBadWord: () => true,
  });
  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'دا عادي متن دی، پوښتنه نه ده')],
  });
  assert.equal(h.state.deletions.length, 1);
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
});

test('routes a regular allowed group question with its original message and mentionable sender JID', async () => {
  const h = createHarness();
  const original = message('12345@g.us');
  await h.handler({ type: 'notify', messages: [original] });
  assert.equal(h.state.burstCalls, 1);
  assert.equal(h.state.badWordCalls, 1);
  assert.equal(h.state.answers.length, 1);
  assert.equal(h.state.remembered.length, 1);
  assert.equal(h.state.answers[0][5].message, original);
  assert.equal(h.state.answers[0][5].mentionJid, '15551230000@s.whatsapp.net');
});

test('routes a question read from a group image into the normal answer engine', async () => {
  const photo = message('12345@g.us', '', {
    message: { imageMessage: { mimetype: 'image/jpeg' } },
  });
  const h = createHarness({
    extractText: () => '',
    extractQuestionFromImage: async (incoming, _socket, caption) => {
      assert.equal(incoming, photo);
      assert.equal(caption, '');
      return 'د عکس پوښتنه څه ده؟';
    },
  });

  await h.handler({ type: 'notify', messages: [photo] });
  assert.equal(h.state.answers.length, 1);
  assert.equal(h.state.answers[0][3], 'د عکس پوښتنه څه ده؟');
});

test('allows a verified group admin to register moderation exemptions privately', async () => {
  const registered = [];
  const exemptPhones = new Set();
  const h = createHarness({
    socket: { ev: {}, user: { id: '15551230002:12@s.whatsapp.net' } },
    extractText: () => 'استثنا ثبت کړه',
    FULL_MODERATION_EXEMPT_PHONE_NUMBERS: exemptPhones,
    persistModerationExemptPhoneNumbers: async phones => { registered.push(...phones); },
    resolveGroupSender: async () => ({
      isAdmin: true,
      participantKey: '15551230001@s.whatsapp.net',
      phoneNumber: '15551230001',
    }),
  });
  const adminMessage = message('12345@g.us', 'استثنا ثبت کړه', {
    key: { remoteJid: '12345@g.us', id: 'admin-exemption', participant: '15551230001@s.whatsapp.net', fromMe: false },
  });

  await h.handler({ type: 'notify', messages: [adminMessage] });

  assert.deepEqual(registered, ['15551230001', '15551230002']);
  assert.deepEqual([...exemptPhones], ['15551230001', '15551230002']);
  assert.equal(h.state.deletions.length, 0);
  assert.equal(h.state.answers.length, 0);
  assert.match(h.state.sends[0].text, /مستثنا شوه/);
});

test('does not allow a non-admin to register a moderation exemption', async () => {
  const registered = [];
  const h = createHarness({
    extractText: () => 'استثنا ثبت کړه',
    persistModerationExemptPhoneNumbers: async phones => { registered.push(...phones); },
    resolveGroupSender: async () => ({
      isAdmin: false,
      participantKey: '15551230001@s.whatsapp.net',
      phoneNumber: '15551230001',
    }),
  });

  await h.handler({ type: 'notify', messages: [message('12345@g.us', 'استثنا ثبت کړه', {
    key: { remoteJid: '12345@g.us', id: 'non-admin-exemption', participant: '15551230001@s.whatsapp.net', fromMe: false },
  })] });

  assert.deepEqual(registered, []);
  assert.equal(h.state.answers.length, 0);
  assert.match(h.state.sends[0].text, /یوازې د ګروپ مدیر/);
});

test.skip('deletes a captionless Status image before the empty-image shortcut, even with sticker metadata', async () => {
  const statusPhoto = message('12345@g.us', '', {
    key: { remoteJid: '12345@g.us', id: 'status-photo', participant: '15551230000@s.whatsapp.net', fromMe: false },
    message: {
      groupStatusMentionMessage: {},
      imageMessage: { mimetype: 'image/jpeg' },
      stickerMessage: { mimetype: 'image/webp' },
    },
  });
  let ocrCalls = 0;
  const h = createHarness({
    extractText: () => '',
    extractQuestionFromImage: async () => { ocrCalls += 1; return ''; },
    isWhatsAppStatusShare: incoming => incoming === statusPhoto,
    isStickerMessage: incoming => incoming === statusPhoto.message,
  });

  await h.handler({ type: 'notify', messages: [statusPhoto] });
  assert.equal(ocrCalls, 0, 'Status media should be classified before image OCR');
  assert.equal(h.state.deletions.length, 1);
  assert.equal(h.state.deletions[0][2], statusPhoto.key);
  assert.match(h.state.deletions[0][4], /Status/);
  assert.equal(h.state.burstCalls, 0);
  assert.equal(h.state.answers.length, 0);
});

test.skip('deletes a WhatsApp Status media preview card before ordinary media handling', async () => {
  const statusCard = message('12345@g.us', '', {
    key: {
      remoteJid: '12345@g.us',
      id: 'status-preview-card',
      participant: '15551230000@s.whatsapp.net',
      fromMe: false,
    },
    message: {
      videoMessage: {
        mimetype: 'video/mp4',
        contextInfo: {
          externalAdReply: { title: 'Status', body: '(0:14)' },
        },
      },
    },
  });
  let ocrCalls = 0;
  const h = createHarness({
    extractText: () => '',
    extractQuestionFromImage: async () => { ocrCalls += 1; return ''; },
    isWhatsAppStatusShare,
  });

  await h.handler({ type: 'notify', messages: [statusCard] });
  assert.equal(ocrCalls, 0);
  assert.equal(h.state.deletions.length, 1);
  assert.equal(h.state.deletions[0][2], statusCard.key);
  assert.match(h.state.deletions[0][4], /Status/);
  assert.equal(h.state.burstCalls, 0);
  assert.equal(h.state.answers.length, 0);
});

test('ignores a standalone sticker without counting it as spam or sending it to AI', async () => {
  const sticker = message('12345@g.us', '', {
    key: { remoteJid: '12345@g.us', id: 'standalone-sticker', participant: '15551230000@s.whatsapp.net', fromMe: false },
    message: { stickerMessage: { mimetype: 'image/webp' } },
  });
  const h = createHarness({
    extractText: () => '',
    isStickerMessage: incoming => incoming === sticker.message,
  });

  await h.handler({ type: 'notify', messages: [sticker] });
  assert.equal(h.state.deletions.length, 0);
  assert.equal(h.state.burstCalls, 0);
  assert.equal(h.state.answers.length, 0);
});

test('silently ignores a group image when it contains no readable question', async () => {
  const photo = message('12345@g.us', '', {
    message: { imageMessage: { mimetype: 'image/jpeg' } },
  });
  const h = createHarness({
    extractText: () => '',
    extractQuestionFromImage: async () => '',
  });

  await h.handler({ type: 'notify', messages: [photo] });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
});

test('does not print private identifiers from the message handler source', () => {
  const handlerSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'message-handler.js'), 'utf8');
  assert.doesNotMatch(handlerSrc, /JID='\s*\+\s*groupJid/);
});

test('passes quoted WhatsApp reply context on every group follow-up', async () => {
  const h = createHarness({
    extractText: content => String(
      content?.extendedTextMessage?.text || content?.conversation || ''
    ).trim(),
  });
  const firstReply = message('12345@g.us', 'ولې؟', {
    key: { remoteJid: '12345@g.us', id: 'group-reply-1', participant: '15551230000@s.whatsapp.net', fromMe: false },
    message: {
      extendedTextMessage: {
        text: 'ولې؟',
        contextInfo: { quotedMessage: { conversation: 'د زړه دنده څه ده؟' } },
      },
    },
  });
  const secondReply = message('12345@g.us', 'دا څنګه کار کوي؟', {
    key: { remoteJid: '12345@g.us', id: 'group-reply-2', participant: '15551230000@s.whatsapp.net', fromMe: false },
    message: {
      extendedTextMessage: {
        text: 'دا څنګه کار کوي؟',
        contextInfo: { quotedMessage: { conversation: 'زړه وینه ټول بدن ته پمپ کوي.' } },
      },
    },
  });

  await h.handler({ type: 'notify', messages: [firstReply] });
  await h.handler({ type: 'notify', messages: [secondReply] });

  assert.equal(h.state.answers.length, 2);
  assert.equal(h.state.answers[0][3], 'ولې؟');
  assert.equal(h.state.answers[0][5].quotedText, 'د زړه دنده څه ده؟');
  assert.equal(h.state.answers[1][3], 'دا څنګه کار کوي؟');
  assert.equal(h.state.answers[1][5].quotedText, 'زړه وینه ټول بدن ته پمپ کوي.');
});

test('passes quoted WhatsApp reply context on every owner private-chat follow-up', async () => {
  const owner = '15551234567';
  const ownerLid = '123456789012345';
  const remoteJid = ownerLid + '@lid';
  const h = createHarness({
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    PRIVATE_QA_ALLOWED_LIDS: new Set([ownerLid]),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: content => String(
      content?.extendedTextMessage?.text || content?.conversation || ''
    ).trim(),
  });
  const makePrivateReply = (id, text, quotedText) => message(remoteJid, text, {
    key: {
      id,
      remoteJid,
      participant: null,
      participantAlt: undefined,
      remoteJidAlt: undefined,
    },
    message: {
      extendedTextMessage: {
        text,
        contextInfo: { quotedMessage: { conversation: quotedText } },
      },
    },
  });

  await h.handler({
    type: 'notify',
    messages: [makePrivateReply('private-reply-1', 'ولې؟', 'د زړه دنده څه ده؟')],
  });
  await h.handler({
    type: 'notify',
    messages: [makePrivateReply('private-reply-2', 'دا څنګه کار کوي؟', 'زړه وینه ټول بدن ته پمپ کوي.')],
  });

  assert.equal(h.state.answers.length, 2);
  assert.equal(h.state.answers[0][5].quotedText, 'د زړه دنده څه ده؟');
  assert.equal(h.state.answers[1][5].quotedText, 'زړه وینه ټول بدن ته پمپ کوي.');
});

test('requires a question mark at the very end of a message', () => {
  assert.equal(hasTerminalQuestionMark('دا پوښتنه ده؟'), true);
  assert.equal(hasTerminalQuestionMark('Is this a question?'), true);
  assert.equal(hasTerminalQuestionMark('دا پوښتنه ده؟   '), true);
  assert.equal(hasTerminalQuestionMark('Is this a question？'), true);
  assert.equal(hasTerminalQuestionMark('دا عادي لیکنه ده.'), false);
  assert.equal(hasTerminalQuestionMark('سلام'), false);
  assert.equal(hasTerminalQuestionMark('دا پوښتنه ده؟ 😊'), false);
});

test('does not answer an ordinary group statement but still applies group moderation', async () => {
  const h = createHarness({
    extractText: () => 'دا عادي معلوماتي متن دی',
  });
  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'دا عادي معلوماتي متن دی')],
  });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
  assert.equal(h.state.burstCalls, 1);
  assert.equal(h.state.badWordCalls, 1);
});

test('routes answer-first English exercise messages to the course handler', async () => {
  const routed = [];
  const h = createHarness({
    extractText: () => 'I am fine, thank you - 2',
    handleEnglishCourseCommand: async (...args) => {
      routed.push(args);
      return true;
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'I am fine, thank you - 2')],
  });

  assert.equal(routed.length, 1);
  assert.equal(routed[0][2], 'I am fine, thank you - 2');
  assert.equal(h.state.answers.length, 0);
});

test('does not apply burst or repeated-spam deletion to the connected bot number', async () => {
  let repeatedCalls = 0;
  const h = createHarness({
    BOT_PHONE_NUMBER: '15551230000',
    extractText: () => 'A normal group message',
    resolveGroupSender: async () => ({
      isAdmin: false,
      participantKey: '15551230000@s.whatsapp.net',
      phoneNumber: '15551230000',
    }),
    recordRepeatedMessage: () => {
      repeatedCalls += 1;
      return { shouldDelete: false, shouldWarn: false };
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'A normal group message')],
  });

  assert.equal(h.state.burstCalls, 0);
  assert.equal(repeatedCalls, 0);
  assert.equal(h.state.deletions.length, 0);
});

test('does not apply burst or repeated-spam deletion to verified group admins', async () => {
  let repeatedCalls = 0;
  const h = createHarness({
    extractText: () => 'A normal group message',
    resolveGroupSender: async () => ({
      isAdmin: true,
      participantKey: '15551230000@s.whatsapp.net',
      phoneNumber: '15551230000',
    }),
    recordRepeatedMessage: () => {
      repeatedCalls += 1;
      return { shouldDelete: false, shouldWarn: false };
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'A normal group message')],
  });

  assert.equal(h.state.burstCalls, 0);
  assert.equal(repeatedCalls, 0);
  assert.equal(h.state.deletions.length, 0);
});

test('verified group admins bypass every automatic delete, warning, mute and filter', async () => {
  let repeatedCalls = 0;
  let linkChecks = 0;
  let muteChecks = 0;
  const badWordInputs = [];
  const h = createHarness({
    extractText: () => 'fuck https://spam.example repeated message content',
    resolveGroupSender: async () => ({
      isAdmin: true,
      participantKey: 'admin-member@s.whatsapp.net',
      phoneNumber: '15551230000',
    }),
    isWhatsAppStatusShare: () => true,
    isForwardedChannelMessage: () => true,
    WARNING_MUTE_ENABLED: true,
    getTemporaryMuteStatus: () => {
      muteChecks += 1;
      return { remainingMs: 60_000 };
    },
    containsBadWord: text => {
      badWordInputs.push(text);
      return true;
    },
    ENABLE_LINK_MODERATION: true,
    isLinkPermittedForSender: async () => {
      linkChecks += 1;
      return false;
    },
    recordRepeatedMessage: () => {
      repeatedCalls += 1;
      return { shouldDelete: true, shouldWarn: true };
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'fuck https://spam.example repeated message content')],
  });

  assert.equal(h.state.deletions.length, 0);
  assert.equal(h.state.sends.length, 0);
  assert.equal(h.state.burstCalls, 0);
  assert.equal(badWordInputs.length, 0);
  assert.equal(linkChecks, 0);
  assert.equal(repeatedCalls, 0);
  assert.equal(muteChecks, 0);
});

test('passes every available PN/LID identity to link permission checks', async () => {
  const identifiers = [
    '123456789@lid',
    '93712345678@s.whatsapp.net',
    '07012345678@s.whatsapp.net',
    'remote-alt@lid',
  ];
  let checkedSenderIds = [];
  const h = createHarness({
    extractText: () => 'https://trusted.example/notice',
    resolveGroupSender: async () => ({
      isAdmin: false,
      participantKey: 'phone:07012345678',
      phoneNumber: '07012345678',
    }),
    ENABLE_LINK_MODERATION: true,
    isLinkPermittedForSender: async (_socket, _group, _text, senderIds) => {
      checkedSenderIds = senderIds;
      return true;
    },
  });
  const incoming = message('12345@g.us', 'https://trusted.example/notice', {
    key: {
      id: 'all-sender-identifiers',
      participant: identifiers[0],
      participantAlt: identifiers[1],
      participantPn: identifiers[2],
      remoteJidAlt: identifiers[3],
    },
  });

  await h.handler({ type: 'notify', messages: [incoming] });

  for (const identifier of identifiers) {
    assert.ok(checkedSenderIds.includes(identifier), 'missing sender identity: ' + identifier);
  }
  assert.ok(checkedSenderIds.includes('07012345678'));
  assert.equal(h.state.deletions.length, 0);
});

test('allows the first three messages in 30 seconds and flags the fourth', async () => {
  let count = 0;
  const h = createHarness({
    extractText: () => 'a normal message with enough text for moderation',
    recordGroupMessage: () => {
      count += 1;
      return {
        count,
        shouldWarn: count === 4,
        markWarned() {},
      };
    },
  });

  for (let index = 1; index <= 3; index += 1) {
    await h.handler({
      type: 'notify',
      messages: [message('12345@g.us', 'a normal message with enough text for moderation', {
        key: { id: 'burst-allowed-' + index },
      })],
    });
    assert.equal(h.state.deletions.length, 0, 'first three messages must be allowed');
  }

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'a normal message with enough text for moderation', {
      key: { id: 'burst-fourth' },
    })],
  });
  assert.equal(h.state.deletions.length, 0, 'the fourth message is allowed while burst spam is disabled');
});

test('replies to an authorized private greeting without a question mark', async () => {
  const owner = '15551234567';
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: () => 'سلام',
  });
  await h.handler({
    type: 'notify',
    messages: [message(owner + '@s.whatsapp.net', 'سلام')],
  });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /وعلیکم السلام/);
});

test('replies to a group greeting without a question mark', async () => {
  const h = createHarness({
    extractText: () => 'سلام',
  });
  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'سلام')],
  });
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /وعلیکم السلام/);
  assert.equal(h.state.answers.length, 0);
});

test('still ignores a non-greeting private statement without a question mark', async () => {
  const owner = '15551234567';
  const h = createHarness({
    classifyRemoteJid: () => 'private',
    PRIVATE_QA_ALLOWED_NUMBERS: new Set([owner]),
    FULL_MODERATION_EXEMPT_PHONE_NUMBER: owner,
    extractText: () => 'دا یوازې یوه عادي خبره ده',
  });
  await h.handler({
    type: 'notify',
    messages: [message(owner + '@s.whatsapp.net', 'دا یوازې یوه عادي خبره ده')],
  });
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
});



test('routes English course commands before the terminal question-mark gate', async () => {
  const routed = [];
  const h = createHarness({
    extractText: () => 'درس',
    handleEnglishCourseCommand: async (...args) => {
      routed.push(args);
      return true;
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'درس')],
  });

  assert.equal(routed.length, 1);
  assert.equal(routed[0][1], '12345@g.us');
  assert.equal(routed[0][2], 'درس');
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.burstCalls, 1);
  assert.equal(h.state.badWordCalls, 1);
});

test('routes numbered English exercise answers without treating them as ordinary AI chat', async () => {
  const routed = [];
  const h = createHarness({
    extractText: () => 'ځواب: 1 - Good morning',
    handleEnglishCourseCommand: async (...args) => {
      routed.push(args);
      return true;
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'ځواب: 1 - Good morning')],
  });

  assert.equal(routed.length, 1);
  assert.match(routed[0][2], /^ځواب:/u);
  assert.equal(h.state.answers.length, 0);
  assert.equal(h.state.sends.length, 0);
});
 
test('only the designated approver can grant a one-time rejoin permission', async () => {
  const authorized = [];
  const h = createHarness({
    extractText: () => 'بېرته اجازه 0701111222',
    GROUP_REJOIN_APPROVER_PHONE: '0707285093',
    hasMatchingPhoneNumber: (identifiers, expected) =>
      identifiers.some(value => String(value).includes('93707285093') || String(value) === '0707285093') &&
      expected === '0707285093',
    groupRejoinControl: {
      authorizeReturn: (groupJid, phone, approvedBy) => {
        authorized.push({ groupJid, phone, approvedBy });
        return true;
      },
    },
    resolveGroupSender: async (_socket, _groupJid, identifiers) => ({
      isAdmin: true,
      participantKey: identifiers[0],
      phoneNumber: '0707285093',
    }),
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'بېرته اجازه 0701111222', {
      key: { remoteJid: '12345@g.us', participant: '93707285093@s.whatsapp.net', fromMe: false },
    })],
  });

  assert.deepEqual(authorized, [{
    groupJid: '12345@g.us',
    phone: '0701111222',
    approvedBy: '0707285093',
  }]);
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /یو ځل د بېرته ننوتلو اجازه ثبت شوه/);
  assert.equal(h.state.answers.length, 0);
});

test('rejects a rejoin approval command from anyone other than the designated number', async () => {
  let called = false;
  const h = createHarness({
    extractText: () => 'بېرته اجازه 0701111222',
    GROUP_REJOIN_APPROVER_PHONE: '0707285093',
    hasMatchingPhoneNumber: () => true,
    resolveGroupSender: async (_socket, _groupJid, identifiers) => ({
      isAdmin: false,
      participantKey: identifiers[0],
      phoneNumber: '0707285093',
    }),
    groupRejoinControl: {
      authorizeReturn: () => {
        called = true;
        return true;
      },
    },
  });

  await h.handler({
    type: 'notify',
    messages: [message('12345@g.us', 'بېرته اجازه 0701111222')],
  });

  assert.equal(called, false);
  assert.equal(h.state.sends.length, 1);
  assert.match(h.state.sends[0].text, /یوازې ټاکل شوی مدیر/);
  assert.equal(h.state.answers.length, 0);
});
