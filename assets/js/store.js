/* Local persistence for April. Everything stays on this device. */

const SETTINGS_KEY = 'april.settings.v1';
const SESSION_KEY = 'april.session.v1';
const FACTS_KEY = 'april.facts.v1';
const MAX_SESSION = 40;

export const DEFAULT_SETTINGS = {
  name: 'April',
  userName: '',
  persona: '',
  apiBase: 'https://api.openai.com/v1',
  apiModel: 'gpt-4o-mini',
  apiKey: '',
  voiceURI: '',
  rate: 1,
  pitch: 1,
  autoSpeak: true,
  speakStream: true,
  wake: false,
  lang: 'en-US'
};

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

export function loadSettings() {
  const stored = read(SETTINGS_KEY, {});
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  if (typeof merged.rate !== 'number' || !Number.isFinite(merged.rate)) merged.rate = 1;
  if (typeof merged.pitch !== 'number' || !Number.isFinite(merged.pitch)) merged.pitch = 1;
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
