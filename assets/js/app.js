import {
  loadSettings, saveSettings, loadSession, saveSession, loadFacts, saveFacts, clearAll,
  takeMigrationNotice
} from './store.js';
import { speaker, Listener, playCue } from './speech.js';
import { runSkill } from './skills.js';
import { streamChat, testConnection, buildSystemPrompt, hasModel, DEFAULT_MODEL, PROVIDERS, providerForBase } from './brain.js';
import { runVoiceCheck, environmentIssues } from './diagnostics.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const els = {
  brandName: $('brandName'),
  orb: $('orb'),
  orbGlyph: $('orbGlyph'),
  statusText: $('statusText'),
  hint: $('hint'),
  transcript: $('transcript'),
  empty: $('empty'),
  form: $('composerForm'),
  input: $('textInput'),
  mic: $('micBtn'),
  send: $('sendBtn'),
  stop: $('stopBtn'),
  settingsBtn: $('settingsBtn'),
  sheet: $('sheet'),
  sheetPanel: document.querySelector('.sheet__panel'),
  statModel: $('statModel'),
  statTimers: $('statTimers'),
  statMemory: $('statMemory'),
  netPill: $('netPill'),
  netText: $('netText'),
  toast: $('toast'),
  installBtn: $('installBtn'),
  installBtn2: $('installBtn2'),
  installHint: $('installHint'),
  setName: $('setName'),
  setUserName: $('setUserName'),
  setPersona: $('setPersona'),
  apiBase: $('apiBase'),
  apiModel: $('apiModel'),
  apiKey: $('apiKey'),
  apiProvider: $('apiProvider'),
  providerNote: $('providerNote'),
  testApi: $('testApi'),
  apiStatus: $('apiStatus'),
  brainTag: $('brainTag'),
  setVoice: $('setVoice'),
  setRate: $('setRate'),
  setRateVal: $('setRateVal'),
  setPitch: $('setPitch'),
  setPitchVal: $('setPitchVal'),
  setAutoSpeak: $('setAutoSpeak'),
  setSpeakStream: $('setSpeakStream'),
  setWake: $('setWake'),
  setLang: $('setLang'),
  voiceTest: $('voiceTest'),
  speechSupport: $('speechSupport'),
  factsList: $('factsList'),
  memoryTag: $('memoryTag'),
  clearChat: $('clearChat'),
  clearMemory: $('clearMemory'),
  versionText: $('versionText'),
  alertBar: $('alertBar'),
  alertText: $('alertText'),
  alertAction: $('alertAction'),
  alertClose: $('alertClose'),
  voiceCheckGroup: $('voiceCheckGroup'),
  voiceCheckTag: $('voiceCheckTag'),
  runVoiceCheck: $('runVoiceCheck'),
  speakSample: $('speakSample'),
  checksList: $('checksList')
};

const state = {
  settings: loadSettings(),
  facts: loadFacts(),
  history: loadSession(),
  mode: 'idle',
  busy: false,
  abort: null,
  greetingShown: false
};

const timers = new Map();
let timerSeq = 0;
let wakeActive = false;
let lastFocus = null;
let spaceHeld = false;

