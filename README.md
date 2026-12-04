# April

A JARVIS-style voice assistant that lives in your browser. Tap the mic, speak, and April answers out loud — in a full-screen interface that installs on your laptop and your phone like a real app.

No build step, no server, no framework. Plain HTML, CSS and ES modules. Your key, your conversation and your memory stay on your device.

---

## What it does

**Voice, both ways**
- Talk naturally with your device's speech engine (Chrome, Edge, Safari), or type instead.
- April speaks replies back with a selectable voice, adjustable rate and pitch.
- Replies start being spoken *while they are still streaming in* — sentences are queued as they complete, so there is no long silence.
- Optional always-listening wake word: say **"April…"** then your request. Say just "April" and the orb arms for 12 seconds.
- Interrupt at any time: tap the stop button, press `Esc`, or tap the mic.

**A brain you own**
- Works with any OpenAI-compatible `/chat/completions` endpoint and streams tokens.
- Bring your own key. It is stored in this browser only and sent only to the endpoint you configure.
- Set a custom persona, your name, and what April should remember about you.

**Things that work with no model at all**
- Timers and reminders with an alarm, a notification and a spoken announcement.
- Memory: "remember that…", "what do you remember?", "forget everything".
- Weather via Open-Meteo (no API key, uses your approximate location once).
- Arithmetic, percentages, coin flips, dice, random numbers, battery level, jokes.
- Open sites: YouTube, Gmail, Maps, GitHub, Spotify, Wikipedia, Calendar and more.
- Search the web, and the time and date.

**Installable app**
- Progressive web app with an offline shell, home-screen icon and standalone window.
- Install button appears when your browser offers it; iOS gets Share → Add to Home Screen guidance.

---

## Run it locally

Any static file server works; a service worker needs `http://localhost` or HTTPS.

```bash
python3 -m http.server 3000
# then open http://localhost:3000
```

Or with Node:

```bash
npx serve .
```

Opening `index.html` directly from disk mostly works too, but the service worker (offline mode, install prompt) needs a server.

## Link a model

1. Open **Settings → Brain**.
2. Endpoint base URL — for example `https://api.openai.com/v1`. Any OpenAI-compatible base URL works; the app appends `/chat/completions`.
3. Model — for example `gpt-4o-mini`.
4. Paste your API key and press **Test connection**.

Until a key is linked, April still does everything in the "no model" list above and says so when asked a general question.

> **Browser keys are visible to the user.** That is fine when the key is yours, on your own copy. If you publish April for other people, each person should supply their own key — never ship a shared key in a public repository.

## Put it on GitHub Pages

This repository deploys itself. `.github/workflows/pages.yml` regenerates the PNG icons and publishes the site on every push to `main`.

1. Push these files to `main`.
2. Repository **Settings → Pages → Build and deployment**.
3. Source: **GitHub Actions** (not "Deploy from a branch").
4. The workflow runs on the next push, or start it from the **Actions** tab. The site appears at `https://<your-username>.github.io/april/`.

The icons are generated during the build by `tools/make_icons.py` (pure Python standard library, no Pillow), so no binary files need to be committed. Relative paths are used throughout, so the app also works from a project subpath — no configuration needed.

## Install it on your devices

- **Android / Chrome**: open the link → menu → *Install app* (or the in-app **Install** button).
- **iPhone / iPad**: open the link in Safari → Share → *Add to Home Screen*.
- **Desktop Chrome / Edge**: install icon in the address bar, or the in-app **Install** button.
- **Desktop Safari**: File → *Add to Dock*.

Installed copies launch full-screen and start instantly from the cached shell.

## Voice commands to try

| Say | What happens |
| --- | --- |
| "What's the time?" | Speaks the time |
| "Set a timer for ten minutes to check the oven" | Timer with a label; fires with sound + notification |
| "Cancel all timers" | Stops every running timer |
| "Remember that my locker code is 4417" | Stores a fact, used in later conversations |
| "What do you remember?" | Reads your facts back |
| "What's 15% of 240?" | Arithmetic |
| "What's the weather?" | Current conditions and today's high/low |
| "Roll a d20" / "Flip a coin" | Dice and coins |
| "Open YouTube" / "Search for espresso ratios" | Opens a tab |
| "Call me Sam" | Remembers your name |

Keyboard: `Space` (hold or tap) to talk, `Esc` to interrupt, `Enter` to send typed text.

## Privacy

- No backend, no analytics, no accounts, no tracking.
- Settings, memory and conversation history live in `localStorage` on this device.
- Speech recognition is performed by your browser's speech service, which may send audio to your browser vendor (this is how the Web Speech API works). Typing avoids that entirely.
- Only linked-model requests leave the device, and they go straight to the endpoint you entered.
- **Settings → Memory → Forget everything** wipes memory; clearing site data removes everything.

## Make it yours

- **Name and persona** — Settings → Identity. The name is used in the interface, the wake word and the prompt.
- **Colors and glow** — `assets/css/styles.css`, the `:root` block (`--cyan`, `--teal`, `--violet`, `--bg`).
- **Orb behaviour** — `.orb[data-state="…"]` rules in the same file, driven by `listening`, `thinking` and `speaking`.
- **Icons** — regenerate with `python3 tools/make_icons.py` (pure standard library, no Pillow needed).
- **Personality** — `buildSystemPrompt()` in `assets/js/brain.js`.
- **New skills** — add an entry to the `SKILLS` array in `assets/js/skills.js`; return `{ text }` plus an optional `action`.

## Project structure

```
index.html                  the whole interface
manifest.webmanifest        PWA identity, icons, shortcuts
sw.js                       offline shell cache
assets/css/styles.css       design system, orb, transcript, settings
assets/js/app.js            state machine, voice loop, UI wiring
assets/js/speech.js         speech synthesis queue + wake-word recognition
assets/js/brain.js          OpenAI-compatible streaming client
assets/js/skills.js         on-device commands
assets/js/store.js          localStorage persistence
icons/                      generated app icons
tools/make_icons.py         icon generator
.github/workflows/pages.yml icon generation + Pages deploy
```

## Browser support

| Feature | Chrome / Edge | Safari (iOS 14.5+) | Firefox |
| --- | --- | --- | --- |
| Interface, install, offline | Yes | Yes | Yes (install via menu) |
| Speech synthesis | Yes | Yes | Yes |
| Speech recognition | Yes | Yes (needs a tap to start) | No — typing still works |

April degrades honestly: on browsers without recognition it says so and keeps working by keyboard.
