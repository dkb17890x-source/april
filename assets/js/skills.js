/* On-device skills. These run instantly, work offline, and are checked
   before the language model gets a turn. */

const SITES = {
  youtube: 'https://www.youtube.com',
  google: 'https://www.google.com',
  github: 'https://github.com',
  gmail: 'https://mail.google.com',
  mail: 'https://mail.google.com',
  maps: 'https://maps.google.com',
  'google maps': 'https://maps.google.com',
  wikipedia: 'https://wikipedia.org',
  spotify: 'https://open.spotify.com',
  netflix: 'https://www.netflix.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  instagram: 'https://www.instagram.com',
  reddit: 'https://www.reddit.com',
  amazon: 'https://www.amazon.com',
  whatsapp: 'https://web.whatsapp.com',
  chatgpt: 'https://chatgpt.com',
  calendar: 'https://calendar.google.com',
  drive: 'https://drive.google.com',
  news: 'https://news.google.com',
  weather: 'https://weather.com'
};

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90,
  'a couple': 2, couple: 2, half: 0.5, 'a': 1, an: 1
};

const JOKES = [
  'I would tell you a joke about UDP, but you might not get it.',
  'I asked the thermostat for a joke. It said the humour was on the rise.',
  'My last owner asked me to be more human. I told him I was already running on caffeine and bad sleep.',
  'There are two hard problems in computing: cache invalidation, naming things, and off-by-one errors.',
  'I am not saying you are predictable, but I had your next question queued up already.'
];

function normalise(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(word) {
  return word.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/* ------------------------------- maths ------------------------------- */

function evaluateMath(expression) {
  let expr = String(expression)
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\bx\b/g, '*')
    .replace(/\bplus\b/g, '+')
    .replace(/\bminus\b/g, '-')
    .replace(/\btimes\b/g, '*')
    .replace(/\bmultiplied by\b/g, '*')
    .replace(/\bdivided by\b/g, '/')
    .replace(/\bover\b/g, '/')
    .replace(/\bto the power of\b/g, '**')
    .replace(/\bsquared\b/g, '**2')
    .replace(/\bcubed\b/g, '**3')
    .replace(/[?=]/g, '')
    .trim();

  // "12% of 340" / "12 percent of 340"
  expr = expr.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)\s*(?:of|off)\s*(\d+(?:\.\d+)?)/g, '($1/100)*$2');
  expr = expr.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent)/g, '($1/100)');

  if (!expr || !/[0-9]/.test(expr)) return null;
  if (!/^[\d\s+\-*/().]+$/.test(expr)) return null;

  try {
    // Sanitised above to digits and operators only.
    const value = Function(`"use strict"; return (${expr});`)();
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    const rounded = Math.round(value * 1e6) / 1e6;
    const formatted = Number.isInteger(rounded)
      ? rounded.toLocaleString()
      : rounded.toLocaleString(undefined, { maximumFractionDigits: 4 });
    return { value: rounded, formatted };
  } catch {
    return null;
  }
}

/* ------------------------------ durations ---------------------------- */

function parseDuration(text) {
  const wordPattern = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|');
  const match = text.match(
    new RegExp(`(\\d+(?:\\.\\d+)?|${wordPattern})\\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)\\b`, 'i')
  );
  if (!match) return null;

  const raw = match[1];
  const amount = /^\d/.test(raw) ? parseFloat(raw) : NUMBER_WORDS[raw];
  if (!amount || amount <= 0) return null;

  const unit = match[2].toLowerCase();
  const seconds = unit.startsWith('sec') ? amount
    : unit.startsWith('min') ? amount * 60
      : unit.startsWith('hour') || unit.startsWith('hr') ? amount * 3600
        : amount * 86400;

  return { seconds: Math.round(seconds), amount, unit };
}

function humanDuration(seconds) {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  if (seconds < 3600) {
    const mins = Math.round(seconds / 60);
    return `${mins} minute${mins === 1 ? '' : 's'}`;
  }
  const hours = Math.round((seconds / 3600) * 10) / 10;
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

/* ------------------------------- weather ----------------------------- */

const WMO = {
  0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast',
  45: 'foggy', 48: 'freezing fog', 51: 'light drizzle', 53: 'drizzle',
  55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers',
  85: 'snow showers', 86: 'heavy snow showers',
  95: 'a thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail'
};

function getPosition(timeout = 9000) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not available on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve(position.coords),
      (error) => reject(new Error(error.code === 1
        ? 'I need location permission for that.'
        : 'I could not get your location.')),
      { timeout, maximumAge: 600000, enableHighAccuracy: false }
    );
  });
}