const listener = new Listener({
  lang: state.settings.lang,
  wakeWord: state.settings.name || 'April'
});

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                   */
/* ------------------------------------------------------------------ */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function formatMessage(text) {
  let html = escapeHtml(text);
  html = html.replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => `<pre><code>${code.replace(/\n$/, '')}</code></pre>`);
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, url) =>
    `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  return html;
}

function scrollToEnd() {
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

// One scroll per animation frame, never one per token.
let scrollQueued = false;
function scheduleScroll() {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    els.transcript.scrollTop = els.transcript.scrollHeight;
  });
}

function hideEmpty() {
  if (els.empty && !els.empty.hidden) els.empty.hidden = true;
}

function addMessage(role, text, { pending = false } = {}) {
  hideEmpty();
  const article = document.createElement('article');
  article.className = `msg msg--${role}`;

  const head = document.createElement('div');
  head.className = 'msg__head';
  const who = document.createElement('span');
  who.textContent = role === 'you' ? 'You' : role === 'system' ? 'System' : (state.settings.name || 'April');
  const time = document.createElement('span');
  time.textContent = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  head.append(who, time);

  const body = document.createElement('p');
  body.className = 'msg__body';
  if (pending) {
    body.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
  } else {
    body.innerHTML = formatMessage(text);
  }

  article.append(head, body);
  els.transcript.append(article);
  scrollToEnd();
  return { el: article, body };
}

const MODES = {
  idle: { label: 'Standing by', hint: 'Tap the mic, or hold <kbd>Space</kbd> and speak.' },
  listening: { label: 'Listening', hint: 'Speak now — I stop when you pause.' },
  thinking: { label: 'Thinking', hint: 'Working on it.' },
  speaking: { label: 'Speaking', hint: 'Tap the orb or press <kbd>Esc</kbd> to interrupt.' },
  error: { label: 'Trouble', hint: 'Something went wrong — check settings.' }
};

function setMode(mode, label) {
  state.mode = mode;
  els.orb.dataset.state = mode === 'idle' ? 'idle' : mode;
  els.orb.classList.toggle('orb-active', mode === 'listening' || mode === 'speaking');
  els.statusText.textContent = label || MODES[mode]?.label || 'Standing by';
  els.statusText.parentElement.dataset.state = mode;
  if (MODES[mode]) els.hint.innerHTML = MODES[mode].hint;
  updateStopButton();
}

function updateStopButton() {
  const show = state.busy || speaker.speaking;
  els.stop.hidden = !show;
  els.send.hidden = show;
}

let toastTimer = null;
function toast(message, ms = 3000) {
  els.toast.textContent = message;
  els.toast.dataset.show = 'true';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.dataset.show = 'false'; }, ms);
}

function renderStats() {
  const linked = hasModel(state.settings);
  els.statModel.textContent = linked ? (state.settings.apiModel || DEFAULT_MODEL) : 'not linked';
  els.statTimers.textContent = String(timers.size);
  els.statMemory.textContent = String(state.facts.length);
  els.brainTag.textContent = linked ? 'linked' : 'not linked';
  els.brainTag.dataset.on = linked ? 'true' : 'false';
  els.memoryTag.textContent = `${state.facts.length} fact${state.facts.length === 1 ? '' : 's'}`;
}

function renderFacts() {
  els.factsList.innerHTML = '';
  if (!state.facts.length) {
    const li = document.createElement('li');
    li.className = 'facts__empty';
    li.textContent = 'Nothing remembered yet. Say “remember that…”.';
    els.factsList.append(li);
    return;
  }
  state.facts.forEach((fact) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = fact;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Forget: ${fact}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      state.facts = state.facts.filter((item) => item !== fact);
      saveFacts(state.facts);
      renderFacts();
      renderStats();
    });
    li.append(span, remove);
    els.factsList.append(li);
  });
}

function populateVoices() {
  const voices = speaker.refresh() || [];
  els.setVoice.innerHTML = '';
  els.setVoice.append(new Option('Automatic (best match)', ''));
  voices.forEach((voice) => {
    els.setVoice.append(new Option(`${voice.name} — ${voice.lang}`, voice.voiceURI));
  });
  const stored = state.settings.voiceURI || '';
  els.setVoice.value = voices.some((v) => v.voiceURI === stored) ? stored : '';
  if (stored && !els.setVoice.value) {
    state.settings.voiceURI = '';
    saveSettings(state.settings);
  }
}

function applySettings({ refreshVoices = false } = {}) {
  const s = state.settings;
  const name = s.name?.trim() || 'April';

  els.brandName.textContent = name.toUpperCase();
  els.orbGlyph.textContent = name.charAt(0).toUpperCase();
  document.title = `${name} — voice assistant`;
  if (els.setName.value !== s.name) els.setName.value = s.name;

  speaker.configure({ voiceURI: s.voiceURI, rate: s.rate, pitch: s.pitch, lang: s.lang });
  listener.setLang(s.lang);
  listener.setWakeWord(name);

  els.setRateVal.textContent = `${Number(s.rate).toFixed(2).replace(/0$/, '')}×`;
  els.setPitchVal.textContent = Number(s.pitch).toFixed(2).replace(/0$/, '');
  els.versionText.textContent = `Version 1.0 · ${navigator.userAgent.includes('Mobile') ? 'mobile' : 'desktop'} build`;

  if (refreshVoices) populateVoices();
  renderStats();
}

function syncProviderUI() {
  const provider = providerForBase(state.settings.apiBase);
  const preset = PROVIDERS[provider] || PROVIDERS.custom;
  els.apiProvider.value = provider;
  els.providerNote.innerHTML = preset.noteHtml;
  els.apiKey.placeholder = preset.keyPlaceholder;
}

/**
 * A Gemini key must go to the Gemini endpoint (and an OpenAI key to OpenAI).
 * When someone pastes a key that clearly belongs to the other service, move
 * the endpoint with it instead of leaving them on an endpoint that 401s.
 */
function alignProviderToKey() {
  const s = state.settings;
  const key = String(s.apiKey || '').trim();
  const base = String(s.apiBase || '').trim();
  const onOpenAI = !base || /^https?:\/\/api\.openai\.com/i.test(base);

  if (/^(AIza|AQ\.)/.test(key) && onOpenAI) {
    commit({
      provider: 'gemini',
      apiBase: PROVIDERS.gemini.base,
      apiModel: /^gemini/i.test(s.apiModel || '') ? s.apiModel : PROVIDERS.gemini.model
    });
    els.apiBase.value = state.settings.apiBase;
    els.apiModel.value = state.settings.apiModel;
    syncProviderUI();
    toast('Gemini key detected — endpoint switched to Google Gemini.');
    return true;
  }

  if (/^sk-/.test(key) && /generativelanguage\.googleapis\.com/i.test(base)) {
    commit({
      provider: 'openai',
      apiBase: PROVIDERS.openai.base,
      apiModel: /^gpt/i.test(s.apiModel || '') ? s.apiModel : PROVIDERS.openai.model
    });
    els.apiBase.value = state.settings.apiBase;
    els.apiModel.value = state.settings.apiModel;
    syncProviderUI();
    toast('OpenAI key detected — endpoint switched to OpenAI.');
    return true;
  }

  return false;
}

function syncSettingsUI() {
  const s = state.settings;
  els.setName.value = s.name || '';
  els.setUserName.value = s.userName || '';
  els.setPersona.value = s.persona || '';
  els.apiBase.value = s.apiBase || '';
  els.apiModel.value = s.apiModel || '';
  els.apiKey.value = s.apiKey || '';
  syncProviderUI();
  els.setRate.value = String(s.rate);
  els.setPitch.value = String(s.pitch);
  els.setAutoSpeak.checked = Boolean(s.autoSpeak);
  els.setSpeakStream.checked = Boolean(s.speakStream);
  els.setWake.checked = Boolean(s.wake);
  els.setLang.value = s.lang || 'en-US';
  populateVoices();
  renderFacts();
  applySettings();
}

/* ------------------------------------------------------------------ */
/* Speech feedback                                                     */
/* ------------------------------------------------------------------ */

speaker.onStart = () => {
  if (state.mode !== 'listening') setMode('speaking');
};

speaker.onEnd = () => {
  if (!state.busy) setMode('idle');
  updateStopButton();
};

function speak(text, { interrupt = false } = {}) {
  if (!state.settings.autoSpeak || !text) return;
  speaker.speak(text, { interrupt });
}

/* ------------------------------------------------------------------ */
/* Conversation                                                        */
/* ------------------------------------------------------------------ */

function persistSession() {
  saveSession(state.history);
}

function buildMessages() {
  const recent = state.history.slice(-12);
  return [
    { role: 'system', content: buildSystemPrompt(state.settings, state.facts) },
    ...recent.map((m) => ({ role: m.role, content: m.content }))
  ];
}

function offlineReply() {
  return 'I can do timers, memory, maths, the weather and a few other tricks on my own, but answering real questions needs a model. Open settings, paste an API key, and I\'ll come properly awake.';
}

function reply(text, { action } = {}) {
  if (!text) return;
  addMessage('april', text);
  state.history.push({ role: 'assistant', content: text });
  persistSession();
  applyAction(action);
  speak(text);
}

async function send(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return;

  if (state.busy || speaker.speaking) interrupt();
  if (wakeActive) {
    listener.abort();
    wakeActive = false;
  }

  addMessage('you', text);
  state.history.push({ role: 'user', content: text });
  persistSession();

  const skill = await runSkill({
    text,
    settings: state.settings,
    facts: state.facts,
    timers: [...timers.values()].map((t) => ({ id: t.id, label: t.label, due: t.due }))
  });

  if (skill) {
    reply(skill.text, { action: skill.action });
    setMode(speaker.speaking ? 'speaking' : 'idle');
    if (!speaker.speaking && !state.busy) setMode('idle');
    armWakeIfEnabled();
    return;
  }

  if (!hasModel(state.settings)) {
    reply(offlineReply());
    armWakeIfEnabled();
    return;
  }

  await streamAnswer();
}

async function streamAnswer() {
  state.busy = true;
  setMode('thinking');

  const bubble = addMessage('april', '', { pending: true });

  // Stream into a single text node. Rebuilding the message HTML for every
  // token is quadratic and was the main source of typing lag.
  bubble.body.textContent = '';
  const liveText = document.createTextNode('');
  const streamingCaret = document.createElement('span');
  streamingCaret.className = 'caret';
  bubble.body.append(liveText, streamingCaret);

  const controller = new AbortController();
  state.abort = controller;

  // The brain reports a model switch here; say so plainly in the transcript
  // and keep the working model so the next reply starts with the good one.
  const onModelFallback = ({ provider, from, to, rejected }) => {
    const label = PROVIDERS[provider]?.label || 'The provider';
    const tried = rejected?.length ? rejected.join(', ') : from;
    commit({ apiModel: to });
    els.apiModel.value = to;
    const line = addMessage('system', `${label} rejected ${tried}. April switched to ${to}.`);
    line.el.dataset.fallback = 'true';
    renderStats();
    toast(`Using ${to} instead.`);
  };

  let full = '';
  let speechBuffer = '';
  let failed = null;

  const flushSpeech = (force) => {
    if (!state.settings.autoSpeak || !state.settings.speakStream) return;
    let cut = -1;
    const sentence = /[.!?…](?=\s|$)/g;
    let match;
    while ((match = sentence.exec(speechBuffer)) !== null) cut = match.index + 1;
    // Speak sooner: full sentences when possible, otherwise the first clause.
    if (cut === -1 && speechBuffer.length > 80) {
      const comma = speechBuffer.lastIndexOf(',');
      if (comma > 40) cut = comma + 1;
      else if (speechBuffer.length > 160) cut = speechBuffer.lastIndexOf(' ');
    }
    if (force) cut = speechBuffer.length;
    if (cut < 8) return;
    const chunk = speechBuffer.slice(0, cut).trim();
    speechBuffer = speechBuffer.slice(cut);
    if (chunk) speaker.speak(chunk);
  };

  try {
    for await (const piece of streamChat({
      settings: state.settings,
      messages: buildMessages(),
      signal: controller.signal,
      onModelFallback
    })) {
      full += piece;
      speechBuffer += piece;
      liveText.nodeValue = full;
      flushSpeech(false);
      scheduleScroll();
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      failed = 'aborted';
    } else {
      failed = error?.message || 'Something went wrong talking to the model.';
    }
  } finally {
    state.abort = null;
    state.busy = false;
  }

  if (failed === 'aborted') {
    if (!full.trim()) {
      bubble.el.remove();
      bubble.body = document.createElement('div');
    } else {
      bubble.body.innerHTML = formatMessage(full);
      state.history.push({ role: 'assistant', content: full });
      persistSession();
    }
    setMode('idle');
    armWakeIfEnabled();
    return;
  }

  if (failed) {
    bubble.el.classList.add('msg--system');
    bubble.body.textContent = failed;
    setMode('error', 'Model error');
    playCue('error');
    if (state.settings.autoSpeak) speaker.speak('I could not reach my model just now.');
    armWakeIfEnabled();
    return;
  }

  const answer = full.trim();
  if (!answer) {
    bubble.el.remove();
    toast('The model returned an empty answer.');
    setMode('idle');
    armWakeIfEnabled();
    return;
  }

  bubble.body.innerHTML = formatMessage(answer);
  state.history.push({ role: 'assistant', content: answer });
  persistSession();
  flushSpeech(true);
  if (speechBuffer.trim()) speaker.speak(speechBuffer);
  scrollToEnd();
  updateStopButton();
  if (!speaker.speaking) setMode('idle');
  armWakeIfEnabled();
}

function interrupt() {
  if (state.abort) {
    try { state.abort.abort(); } catch { /* noop */ }
    state.abort = null;
  }
  speaker.cancel();
  listener.abort();
  state.busy = false;
  wakeActive = false;
  setMode('idle');
}

/* ------------------------------------------------------------------ */
/* Timers                                                              */
/* ------------------------------------------------------------------ */

function durationLabel(seconds) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  if (seconds < 3600) {
    const mins = Math.round(seconds / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}`;
  }
  const hours = Math.round((seconds / 3600) * 10) / 10;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function startTimer(seconds, label) {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  timerSeq += 1;
  const id = timerSeq;
  const due = Date.now() + seconds * 1000;
  const handle = setTimeout(() => fireTimer(id), seconds * 1000);
  timers.set(id, { id, label, due, seconds, handle });
  renderStats();

  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

function fireTimer(id) {
  const timer = timers.get(id);
  if (!timer) return;
  timers.delete(id);
  renderStats();

  const message = timer.label
    ? `Time's up: ${timer.label}.`
    : `Your ${durationLabel(timer.seconds)} timer is done.`;

  addMessage('april', message);
  state.history.push({ role: 'assistant', content: message });
  persistSession();
  playCue('done');

  if (state.settings.autoSpeak) speaker.speak(message, { interrupt: true });

  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(state.settings.name || 'April', {
        body: message,
        icon: './icons/icon-192.png',
        tag: `april-timer-${id}`
      });
    }
  } catch { /* notifications are optional */ }

  const base = document.title;
  document.title = `⏰ ${message}`;
  setTimeout(() => { document.title = base; }, 8000);

  armWakeIfEnabled();
}

