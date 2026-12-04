/* Built-in voice diagnostics.

   Answers one question: in THIS browser, do listening and speaking actually
   work — and if not, which half is broken and what fixes it. Every probe is
   time-boxed, so a dead engine reports a failure instead of hanging the UI. */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const RECOGNITION_FIXES = {
  network: 'Chrome sends audio to Google for recognition. Check your connection, try another network, or type instead.',
  'not-allowed': 'Allow microphone access from the address-bar icon, then run the check again.',
  'service-not-allowed': 'This site is blocked from the microphone or the speech service. Allow it in browser settings.',
  'audio-capture': 'No usable microphone was found. Plug one in or pick the right input device.',
  'start-failed': 'Another listening session is already active. Switch off the wake word, then retry.',
  'language-not-supported': 'Install a speech language pack for this language, or choose another language in settings.',
  'bad-grammar': 'The speech engine rejected this language configuration.'
};

/** Resolve once the browser has published its voice list (Chrome is async). */
async function ensureVoices(synth) {
  let voices = synth.getVoices() || [];
  if (voices.length) return voices;

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', finish, { once: true });
      } else {
        synth.onvoiceschanged = finish;
      }
    } catch {
      /* ignore */
    }
    setTimeout(finish, 2500);
  });

  return synth.getVoices() || [];
}

function speakProbe(synth, Utterance, settings, voices) {
  return new Promise((resolve) => {
    const utter = new Utterance('April voice check. One, two, three.');
    const lang = String(settings.lang || 'en-US').slice(0, 2).toLowerCase();
    const chosen =
      voices.find((voice) => voice.voiceURI === settings.voiceURI)
      || voices.find((voice) => voice.lang?.toLowerCase().startsWith(lang))
      || voices[0]
      || null;

    if (chosen) {
      utter.voice = chosen;
      utter.lang = chosen.lang;
    }
    utter.rate = Number(settings.rate) || 1;
    utter.pitch = Number(settings.pitch) || 1;
    utter.volume = 1;

    let started = false;
    let startAt = 0;
    let settled = false;
    let timer = null;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { synth.cancel(); } catch { /* noop */ }
      resolve(payload);
    };

    utter.onstart = () => {
      started = true;
      startAt = performance.now();
    };
    utter.onend = () => finish({
      started: true,
      ended: true,
      voice: chosen?.name || 'the default voice',
      ms: started ? performance.now() - startAt : 0
    });
    utter.onerror = (event) => finish({
      started,
      ended: false,
      error: event?.error || 'unknown',
      voice: chosen?.name
    });

    timer = setTimeout(() => finish({ started, ended: false, timeout: true, voice: chosen?.name }), 9000);

    try {
      // Chrome can be left paused after an earlier cancel.
      if (synth.paused) synth.resume();
      synth.speak(utter);
    } catch (error) {
      finish({ started: false, ended: false, error: String(error?.message || error) });
    }
  });
}

function recognitionProbe(Recognition, lang) {
  return new Promise((resolve) => {
    const result = { started: false, audio: false, transcript: '', error: null };
    let recognition = null;
    let timer = null;
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { recognition?.abort(); } catch { /* noop */ }
      resolve(result);
    };

    try {
      recognition = new Recognition();
    } catch {
      resolve({ ...result, error: 'init' });
      return;
    }

    recognition.lang = lang || 'en-US';
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => { result.started = true; };
    recognition.onaudiostart = () => { result.audio = true; };
    recognition.onresult = (event) => {
      result.transcript = event?.results?.[0]?.[0]?.transcript?.trim() || '';
      finish();
    };
    recognition.onerror = (event) => {
      result.error = event?.error || 'unknown';
      finish();
    };
    recognition.onend = () => { setTimeout(finish, 120); };

    timer = setTimeout(finish, 7000);

    try {
      recognition.start();
    } catch {
      result.error = 'start-failed';
      finish();
    }
  });
}

