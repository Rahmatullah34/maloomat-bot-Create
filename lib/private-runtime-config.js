'use strict';

const fs = require('fs');
const path = require('path');

const PRIVATE_RUNTIME_CONFIG_KEYS = new Set([
  'PRIVATE_QA_ALLOWED_NUMBERS',
  'FULL_MODERATION_EXEMPT_PHONE_NUMBER',
  'FULL_MODERATION_EXEMPT_PHONE_NUMBERS',
  'ALLOWED_LINK_SENDERS',
  'PRIVATE_QA_ALLOWED_LIDS',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'OPENROUTER_CREATIVE_MODEL',
  'OPENROUTER_VISION_MODEL',
  'OPENROUTER_REASONING_EFFORT',
  'AI_MAX_OUTPUT_TOKENS',
  'ENABLE_GROUP_QA',
  'ENABLE_PRIVATE_QA',
  'ENABLE_INTERNET_SEARCH',
  'ENABLE_AI_SUMMARIZATION',
  'ENABLE_LINK_MODERATION',
  'AI_PROVIDER',
  'CLOUDFLARE_AI_TEXT_MODEL',
  'PRIVATE_QA_OWNER_CLAIM_CODE',
  'PRIVATE_QA_OWNER_CLAIMED',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'ELEVENLABS_API_KEY',
  'ELEVENLABS_VOICE_ID',
  'ELEVENLABS_TTS_ENABLED',
  'ELEVENLABS_TTS_MODEL',
  'ENGLISH_COURSE_AUDIO_PAUSED',
  'GROUP_REJOIN_APPROVER_PHONE',
]);

function readPrivateRuntimeConfig(baseDir = process.cwd()) {
  let parsed;
  try {
    parsed = JSON.parse(
      fs.readFileSync(path.resolve(baseDir, 'private-runtime-config.json'), 'utf8')
    );
  } catch {
    return {};
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

  const config = {};
  for (const key of PRIVATE_RUNTIME_CONFIG_KEYS) {
    if (typeof parsed[key] === 'string') {
      config[key] = parsed[key];
    }
  }
  return config;
}

function getPrivateRuntimeValue(name, env = process.env, baseDir = process.cwd()) {
  if (!PRIVATE_RUNTIME_CONFIG_KEYS.has(name)) {
    return String(env?.[name] ?? '');
  }

  const environmentValue = String(env?.[name] ?? '');
  if (environmentValue.trim()) return environmentValue;

  return readPrivateRuntimeConfig(baseDir)[name] ?? '';
}

function loadRuntimeEnvironment(env = process.env, baseDir = process.cwd()) {
  const fileConfig = readPrivateRuntimeConfig(baseDir);
  const merged = { ...(env || {}) };

  for (const key of PRIVATE_RUNTIME_CONFIG_KEYS) {
    const environmentValue = String(env?.[key] ?? '');
    if (environmentValue.trim()) {
      merged[key] = environmentValue;
    } else if (Object.prototype.hasOwnProperty.call(fileConfig, key)) {
      merged[key] = fileConfig[key];
    } else {
      merged[key] = environmentValue;
    }
  }

  return merged;
}

module.exports = {
  PRIVATE_RUNTIME_CONFIG_KEYS,
  readPrivateRuntimeConfig,
  getPrivateRuntimeValue,
  loadRuntimeEnvironment,
};