function applyAction(action) {
  if (!action) return;
  switch (action.type) {
    case 'open':
      if (action.url) {
        const opened = window.open(action.url, '_blank', 'noopener');
        if (!opened) toast('Your browser blocked the tab — the link is in the message above.');
      }
      break;
    case 'startTimer':
      startTimer(action.seconds, action.label);
      break;
    case 'cancelTimer': {
      if (action.id) {
        const timer = timers.get(Number(action.id));
        if (timer) {
          clearTimeout(timer.handle);
          timers.delete(timer.id);
        }
      } else {
        timers.forEach((timer) => clearTimeout(timer.handle));
        timers.clear();
      }
      renderStats();
      break;
    }
    case 'remember':
      if (action.fact && !state.facts.some((f) => f.toLowerCase() === action.fact.toLowerCase())) {
        state.facts.push(action.fact);
        saveFacts(state.facts);
        renderFacts();
        renderStats();
      }
      break;
    case 'forget':
      state.facts = state.facts.filter((f) => !f.toLowerCase().includes(String(action.fact || '').toLowerCase()));
      saveFacts(state.facts);
      renderFacts();
      renderStats();
      break;
    case 'forgetAll':
      state.facts = [];
      saveFacts(state.facts);
      renderFacts();
      renderStats();
      break;
    case 'setUserName':
      state.settings.userName = action.name;
      saveSettings(state.settings);
      els.setUserName.value = action.name;
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ */
/* Voice capture                                                       */
/* ------------------------------------------------------------------ */

const WAKE_PROMPT = 'Wake word armed';

function armWakeIfEnabled() {
  if (!state.settings.wake || !listener.supported) return;
  if (wakeActive) return;
  startWakeLoop();
}

function startWakeLoop() {
  if (!listener.supported || !state.settings.wake || wakeActive) return;
  wakeActive = true;
  listener.start({
    wake: true,
    onStart: () => {
      if (state.mode === 'idle') setMode('idle', WAKE_PROMPT);
    },
    onWake: () => {
      playCue('listening');
      setMode('listening', 'Yes?');
    },
    onInterim: (text) => {
      if (state.mode !== 'thinking') els.input.placeholder = text || 'Type, or tap the mic…';
    },
    onFinal: (text) => {
      els.input.placeholder = 'Type, or tap the mic…';
      send(text);
    },
    onError: handleSpeechError,
    onEnd: () => { wakeActive = false; }
  });
}

function stopWakeLoop() {
  wakeActive = false;
  listener.abort();
}

function startListening() {
  if (!listener.supported) {
    toast('This browser has no speech recognition. Typing still works.', 4200);
    setMode('idle');
    return;
  }
  if (wakeActive) stopWakeLoop();
  const started = listener.start({
    wake: false,
    onStart: () => setMode('listening'),
    onInterim: (text) => {
      if (state.mode === 'listening') els.input.placeholder = text || 'Listening…';
    },
    onFinal: (text) => {
      els.input.placeholder = 'Type, or tap the mic…';
      els.mic.setAttribute('aria-pressed', 'false');
      if (text.trim()) send(text);
      else setMode('idle');
    },
    onError: handleSpeechError,
    onEnd: () => {
      els.mic.setAttribute('aria-pressed', 'false');
      els.input.placeholder = 'Type, or tap the mic…';
      if (state.mode === 'listening') setMode('idle');
      armWakeIfEnabled();
    }
  });
  if (started) {
    els.mic.setAttribute('aria-pressed', 'true');
    setMode('listening');
    playCue('listening');
  }
}

function stopListening() {
  listener.stop();
  els.mic.setAttribute('aria-pressed', 'false');
  if (state.mode === 'listening' && !state.busy) setMode('idle');
  armWakeIfEnabled();
}

function handleSpeechError(error) {
  els.mic.setAttribute('aria-pressed', 'false');
  els.input.placeholder = 'Type, or tap the mic…';

  if (error?.code === 'unsupported') {
    toast('Voice input is not supported here — Chrome, Edge or Safari work best.', 4600);
  } else if (error?.code === 'denied') {
    state.settings.wake = false;
    saveSettings(state.settings);
    els.setWake.checked = false;
    wakeActive = false;
    setMode('error', 'Mic blocked');
    toast('Microphone access was blocked. Allow it in your browser settings, or type instead.', 5600);
  } else if (error?.retryable) {
    return;
  } else {
    setMode('error', 'Did not catch that');
    toast('I did not catch that. Try once more.', 3200);
    setTimeout(() => { if (!state.busy && !speaker.speaking) setMode('idle'); }, 2200);
  }
  armWakeIfEnabled();
}

function toggleMic() {
  if (state.mode === 'listening') {
    stopListening();
    return;
  }
  if (state.busy || speaker.speaking) {
    interrupt();
    setTimeout(() => {
      if (state.mode !== 'listening') startListening();
    }, 240);
    return;
  }
  startListening();
}

/* ------------------------------------------------------------------ */
/* Settings sheet                                                      */
/* ------------------------------------------------------------------ */

function openSheet() {
  lastFocus = document.activeElement;
  els.sheet.setAttribute('aria-hidden', 'false');
  els.settingsBtn.setAttribute('aria-expanded', 'true');
  setTimeout(() => els.sheetPanel.focus(), 40);
}

function closeSheet() {
  els.sheet.setAttribute('aria-hidden', 'true');
  els.settingsBtn.setAttribute('aria-expanded', 'false');
  if (lastFocus instanceof HTMLElement) lastFocus.focus();
}

function commit(patch, { refreshVoices = false } = {}) {
  Object.assign(state.settings, patch);
  saveSettings(state.settings);
  applySettings({ refreshVoices });
}

function debounce(fn, ms = 320) {
  let handle;
  return (...args) => {
    clearTimeout(handle);
    handle = setTimeout(() => fn(...args), ms);
  };
}

function wireSettings() {
  els.setName.addEventListener('input', debounce((event) => {
    const name = event.target.value.trim() || 'April';
    commit({ name });
    if (wakeActive) {
      stopWakeLoop();
      setTimeout(armWakeIfEnabled, 400);
    }
  }));

  els.setUserName.addEventListener('input', debounce((event) => {
    commit({ userName: event.target.value.trim() });
  }));

  els.setPersona.addEventListener('input', debounce((event) => {
    commit({ persona: event.target.value });
  }));

  els.apiBase.addEventListener('input', debounce((event) => {
    commit({ apiBase: event.target.value.trim() });
    els.apiStatus.textContent = '';
    syncProviderUI();
  }));

  els.apiModel.addEventListener('input', debounce((event) => {
    commit({ apiModel: event.target.value.trim() });
    els.apiStatus.textContent = '';
  }));

  els.apiKey.addEventListener('input', debounce((event) => {
    commit({ apiKey: event.target.value.trim() });
    els.apiStatus.textContent = '';
    alignProviderToKey();
  }));

  els.apiProvider.addEventListener('change', () => {
    const provider = els.apiProvider.value;
    const preset = PROVIDERS[provider] || PROVIDERS.custom;
    const patch = { provider };

    if (provider !== 'custom') {
      patch.apiBase = preset.base;
      patch.apiModel = preset.model;
    }

    commit(patch);
    els.apiBase.value = state.settings.apiBase;
    els.apiModel.value = state.settings.apiModel;
    els.apiStatus.textContent = '';
    syncProviderUI();
  });

  els.testApi.addEventListener('click', async () => {
    els.testApi.disabled = true;
    els.apiStatus.dataset.tone = '';
    els.apiStatus.textContent = 'Testing…';
    const result = await testConnection(state.settings);
    if (result.ok && result.model && result.model !== state.settings.apiModel) {
      commit({ apiModel: result.model });
      els.apiModel.value = result.model;
    }
    els.apiStatus.dataset.tone = result.ok ? 'ok' : 'bad';
    els.apiStatus.textContent = result.message;
    els.testApi.disabled = false;
    renderStats();
  });

  els.setVoice.addEventListener('change', () => {
    commit({ voiceURI: els.setVoice.value });
    const chosen = speaker.voice;
    if (chosen) speaker.speak(`This is ${(state.settings.name || 'April')}, speaking.`);
  });

  els.setRate.addEventListener('input', () => {
    const rate = Number(els.setRate.value);
    els.setRateVal.textContent = `${rate.toFixed(2).replace(/0$/, '')}×`;
    commit({ rate });
  });

  els.setPitch.addEventListener('input', () => {
    const pitch = Number(els.setPitch.value);
    els.setPitchVal.textContent = pitch.toFixed(2).replace(/0$/, '');
    commit({ pitch });
  });

  els.setAutoSpeak.addEventListener('change', () => {
    commit({ autoSpeak: els.setAutoSpeak.checked });
    if (!els.setAutoSpeak.checked) speaker.cancel();
  });

  els.setSpeakStream.addEventListener('change', () => {
    commit({ speakStream: els.setSpeakStream.checked });
  });

  els.setWake.addEventListener('change', () => {
    commit({ wake: els.setWake.checked });
    if (els.setWake.checked) {
      if (!listener.supported) {
        toast('Always-listening needs speech recognition, which this browser lacks.', 4200);
        els.setWake.checked = false;
        commit({ wake: false });
        return;
      }
      toast(`Listening for “${state.settings.name || 'April'}”.`);
      startWakeLoop();
    } else {
      stopWakeLoop();
      setMode('idle');
    }
  });

  els.setLang.addEventListener('change', () => {
    commit({ lang: els.setLang.value, voiceURI: '' });
    if (wakeActive) {
      stopWakeLoop();
      setTimeout(armWakeIfEnabled, 400);
    }
  });

  els.voiceTest.addEventListener('click', () => {
    speaker.speak(`Hello, I'm ${state.settings.name || 'April'}. I can talk like this all day.`, { interrupt: true });
  });

  els.clearChat.addEventListener('click', () => {
    state.history = [];
    saveSession([]);
    els.transcript.innerHTML = '';
    els.empty.hidden = false;
    toast('Conversation cleared.');
  });

  els.clearMemory.addEventListener('click', () => {
    state.facts = [];
    saveFacts([]);
    renderFacts();
    renderStats();
    toast('Memory cleared.');
  });

  els.settingsBtn.addEventListener('click', () => {
    if (els.sheet.getAttribute('aria-hidden') === 'false') closeSheet();
    else openSheet();
  });

  els.sheet.querySelectorAll('[data-close-sheet]').forEach((node) => {
    node.addEventListener('click', closeSheet);
  });
}

/* ------------------------------------------------------------------ */
/* Install / connectivity                                              */
/* ------------------------------------------------------------------ */

let installPrompt = null;

function isStandalone() {
  try {
    const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches;
    return Boolean(standalone) || window.navigator.standalone === true;
  } catch {
    return false;
  }
}

function setInstallVisible(visible) {
  const show = visible && !isStandalone();
  els.installBtn.hidden = !show;
  els.installBtn2.hidden = !show;
}

function setupInstall() {
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    setInstallVisible(true);
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    setInstallVisible(false);
    toast('April installed. Open it from your home screen.');
  });

  const handleInstall = async () => {
    if (installPrompt) {
      installPrompt.prompt();
      const choice = await installPrompt.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') setInstallVisible(false);
      installPrompt = null;
      return;
    }
    if (isIOS || (isSafari && /mobile/i.test(navigator.userAgent))) {
      toast('On iPhone: tap Share, then “Add to Home Screen”.', 6000);
      return;
    }
    toast('Use your browser menu → “Install app” (or “Add to Home screen”).', 5000);
  };

  els.installBtn.addEventListener('click', handleInstall);
  els.installBtn2.addEventListener('click', handleInstall);

  if (isIOS) {
    els.installHint.textContent = 'On iPhone or iPad: open Share, then “Add to Home Screen”. It then runs full-screen and offline.';
  }
  if (isStandalone()) setInstallVisible(false);
}