async function audioProbe() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) {
    return {
      status: 'warn',
      label: 'Audio output',
      detail: 'This browser has no Web Audio, so output could not be tested.',
      fix: 'Use a modern browser.'
    };
  }

  let ctx = null;
  try {
    ctx = new Ctx();
    await ctx.resume().catch(() => undefined);

    const before = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.04;
    osc.type = 'sine';
    osc.frequency.value = 720;
    osc.connect(gain).connect(ctx.destination);
    osc.start();

    await wait(260);
    const advanced = ctx.currentTime > before + 0.1;
    const state = ctx.state;

    try {
      osc.stop();
      osc.disconnect();
      ctx.close();
    } catch { /* noop */ }

    if (advanced && state === 'running') {
      return { status: 'pass', label: 'Audio output', detail: 'The audio engine is running and played a short tone.' };
    }
    return {
      status: 'warn',
      label: 'Audio output',
      detail: `The audio engine is ${state}.`,
      fix: 'Tap the page once, then run the check again — browsers hold audio until you interact.'
    };
  } catch (error) {
    try { ctx?.close(); } catch { /* noop */ }
    return {
      status: 'warn',
      label: 'Audio output',
      detail: `Could not start audio: ${error?.message || error}`,
      fix: 'Check that this tab is not muted and that an output device is connected.'
    };
  }
}

/**
 * Run every probe. Safe to call in browsers lacking every API.
 * @returns {Promise<{results: Array, summary: {pass: number, warn: number, fail: number}}>}
 */
