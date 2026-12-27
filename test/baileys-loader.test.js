'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBaileysLoader, validateBaileysModule } = require('../lib/baileys-loader');

function fakeBaileys() {
  return {
    default: () => ({}),
    useMultiFileAuthState: async () => ({}),
    fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 0] }),
    downloadMediaMessage: async () => Buffer.from('test'),
    DisconnectReason: { loggedOut: 401 },
    WAMessageStubType: { GROUP_PARTICIPANT_LEAVE: 32 },
  };
}

test('validates the ESM Baileys exports used by the bot', () => {
  const api = fakeBaileys();
  assert.equal(validateBaileysModule(api), api);
});

test('rejects an incompatible Baileys module with a useful error', () => {
  assert.throws(
    () => validateBaileysModule({ default: () => ({}) }),
    /missing required exports:/
  );
});

test('loads Baileys only once when multiple callers request it', async () => {
  let calls = 0;
  const api = fakeBaileys();
  const load = createBaileysLoader(async () => {
    calls += 1;
    return api;
  });

  const [first, second] = await Promise.all([load(), load()]);
  assert.equal(first, api);
  assert.equal(second, api);
  assert.equal(calls, 1);
});

test('allows retry after a transient Baileys module-load failure', async () => {
  let calls = 0;
  const api = fakeBaileys();
  const load = createBaileysLoader(async () => {
    calls += 1;
    if (calls === 1) throw new Error('temporary import failure');
    return api;
  });

  await assert.rejects(load(), /temporary import failure/);
  assert.equal(await load(), api);
  assert.equal(calls, 2);
});