function setupConnectivity() {
  const update = () => {
    const online = navigator.onLine;
    els.netPill.dataset.offline = online ? 'false' : 'true';
    els.netText.textContent = online ? 'online' : 'offline';
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      /* offline support is best-effort */
    });
  });
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */

function setupEvents() {
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = els.input.value;
    els.input.value = '';
    if (value.trim()) send(value);
  });

  els.mic.addEventListener('click', toggleMic);
  els.stop.addEventListener('click', interrupt);

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      els.input.blur();
      interrupt();
    }
  });

  document.addEventListener('keydown', (event) => {
    const typing = event.target instanceof HTMLElement
      && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA' || event.target.isContentEditable);

    if (event.key === 'Escape') {
      if (els.sheet.getAttribute('aria-hidden') === 'false') {
        closeSheet();
        return;
      }
      if (state.busy || speaker.speaking || state.mode === 'listening') interrupt();
      return;
    }

    if (event.code === 'Space' && !typing && !event.repeat) {
      event.preventDefault();
      if (els.sheet.getAttribute('aria-hidden') === 'false') return;
      spaceHeld = true;
      if (state.mode === 'listening') return;
      if (state.busy || speaker.speaking) {
        interrupt();
        setTimeout(() => { if (spaceHeld) startListening(); }, 260);
        return;
      }
      startListening();
    }
  });

  document.addEventListener('keyup', (event) => {
    if (event.code !== 'Space') return;
    spaceHeld = false;
    if (state.mode === 'listening') {
      const typing = event.target instanceof HTMLElement
        && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA');
      if (!typing) stopListening();
    }
  });

  document.querySelectorAll('[data-say]').forEach((node) => {
    node.addEventListener('click', () => send(node.dataset.say));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.settings.wake && !wakeActive) {
      setTimeout(armWakeIfEnabled, 600);
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    console.warn('April: unhandled', event.reason);
  });

  // iOS keeps speech silent until an utterance happens inside a gesture.
  const unlock = () => speaker.unlock();
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