export async function runVoiceCheck({ settings = {} } = {}) {
  const results = [];
  const add = (row) => {
    results.push(row);
    return row;
  };

  const lang = settings.lang || 'en-US';
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;

  add(window.isSecureContext === false
    ? {
      id: 'secure',
      status: 'fail',
      label: 'Secure connection',
      detail: 'Voice features need HTTPS (or localhost).',
      fix: 'Open the https:// address, or test from localhost.'
    }
    : {
      id: 'secure',
      status: 'pass',
      label: 'Secure connection',
      detail: location.protocol === 'https:' ? 'Served over HTTPS.' : 'Running on a local address.'
    });

  const ttsApi = Boolean(synth && Utterance);
  add(ttsApi
    ? { id: 'tts-api', status: 'pass', label: 'Speech synthesis', detail: 'The browser can speak.' }
    : {
      id: 'tts-api',
      status: 'fail',
      label: 'Speech synthesis',
      detail: 'This browser has no speech synthesis, so April cannot talk.',
      fix: 'Use Chrome, Edge or Safari.'
    });

  if (ttsApi) {
    const voices = await ensureVoices(synth);
    add(voices.length
      ? { id: 'tts-voices', status: 'pass', label: 'Installed voices', detail: `${voices.length} voice${voices.length === 1 ? '' : 's'} available.` }
      : {
        id: 'tts-voices',
        status: 'warn',
        label: 'Installed voices',
        detail: 'The browser reports no voices.',
        fix: 'Voices often appear after the first interaction. If this stays empty, install a system voice.'
      });

    const probe = await speakProbe(synth, Utterance, { ...settings, lang }, voices);

    if (probe.started && probe.ended) {
      add({
        id: 'tts-speak',
        status: 'pass',
        label: 'Speaking',
        detail: `Played a sentence in ${(probe.ms / 1000).toFixed(1)}s using ${probe.voice}.`
      });
    } else if (probe.started) {
      add({
        id: 'tts-speak',
        status: 'warn',
        label: 'Speaking',
        detail: 'Audio started but never finished — the speech engine is stalling.',
        fix: 'Reload the page and retry. Long sessions in older Chrome can leave synthesis stuck.'
      });
    } else {
      add({
        id: 'tts-speak',
        status: 'fail',
        label: 'Speaking',
        detail: 'The browser accepted the text but never started audio.',
        fix: 'Tap the page first (browsers block audio until you interact), then run the check again. If it stays silent, install a system voice or switch browser.'
      });
    }
  }

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  add(Recognition
    ? { id: 'sr-api', status: 'pass', label: 'Speech recognition', detail: 'The browser supports listening.' }
    : {
      id: 'sr-api',
      status: 'fail',
      label: 'Speech recognition',
      detail: 'This browser cannot transcribe speech.',
      fix: 'Chrome, Edge and Safari can listen; Firefox cannot. Typing still works everywhere.'
    });

  let deviceReady = false;

  if (!navigator.mediaDevices?.getUserMedia) {
    add({
      id: 'mic-device',
      status: Recognition ? 'warn' : 'fail',
      label: 'Microphone access',
      detail: 'This browser does not expose microphone access to the page.',
      fix: 'Use Chrome, Edge or Safari.'
    });
  } else {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const track = stream.getAudioTracks()[0];
      const label = track?.label?.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || 'the default microphone';
      deviceReady = true;
      stream.getTracks().forEach((item) => item.stop());
      add({ id: 'mic-device', status: 'pass', label: 'Microphone access', detail: `Opened ${label}.` });
    } catch (error) {
      const name = error?.name || 'Error';
      const detail = name === 'NotAllowedError'
        ? 'Permission was denied.'
        : name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'No microphone was found.'
          : name === 'NotReadableError'
            ? 'The microphone is already in use by another app.'
            : `Could not open the microphone (${name}).`;

      add({
        id: 'mic-device',
        status: 'fail',
        label: 'Microphone access',
        detail,
        fix: name === 'NotAllowedError'
          ? 'Click the padlock in the address bar, allow Microphone, then reload.'
          : name === 'NotReadableError'
            ? 'Close whatever else is using the mic (call, Zoom, another tab), then retry.'
            : 'Connect or enable a microphone in your system sound settings.'
      });
    }
  }

  if (Recognition && deviceReady) {
    const probe = await recognitionProbe(Recognition, lang);

    if (probe.transcript) {
      add({ id: 'sr-listen', status: 'pass', label: 'Listening', detail: `Heard “${probe.transcript}”.` });
    } else if (probe.error && probe.error !== 'no-speech' && probe.error !== 'aborted') {
      add({
        id: 'sr-listen',
        status: 'fail',
        label: 'Listening',
        detail: `The engine returned “${probe.error}”.`,
        fix: RECOGNITION_FIXES[probe.error]
      });
    } else if (probe.started && probe.audio) {
      add({
        id: 'sr-listen',
        status: 'warn',
        label: 'Listening',
        detail: 'The microphone opened but nothing was recognised.',
        fix: 'Run the check again and say a few words out loud.'
      });
    } else if (probe.started) {
      add({
        id: 'sr-listen',
        status: 'warn',
        label: 'Listening',
        detail: 'The engine started but never opened the microphone.',
        fix: 'Check your system input device, then try again.'
      });
    } else {
      add({
        id: 'sr-listen',
        status: 'fail',
        label: 'Listening',
        detail: 'The recognition engine never started.',
        fix: 'Reload the page and retry. Another tab may be holding the microphone.'
      });
    }
  }

  add(await audioProbe());

  const summary = results.reduce((totals, row) => {
    if (row.status === 'pass' || row.status === 'warn' || row.status === 'fail') totals[row.status] += 1;
    return totals;
  }, { pass: 0, warn: 0, fail: 0 });

  return { results, summary, canSpeak: ttsApi };
}

/** Cheap, no-permission checks suitable for page load. */
export function environmentIssues() {
  const issues = [];
  if (window.isSecureContext === false) {
    issues.push('Voice needs an HTTPS or localhost address.');
  }
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) {
    issues.push('This browser cannot speak replies aloud.');
  }
  if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    issues.push('This browser cannot listen — typing still works.');
  }
  return issues;
}
