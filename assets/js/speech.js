/* Speech in and out: Web Speech recognition + synthesis, with a
   sentence-queue so April can start talking before the answer is done. */

/* ------------------------------------------------------------------ */
/* Text to speech                                                      */
/* ------------------------------------------------------------------ */

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

class Speaker {
  constructor() {
    this.supported = Boolean(synth && 'SpeechSynthesisUtterance' in window);
    this.voices = [];
    this.voice = null;
    this.rate = 1;
    this.pitch = 1;
    this.lang = 'en-US';
    this.queue = [];
    this.speaking = false;
    this.onStart = null;
    this.onEnd = null;
    this._keepAlive = null;
    this._unlocked = false;

    if (this.supported) {
      this.refresh();
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', () => this.refresh());
      } else {
        synth.onvoiceschanged = () => this.refresh();
      }
    }
  }

  refresh() {
    if (!this.supported) return this.voices;
    const list = synth.getVoices() || [];
    this.voices = list.slice().sort((a, b) => {
      const score = (v) => (v.localService ? 0 : 4) + (v.lang?.startsWith('en') ? 0 : 2);
      return score(a) - score(b);
    });
    if (!this.voice || !this.voices.includes(this.voice)) {
      this.voice = this.pick(this.voiceURI, this.lang);
    }
    return this.voices;
  }

  pick(preferredURI, lang = 'en-US') {
    if (!this.voices.length) return null;
    if (preferredURI) {
      const exact = this.voices.find((v) => v.voiceURI === preferredURI);
      if (exact) return exact;
    }
    const base = lang.split('-')[0].toLowerCase();
    const sameLang = this.voices.filter((v) => v.lang?.toLowerCase().startsWith(base));
    const pool = sameLang.length ? sameLang : this.voices;
    const wanted = [
      'natural', 'aria', 'jenny', 'samantha', 'zira', 'susan', 'serena',
      'female', 'google uk english female', 'google us english', 'ava', 'allison'
    ];
    for (const needle of wanted) {
      const hit = pool.find((v) => v.name.toLowerCase().includes(needle));
      if (hit) return hit;
    }
    return pool[0];
  }

  /**
   * iOS and some Android browsers keep speech silent until an utterance is
   * created inside a user gesture. Call this from the first tap/keypress.
   */
  unlock() {
    if (!this.supported || this._unlocked) return;
    this._unlocked = true;
    try {
      const primer = new SpeechSynthesisUtterance(' ');
      primer.volume = 0;
      synth.speak(primer);
      if (synth.paused) synth.resume();
    } catch {
      /* nothing to unlock */
    }
  }

  configure({ voiceURI, rate, pitch, lang } = {}) {
    if (typeof rate === 'number') this.rate = Math.min(2, Math.max(0.5, rate));
    if (typeof pitch === 'number') this.pitch = Math.min(2, Math.max(0.5, pitch));
    if (lang) this.lang = lang;
    this.voiceURI = voiceURI ?? this.voiceURI;
    if (this.supported) {
      this.voice = this.pick(this.voiceURI, this.lang);
      if (!this.voice) this.refresh();
    }
  }

  /** Strip anything that should not be read out loud. */
  static clean(text) {
    return String(text)
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_#>|]+/g, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/\s*\n+\s*/g, '. ')
      .replace(/\s{2,}/g, ' ')
      .replace(/\.\s*\./g, '.')
      .trim();
  }

  speak(text, { interrupt = false, onDone = null } = {}) {
    const clean = Speaker.clean(text);
    if (!this.supported || !clean) {
      onDone?.();
      return;
    }
    if (interrupt) this.cancel();
    this.queue.push({ text: clean, onDone });
    this._pump();
  }

  cancel() {
    this.queue = [];
    if (this.supported) {
      try { synth.cancel(); } catch { /* noop */ }
    }
    this._setSpeaking(false);
  }

  _setSpeaking(value) {
    if (this.speaking === value) return;
    this.speaking = value;
    if (value) this.onStart?.();
    else this.onEnd?.();
  }

  _pump() {
    if (!this.supported || this.speaking) return;
    const job = this.queue.shift();
    if (!job) {
      this._setSpeaking(false);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(job.text);
    utterance.voice = this.voice || null;
    utterance.lang = this.voice?.lang || this.lang;
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;
    utterance.volume = 1;

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      job.onDone?.();
      this._setSpeaking(false);
      this._pump();
    };

    utterance.onstart = () => this._setSpeaking(true);
    utterance.onend = finish;
    utterance.onerror = (event) => {
      if (event?.error === 'interrupted' || event?.error === 'canceled') {
        settled = true;
        return;
      }
      finish();
    };

    this._setSpeaking(true);
    try {
      if (synth.paused) synth.resume();
      synth.speak(utterance);
    } catch {
      finish();
    }

    // Chrome stops long utterances after ~15s unless nudged.
    if (!this._keepAlive) {
      this._keepAlive = setInterval(() => {
        if (!this.speaking) {
          clearInterval(this._keepAlive);
          this._keepAlive = null;
          return;
        }
        try {
          if (synth.paused) synth.resume();
        } catch { /* noop */ }
      }, 4000);
    }
  }
}