function restoreSession() {
  if (!state.history.length) return;
  state.history.forEach((message) => {
    addMessage(message.role === 'user' ? 'you' : 'april', message.content);
  });
}

function describeSupport() {
  const bits = [];
  if (!listener.supported) {
    bits.push('Voice input is unavailable in this browser — Chrome, Edge or Safari can listen; typing works everywhere.');
  } else {
    bits.push('Voice input uses this device\'s speech engine.');
  }
  if (!speaker.supported) {
    bits.push('Speech output is unavailable in this browser.');
  }
  els.speechSupport.textContent = bits.join(' ');
}

/* ------------------------------------------------------------------ */
/* Voice check                                                         */
/* ------------------------------------------------------------------ */

function renderChecks(results, summary) {
  els.checksList.innerHTML = '';

  results.forEach((row) => {
    const li = document.createElement('li');
    li.className = `check check--${row.status}`;

    const dot = document.createElement('span');
    dot.className = 'check__dot';

    const body = document.createElement('div');
    body.className = 'check__body';

    const label = document.createElement('p');
    label.className = 'check__label';
    label.textContent = row.label;

    const detail = document.createElement('p');
    detail.className = 'check__detail';
    detail.textContent = row.detail;

    body.append(label, detail);

    if (row.fix) {
      const fix = document.createElement('p');
      fix.className = 'check__fix';
      fix.textContent = `Fix: ${row.fix}`;
      body.append(fix);
    }

    li.append(dot, body);
    els.checksList.append(li);
  });

  if (summary.fail > 0) {
    els.voiceCheckTag.textContent = `${summary.fail} to fix`;
    els.voiceCheckTag.dataset.on = 'false';
  } else if (summary.warn > 0) {
    els.voiceCheckTag.textContent = `${summary.warn} warning${summary.warn === 1 ? '' : 's'}`;
    els.voiceCheckTag.dataset.on = 'true';
  } else {
    els.voiceCheckTag.textContent = 'all good';
    els.voiceCheckTag.dataset.on = 'true';
  }
}

