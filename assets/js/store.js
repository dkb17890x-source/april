/* Local persistence for April. Everything stays on this device. */

import { PROVIDERS, providerForBase } from './brain.js';

const SETTINGS_KEY = 'april.settings.v1';
const SESSION_KEY = 'april.session.v1';
const FACTS_KEY = 'april.facts.v1';
const MAX_SESSION = 40;

export const DEFAULT_SETTINGS = {
  name: 'April',
  userName: '',
  persona: '',
  provider: 'gemini',
  apiBase: 'https://generativelanguage.googleapis.com/v1beta/openai',
  apiModel: 'gemini-3.8-flash',
  apiKey: '',
  voiceURI: '',
  rate: 1,
  pitch: 1,
  autoSpeak: true,
  speakStream: true,
  wake: false,
  lang: 'en-US'
};

let migrationNotice = '';

/** One-shot message explaining an automatic endpoint repair, for the chat. */
export function takeMigrationNotice() {
  const notice = migrationNotice;
  migrationNotice = '';
  return notice;
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * A Gemini key can never work against api.openai.com, so keep the key and the
 * endpoint in step instead of failing later with an unexplained 401.
 * Returns true when the settings were repaired.
 */
function normalizeBrain(settings) {
  const base = String(settings.apiBase || '').trim();
  const key = String(settings.apiKey || '').trim();
  const model = String(settings.apiModel || '').trim();
  const geminiKey = /^(AIza|AQ\.)/.test(key);
  const openaiKey = /^sk-/.test(key);
  const geminiModel = /^gemini/i.test(model);
  const openaiBase = /^https?:\/\/api\.openai\.com/i.test(base);
  const geminiBase = /generativelanguage\.googleapis\.com/i.test(base);

  let changed = false;

  const moveToGemini = (notice) => {
    settings.apiBase = PROVIDERS.gemini.base;
    settings.apiModel = geminiModel ? model : PROVIDERS.gemini.model;
    migrationNotice = notice;
    changed = true;
  };

  if (!base) {
    moveToGemini('April is set to Google Gemini. Paste a Gemini key from Google AI Studio, then press Test connection.');
  } else if (geminiBase && !/\/openai\/?$/.test(base)) {
    // A native v1beta URL does not speak the chat-completions format.
    settings.apiBase = PROVIDERS.gemini.base;
    migrationNotice = 'Fixed the Gemini endpoint to the OpenAI-compatible URL April needs.';
    changed = true;
  } else if (openaiBase && !openaiKey && (geminiKey || geminiModel || !model)) {
    moveToGemini(
      geminiKey
        ? 'Your key is a Google Gemini key, so April moved it off the OpenAI endpoint and onto Google Gemini. Your key was never sent to OpenAI.'
        : 'April pointed your key at Google Gemini, which is the default brain.'
    );
  }

  const provider = providerForBase(settings.apiBase);
  if (settings.provider !== provider) {
    settings.provider = provider;
    changed = true;
  }

  if (!String(settings.apiModel || '').trim()) {
    settings.apiModel = PROVIDERS[provider]?.model || PROVIDERS.gemini.model;
    changed = true;
  }

  return changed;
}

export function loadSettings() {
  const stored = read(SETTINGS_KEY, {});
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  const changed = normalizeBrain(merged);
  if (typeof merged.rate !== 'number' || !Number.isFinite(merged.rate)) merged.rate = 1;
  if (typeof merged.pitch !== 'number' || !Number.isFinite(merged.pitch)) merged.pitch = 1;
  if (changed) write(SETTINGS_KEY, merged);
  return merged;
}

export function saveSettings(settings) {
  return write(SETTINGS_KEY, settings);
}

export function loadSession() {
  const raw = read(SESSION_KEY, { messages: [] });
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  return messages
    .filter((m) => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role))
    .slice(-MAX_SESSION);
}

export function saveSession(messages) {
  const trimmed = messages.slice(-MAX_SESSION).map((m) => ({ role: m.role, content: m.content }));
  return write(SESSION_KEY, { messages: trimmed });
}

export function loadFacts() {
  const raw = read(FACTS_KEY, { facts: [] });
  return Array.isArray(raw.facts) ? raw.facts.filter((f) => typeof f === 'string') : [];
}

export function saveFacts(facts) {
  return write(FACTS_KEY, { facts });
}

export function clearAll() {
  try {
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(FACTS_KEY);
  } catch {
    /* storage unavailable */
  }
}
