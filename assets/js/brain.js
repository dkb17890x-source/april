/* Model client. Works with any OpenAI-compatible /chat/completions endpoint,
   including streaming. The key never leaves this device except to that URL. */

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    keyPlaceholder: 'AIza…',
    noteHtml: 'Get a Gemini key in <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>, then paste it below. gemini-3.8-flash is the fast default; gemini-3.5-flash-lite is cheaper.'
  },
  openai: {
    label: 'OpenAI',
    base: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyPlaceholder: 'sk-…',
    noteHtml: 'A key from <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">platform.openai.com</a>.'
  },
  custom: {
    label: 'Custom endpoint',
    base: '',
    model: '',
    keyPlaceholder: 'your key',
    noteHtml: 'Any service that speaks the OpenAI chat completions format.'
  }
};

export const DEFAULT_BASE = PROVIDERS.gemini.base;
export const DEFAULT_MODEL = PROVIDERS.gemini.model;

/** Which preset an endpoint belongs to, for the settings picker. */
export function providerForBase(base) {
  const normalized = String(base || '').trim();
  if (!normalized) return 'custom';
  if (/generativelanguage\.googleapis\.com/.test(normalized)) return 'gemini';
  if (/^https?:\/\/api\.openai\.com/.test(normalized)) return 'openai';
  return 'custom';
}

export function buildSystemPrompt(settings, facts) {
  const name = settings.name?.trim() || 'April';
  const lines = [
    `You are ${name}, a voice assistant in the spirit of JARVIS: calm, precise, quietly warm, with a dry sense of humour when it fits.`,
    'You are speaking out loud to one person through their device, so write for the ear:',
    '- Keep most answers to one to three short sentences. Expand only when asked to explain.',
    '- Never use markdown, bullet lists, headings, emoji, or code blocks unless the user explicitly asks for code.',
    '- Write numbers, dates and units the way a person says them.',
    '- Ask a short follow-up question when the request is genuinely ambiguous; otherwise just help.',
    `- You have device abilities the app performs for you (timers, remembering facts, weather, opening sites, maths, dice). If the user asks for one and you get the request instead, answer helpfully and keep it brief.`,
    `- If you do not know something or cannot do it, say so in one sentence and suggest the closest thing you can do.`,
    '- Match the language the user speaks to you in.'
  ];

  if (settings.userName?.trim()) {
    lines.push(`- The user's name is ${settings.userName.trim()}; use it occasionally, not in every reply.`);
  }
  if (facts?.length) {
    lines.push('- Things you have been asked to remember about the user:');
    facts.forEach((fact) => lines.push(`  • ${fact}`));
  }
  if (settings.persona?.trim()) {
    lines.push(`- Extra instructions from the user: ${settings.persona.trim()}`);
  }
  return lines.join('\n');
}

export class ApiError extends Error {
  constructor(message, { status = 0, detail = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

function normalizeBase(base) {
  const trimmed = String(base || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_BASE;
  if (/\/chat\/completions$/.test(trimmed)) return trimmed.replace(/\/chat\/completions$/, '');
  return trimmed;
}

function describeFailure(status, body) {
  let detail = '';
  try {
    const parsed = JSON.parse(body);
    detail = parsed?.error?.message || parsed?.message || '';
  } catch {
    detail = String(body || '').slice(0, 180);
  }
  const suffix = detail ? ` — ${detail}` : '';

  if (status === 401 || status === 403) return new ApiError(`That API key was rejected${suffix}`, { status, detail });
  if (status === 404) return new ApiError(`Endpoint or model not found${suffix}`, { status, detail });
  if (status === 429) return new ApiError(`Rate limited by the provider${suffix}`, { status, detail });
  if (status >= 500) return new ApiError(`The provider had a problem (${status})${suffix}`, { status, detail });
  if (status === 0) return new ApiError(detail || 'Could not reach the endpoint', { status, detail });
  return new ApiError(`Request failed (${status})${suffix}`, { status, detail });
}

function endpoint(settings) {
  return `${normalizeBase(settings.apiBase)}/chat/completions`;
}

function headers(settings) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${settings.apiKey.trim()}`
  };
}

export function hasModel(settings) {
  return Boolean(settings.apiKey?.trim());
}

/** Async generator yielding text deltas. */
export async function* streamChat({ settings, messages, signal, maxTokens = 500 }) {
  if (!hasModel(settings)) throw new ApiError('No API key configured');

  let response;
  try {
    response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: headers(settings),
      signal,
      body: JSON.stringify({
        model: settings.apiModel?.trim() || DEFAULT_MODEL,
        messages,
        temperature: 0.7,
        max_tokens: maxTokens,
        stream: true
      })
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError(
      'Could not reach that endpoint. Check the URL, your connection, and that the API allows browser requests (CORS).',
      { status: 0, detail: String(error?.message || '') }
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw describeFailure(response.status, body);
  }

  const type = response.headers.get('content-type') || '';

  if (!type.includes('event-stream') || !response.body) {
    const data = await response.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text === 'string') {
      yield text;
      return;
    }
    throw new ApiError('The provider returned an unexpected response shape.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') return;
      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta;
        const piece = delta?.content;
        if (typeof piece === 'string' && piece) yield piece;
      } catch {
        /* partial frames are expected; ignore */
      }
    }
  }
}

/** Quick round-trip to verify endpoint, key and model. */
export async function testConnection(settings) {
  if (!hasModel(settings)) return { ok: false, message: 'Add an API key first.' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(endpoint(settings), {
      method: 'POST',
      headers: headers(settings),
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.apiModel?.trim() || DEFAULT_MODEL,
        messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
        max_tokens: 12,
        stream: false
      })
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      const error = describeFailure(response.status, body);
      return { ok: false, message: error.message };
    }

    const data = await response.json().catch(() => null);
    const model = data?.model || settings.apiModel;
    return { ok: true, message: `Linked to ${model}.` };
  } catch (error) {
    if (error?.name === 'AbortError') return { ok: false, message: 'Timed out after 20s.' };
    return {
      ok: false,
      message: error?.message || 'Could not reach the endpoint.'
    };
  } finally {
    clearTimeout(timeout);
  }
}