/** Only the user knows whether sound actually reached their ears. */
function appendHearingPrompt() {
  const li = document.createElement('li');
  li.className = 'check check--info';

  const body = document.createElement('div');
  body.className = 'check__body';

  const label = document.createElement('p');
  label.className = 'check__label';
  label.textContent = 'Did you actually hear that?';

  const detail = document.createElement('p');
  detail.className = 'check__detail';
  detail.textContent = 'The engine played the sentence — only you can confirm the speakers.';

  const actions = document.createElement('div');
  actions.className = 'check__actions';

  const yes = document.createElement('button');
  yes.type = 'button';
  yes.className = 'btn btn--ghost';
  yes.textContent = 'Yes, I heard it';

  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'btn btn--ghost';
  no.textContent = 'No, silent';

  actions.append(yes, no);
  body.append(label, detail, actions);
  li.append(body);
  els.checksList.append(li);

  yes.addEventListener('click', () => {
    li.className = 'check check--pass';
    label.textContent = 'Speakers confirmed';
    detail.textContent = 'You heard April, so spoken replies work end to end on this device.';
    actions.remove();
    els.voiceCheckTag.textContent = 'voice ready';
    els.voiceCheckTag.dataset.on = 'true';
    toast('Voice check passed.');
  });

  no.addEventListener('click', () => {
    li.className = 'check check--fail';
    label.textContent = 'No sound reached you';
    detail.textContent = 'The browser played audio, so the app is fine — the problem is output.';
    actions.remove();
    const fix = document.createElement('p');
    fix.className = 'check__fix';
    fix.textContent = 'Fix: raise system volume, check the output device (headphones vs speakers), unmute this tab, and on iPhone turn off Silent Mode.';
    body.append(fix);
  });
}