async function weatherReport() {
  const coords = await getPosition();
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', coords.latitude.toFixed(3));
  url.searchParams.set('longitude', coords.longitude.toFixed(3));
  url.searchParams.set('current', 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m');
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,precipitation_probability_max');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('forecast_days', '1');

  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('The weather service did not answer.');

  const data = await response.json();
  const current = data.current || {};
  const daily = data.daily || {};
  const temp = Math.round(current.temperature_2m);
  const feels = Math.round(current.apparent_temperature);
  const condition = WMO[current.weather_code] || 'unsettled';
  const high = Math.round(daily.temperature_2m_max?.[0]);
  const low = Math.round(daily.temperature_2m_min?.[0]);
  const rain = daily.precipitation_probability_max?.[0];
  const area = (data.timezone || '').split('/').pop()?.replace(/_/g, ' ');

  const parts = [
    `${condition.charAt(0).toUpperCase()}${condition.slice(1)} and ${temp} degrees${area ? ` in ${area}` : ''}`,
    `feels like ${feels}`
  ];
  if (Number.isFinite(high) && Number.isFinite(low)) parts.push(`high of ${high}, low of ${low}`);
  if (Number.isFinite(rain) && rain > 20) parts.push(`${rain} percent chance of precipitation`);

  return `${parts.join('. ')}.`;
}

/* ------------------------------- skills ------------------------------ */

const SKILLS = [
  {
    id: 'capabilities',
    match: (t) => /\b(what can you do|what are you capable of|your abilities|capabilities|^help$|how do i use you)\b/.test(t),
    run: (t, { settings }) => ({
      text: `Quite a lot, within reach. I can hold a conversation and explain things, set and fire timers, remember facts for you, do arithmetic, check the weather, roll dice, and open sites like YouTube or your calendar. ${settings.apiKey ? 'My model is linked, so questions are fair game.' : 'Link a model in settings and I can answer anything, not just commands.'}`
    })
  },
  {
    id: 'identity',
    match: (t) => /\b(who are you|what'?s your name|introduce yourself|what are you)\b/.test(t),
    run: (t, { settings }) => ({
      text: `I'm ${settings.name || 'April'} — a voice interface that lives in this browser. I listen, think with the model you link, and speak back. Nothing about you leaves this device.`
    })
  },
  {
    id: 'greeting',
    match: (t) => /^(hi|hii|hello|hey|yo|hiya|namaste|good (morning|afternoon|evening|night))\b[\s.!?]*$/.test(t),
    run: (t, { settings, facts }) => {
      const name = settings.userName?.trim();
      const hour = new Date().getHours();
      const period = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
      return {
        text: name
          ? `Good ${period}, ${name}. I'm listening.`
          : `Good ${period}. ${settings.name || 'April'} here${facts.length ? ', memory loaded' : ''}. What do you need?`
      };
    }
  },
  {
    id: 'time',
    match: (t) => /\b(the time|time is it|current time|what time)\b/.test(t) && !/\btimer\b/.test(t),
    run: () => ({
      text: `It's ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`
    })
  },
  {
    id: 'date',
    match: (t) => /\b(what'?s the date|what is the date|today'?s date|what day is it|what'?s today)\b/.test(t),
    run: () => ({
      text: `Today is ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`
    })
  },
  {
    id: 'timer',
    match: (t) => /\btimers?\b/.test(t) || /\bremind me in\b/.test(t),
    run: (t, { text, timers }) => {
      if (/\b(cancel|stop|clear|kill)\b/.test(t) && /\b(timer|timers)\b/.test(t)) {
        const id = t.match(/#?(\d+)/)?.[1];
        return { text: id ? `Cancelling timer ${id}.` : 'All timers cancelled.', action: { type: 'cancelTimer', id } };
      }
      if (/\b(list|what|how many)\b.{0,16}timers?\b/.test(t)) {
        const active = Array.isArray(timers) ? timers : [];
        if (!active.length) return { text: 'Nothing is counting down right now.' };
        const soonest = active.slice().sort((a, b) => a.due - b.due)[0];
        const mins = Math.max(1, Math.round((soonest.due - Date.now()) / 60000));
        return {
          text: `You have ${active.length} timer${active.length === 1 ? '' : 's'} running. The next one is about ${mins} minute${mins === 1 ? '' : 's'} away.`
        };
      }

      const duration = parseDuration(t);
      if (!duration) {
        return {
          text: 'How long should the timer run? Try "set a timer for ten minutes."',
          action: { type: 'noop' }
        };
      }

      let label = '';
      const about = text.match(/\bto\s+([^.!?]{3,70})$/i);
      if (about && !/\b(seconds?|minutes?|hours?)\b/i.test(about[1])) {
        label = about[1].trim();
      }

      return {
        text: `Timer set for ${humanDuration(duration.seconds)}${label ? `: ${label}` : ''}.`,
        action: { type: 'startTimer', seconds: duration.seconds, label }
      };
    }
  },
  {
    id: 'remember',
    match: (t) => /^(remember|note|make a note|don'?t forget|keep in mind)\b/.test(t),
    run: (t, { text }) => {
      if (/^(remember|note) (everything|all)\b/.test(t) || /^forget everything\b/.test(t)) {
        return { text: 'Clearing everything I remember.', action: { type: 'forgetAll' } };
      }
      const fact = text
        .replace(/^(remember|note|make a note|don'?t forget|keep in mind)\b\s*(that\s+)?/i, '')
        .replace(/^(that\s+)/i, '')
        .trim()
        .replace(/[.?!]+$/, '');
      if (fact.length < 2) return { text: 'What should I remember?' };
      return {
        text: `Noted: ${fact}.`,
        action: { type: 'remember', fact }
      };
    }
  },
  {
    id: 'recall',
    match: (t) => /\b(what do you remember|what did i (tell|ask) you|list (your )?memor|what'?s in your memory|recall)\b/.test(t),
    run: (t, { facts, settings }) => {
      const named = /my name/.test(t) && settings.userName;
      if (named) return { text: `You're ${settings.userName}.` };
      if (!facts.length) return { text: 'My memory is empty. Say "remember that…" and I will hold on to it.' };
      const list = facts.slice(-6).join('. ');
      return { text: `Here's what I'm holding: ${list}.` };
    }
  },
  {
    id: 'forget',
    match: (t) => /^(forget|clear memory|wipe your memory)\b/.test(t),
    run: (t, { text }) => {
      if (/everything|all of it|memory/.test(t)) {
        return { text: 'Memory cleared.', action: { type: 'forgetAll' } };
      }
      const fact = text.replace(/^(forget)\b\s*(that\s+)?/i, '').replace(/[.?!]+$/, '').trim();
      if (!fact) return { text: 'What should I forget?', action: { type: 'noop' } };
      return { text: `Forgetting ${fact}.`, action: { type: 'forget', fact } };
    }
  },
  {
    id: 'callme',
    match: (t) => /\b(call me|my name is|i'?m called|i am called)\b/.test(t),
    run: (t, { text }) => {
      const match = text.match(/\b(?:call me|my name is|i'?m called|i am called)\s+([\p{L}0-9 .'-]{2,40})/iu);
      if (!match) return null;
      const name = titleCase(match[1].trim().replace(/[.?!]+$/, ''));
      return { text: `Good to know, ${name}.`, action: { type: 'setUserName', name } };
    }
  },
  {
    id: 'math',
    match: (t) => /^(what'?s|what is|calculate|compute|how much is|solve)\b/.test(t) || /^[\d.()+\-*/×÷%\s]+$/.test(t),
    run: (t, { text }) => {
      const cleaned = text.replace(/^(what'?s|what is|calculate|compute|how much is|solve)\b/i, '').trim();
      const result = evaluateMath(cleaned);
      if (!result) return null;
      return { text: `That's ${result.formatted}.` };
    }
  },
  {
    id: 'dice',
    match: (t) => /\b(roll (a |the )?(dice|die)|dice|d\d{1,2}\b|flip a coin|coin toss|random number|pick a number)\b/.test(t),
    run: (t) => {
      if (/coin|toss|flip/.test(t)) {
        return { text: `${pick(['Heads', 'Tails'])}.` };
      }
      if (/random number|pick a number/.test(t)) {
        const match = t.match(/(\d+)\s*(?:to|and|-)\s*(\d+)/);
        const min = match ? Number(match[1]) : 1;
        const max = match ? Number(match[2]) : 100;
        const value = Math.floor(Math.random() * (Math.abs(max - min) + 1)) + Math.min(min, max);
        return { text: `${value}.` };
      }
      const sized = t.match(/d(\d{1,3})\b/);
      const sides = sized ? Number(sized[1]) : 6;
      const value = Math.floor(Math.random() * sides) + 1;
      return { text: `You rolled a ${value} on a ${sides}-sided die.` };
    }
  },
  {
    id: 'weather',
    match: (t) => /\b(weather|temperature|forecast|rain|how (hot|cold))\b/.test(t),
    run: async () => {
      try {
        return { text: await weatherReport() };
      } catch (error) {
        return { text: `${error.message} You can also ask a model once one is linked.` };
      }
    }
  },
  {
    id: 'battery',
    match: (t) => /\b(battery|charge level|power level)\b/.test(t),
    run: async () => {
      try {
        if (!navigator.getBattery) return { text: 'This browser does not report battery level.' };
        const battery = await navigator.getBattery();
        const level = Math.round(battery.level * 100);
        return {
          text: `Battery is at ${level} percent${battery.charging ? ' and charging' : ''}.`
        };
      } catch {
        return { text: 'I could not read the battery on this device.' };
      }
    }
  },
  {
    id: 'joke',
    match: (t) => /\b(tell me a joke|another joke|make me laugh|something funny|joke)\b/.test(t),
    run: () => ({ text: pick(JOKES) })
  },
  {
    id: 'thanks',
    match: (t) => /^(thanks|thank you|cheers|nice one|good job|well done)\b/.test(t),
    run: () => ({ text: pick(['Any time.', 'That is what I am here for.', 'Noted, and you are welcome.']) })
  },
  {
    id: 'open',
    match: (t) => /^(open|launch|go to|take me to)\b/.test(t),
    run: (t, { text }) => {
      const target = text.replace(/^(open|launch|go to|take me to)\b/i, '').trim().replace(/[.?!]+$/, '');
      if (!target) return { text: 'Open what?' };
      const key = Object.keys(SITES).sort((a, b) => b.length - a.length).find((k) => target.toLowerCase().includes(k));
      if (key) {
        return {
          text: `Opening ${titleCase(key)}.`,
          action: { type: 'open', url: SITES[key] }
        };
      }
      const looksLikeSite = /^[\w-]+(\.[\w-]+)+/.test(target);
      if (looksLikeSite) {
        const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
        return { text: `Opening ${target}.`, action: { type: 'open', url } };
      }
      return {
        text: `I don't have a shortcut for ${target}, so I'll search instead.`,
        action: { type: 'open', url: `https://www.google.com/search?q=${encodeURIComponent(target)}` }
      };
    }
  },
  {
    id: 'search',
    match: (t) => /^(search( the web)?( for)?|google|look up|look for|find out about)\b/.test(t),
    run: (t, { text }) => {
      const query = text
        .replace(/^(search( the web)?( for)?|google|look up|look for|find out about)\b/i, '')
        .trim()
        .replace(/[.?!]+$/, '');
      if (!query) return { text: 'Search for what?' };
      return {
        text: `Searching for ${query}.`,
        action: { type: 'open', url: `https://www.google.com/search?q=${encodeURIComponent(query)}` }
      };
    }
  }
];

/**
 * Try every on-device skill.
 * @returns {Promise<{text: string, action?: object, skill?: string}|null>}
 */
export async function runSkill({ text, settings, facts, timers = [] }) {
  const normalised = normalise(text);
  if (!normalised) return null;

  for (const skill of SKILLS) {
    let matched = false;
    try {
      matched = Boolean(skill.match(normalised));
    } catch {
      matched = false;
    }
    if (!matched) continue;

    try {
      const result = await skill.run(normalised, { text, settings, facts, timers });
      if (result && result.text) return { ...result, skill: skill.id };
    } catch {
      return null;
    }
  }
  return null;
}

export function greeting(settings) {
  const hour = new Date().getHours();
  const part = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = settings.userName?.trim();
  return `${part}${name ? `, ${name}` : ''}. ${settings.name || 'April'} online.`;
}