export const speaker = new Speaker();

/* ------------------------------------------------------------------ */
/* Speech recognition                                                  */
/* ------------------------------------------------------------------ */

const Recognition = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

export class Listener {
  constructor({ lang = 'en-US', wakeWord = 'april' } = {}) {
    this.supported = Boolean(Recognition);
    this.lang = lang;
    this.wakeWord = wakeWord;
    this.recognition = null;
    this.active = false;
    this.wake = false;
    this.manualStop = true;
    this.hotUntil = 0;
    this.restartTimer = null;
    this.handlers = null;
    this.failures = 0;
  }

  setLang(lang) {
    this.lang = lang || 'en-US';
  }

  setWakeWord(word) {
    this.wakeWord = String(word || 'april').trim().toLowerCase() || 'april';
  }

  start(options = {}) {
    if (!this.supported) {
      options.onError?.({ code: 'unsupported' });
      return false;
    }
    if (this.active) return true;

    this.handlers = options;
    this.wake = Boolean(options.wake);
    this.manualStop = false;
    clearTimeout(this.restartTimer);

    const recognition = new Recognition();
    recognition.lang = this.lang;
    recognition.continuous = this.wake;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.active = true;
      this.failures = 0;
      this.handlers?.onStart?.();
    };

    recognition.onresult = (event) => {
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) final += transcript;
        else interim += transcript;
      }
      if (interim) this.handlers?.onInterim?.(interim.trim());

      if (!final.trim()) return;
      const text = final.trim();

      if (!this.wake) {
        this.handlers?.onFinal?.(text);
        this.stop();
        return;
      }

      const command = this._extractCommand(text);
      if (command) {
        this.handlers?.onFinal?.(command);
      }
    };

    recognition.onerror = (event) => {
      const code = event?.error || 'unknown';
      if (code === 'no-speech' || code === 'aborted') return;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this.stop();
        this.handlers?.onError?.({ code: 'denied' });
        return;
      }
      this.failures += 1;
      this.handlers?.onError?.({ code, retryable: this.wake && this.failures < 3 });
      if (!this.wake) this.stop();
    };

    recognition.onend = () => {
      this.active = false;
      if (this.wake && !this.manualStop) {
        this.restartTimer = setTimeout(() => {
          if (!this.active && !this.manualStop) this.start(this.handlers || {});
        }, 500);
        return;
      }
      this.handlers?.onEnd?.();
    };

    this.recognition = recognition;
    try {
      recognition.start();
      return true;
    } catch {
      this.active = false;
      this.handlers?.onError?.({ code: 'start-failed' });
      return false;
    }
  }

  _extractCommand(text) {
    const lower = text.toLowerCase();
    const word = this.wakeWord;
    const aliases = [`hey ${word}`, `ok ${word}`, `okay ${word}`, `hi ${word}`, word];
    for (const alias of aliases) {
      const index = lower.indexOf(alias);
      if (index === -1) continue;
      const before = index === 0 ? ' ' : lower[index - 1];
      const after = lower[index + alias.length] ?? ' ';
      const boundary = /[^a-z]/i.test(before) && /[^a-z]/i.test(after);
      if (!boundary) continue;

      const rest = text.slice(index + alias.length).replace(/^[\s,.:;!?-]+/, '').trim();
      if (rest.length > 1) {
        this.hotUntil = 0;
        return rest;
      }
      this.hotUntil = Date.now() + 12000;
      this.handlers?.onWake?.();
      return null;
    }
    if (Date.now() < this.hotUntil) {
      this.hotUntil = 0;
      return text.replace(/^[\s,.:;!?-]+/, '').trim();
    }
    return null;
  }

  /** User-initiated stop: ends the session and does not auto-restart. */
  stop() {
    this.manualStop = true;
    clearTimeout(this.restartTimer);
    if (this.recognition) {
      try { this.recognition.stop(); } catch { /* noop */ }
    }
    this.active = false;
  }

  /** Hard abort (interrupting April mid-sentence). */
  abort() {
    this.manualStop = true;
    clearTimeout(this.restartTimer);
    if (this.recognition) {
      try { this.recognition.abort(); } catch { /* noop */ }
    }
    this.active = false;
  }

  /** Keep the wake-word loop running after it was aborted. */
  resume(options) {
    if (this.active) return true;
    return this.start(options);
  }
}

/* ------------------------------------------------------------------ */
/* Small synthesised cues (no audio files needed)                      */
/* ------------------------------------------------------------------ */

let audioContext = null;

export function playCue(kind = 'listening') {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioContext) audioContext = new Ctx();
    if (audioContext.state === 'suspended') audioContext.resume();

    const now = audioContext.currentTime;
    const notes = kind === 'done' ? [660, 880, 1180] : kind === 'error' ? [320, 240] : [880, 1180];
    notes.forEach((frequency, index) => {
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      const start = now + index * 0.09;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gain).connect(audioContext.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    /* audio is a nicety, never a blocker */
  }
}