async function handleVoiceCheck() {
  if (els.runVoiceCheck.disabled) return;

  els.runVoiceCheck.disabled = true;
  els.voiceCheckTag.textContent = 'running';
  els.voiceCheckTag.dataset.on = 'false';

  const working = document.createElement('li');
  working.className = 'check check--info';
  working.innerHTML = '<span class="check__dot"></span><div class="check__body"><p class="check__label">Testing microphone and speech…</p><p class="check__detail">Allow the microphone if your browser asks, and stay quiet for a moment.</p></div>';
  els.checksList.innerHTML = '';
  els.checksList.append(working);

  // A live wake-word session would block the recognition probe.
  interrupt();

  try {
    const { results, summary } = await runVoiceCheck({ settings: state.settings });
    renderChecks(results, summary);
    if (results.some((row) => row.id === 'tts-speak' && row.status !== 'fail')) {
      appendHearingPrompt();
    }
  } catch (error) {
    renderChecks(
      [{ id: 'crash', status: 'fail', label: 'Voice check failed to run', detail: String(error?.message || error) }],
      { pass: 0, warn: 0, fail: 1 }
    );
  } finally {
    els.runVoiceCheck.disabled = false;
    armWakeIfEnabled();
  }
}

function openVoiceCheck() {
  if (els.sheet.getAttribute('aria-hidden') === 'true') openSheet();
  setTimeout(() => {
    els.voiceCheckGroup?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, 320);
}

function wireVoiceCheck() {
  els.runVoiceCheck.addEventListener('click', handleVoiceCheck);

  els.speakSample.addEventListener('click', () => {
    speaker.unlock();
    speaker.speak(
      `This is ${state.settings.name || 'April'}. If you can hear this, my voice works.`,
      { interrupt: true }
    );
  });

  els.alertAction.addEventListener('click', openVoiceCheck);
  els.alertClose.addEventListener('click', () => { els.alertBar.hidden = true; });
}

function evaluateEnvironment() {
  const issues = environmentIssues();
  if (!issues.length) {
    els.alertBar.hidden = true;
    return;
  }
  els.alertText.textContent = issues.join(' ');
  els.alertBar.hidden = false;
}

function init() {
  syncSettingsUI();
  describeSupport();
  setupEvents();
  wireSettings();
  wireVoiceCheck();
  setupInstall();
  setupConnectivity();
  setupServiceWorker();
  restoreSession();

  const repairNotice = takeMigrationNotice();
  if (repairNotice) {
    addMessage('system', repairNotice);
    toast(repairNotice, 7000);
  }

  evaluateEnvironment();

  setMode('idle');
  els.statusText.textContent = 'All systems online';
  setTimeout(() => {
    if (state.mode === 'idle' && els.statusText.textContent === 'All systems online') {
      setMode('idle');
      armWakeIfEnabled();
    }
  }, 2400);

  renderStats();
  updateStopButton();

  if (new URLSearchParams(location.search).get('listen') === '1') {
    setTimeout(() => startListening(), 700);
  }
}

init();
