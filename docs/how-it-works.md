# How it works

No AI, no machine learning, no API. Every step below is a CSS selector, a click,
or a keystroke. If you can do it by hand in a browser, this does the same thing
with a timer attached.

---

## The big picture

```
  You                     AutoReach (Node)              Chrome (your machine)
   │                            │                              │
   │  start-chrome.bat          │                              │
   ├───────────────────────────────────────────────────────────▶ launches with
   │                            │                              │  --remote-debugging-port
   │  log into LinkedIn once    │                              │  --user-data-dir=chrome-profile
   ├───────────────────────────────────────────────────────────▶
   │                            │                              │
   │  npm run scrape            │   connectOverCDP(:9222)      │
   ├───────────────────────────▶├─────────────────────────────▶│
   │                            │   scroll, read the DOM       │
   │                            │◀─────────────────────────────┤
   │   data/connections.json    │                              │
   │◀───────────────────────────┤                              │
   │                            │                              │
   │  npm run send --live       │   click, type, click Send    │
   ├───────────────────────────▶├─────────────────────────────▶│
   │                            │   verify, wait 45-120s, next │
   │   data/sent-log.json       │◀─────────────────────────────┤
   │◀───────────────────────────┤                              │
```

AutoReach never launches a browser of its own and never handles your password.
It attaches to a Chrome you started, and drives the tab you already have open.

---

## Why a separate Chrome profile

This is the part people get wrong, so it's worth being precise.

Chrome 136 (April 2025) changed how remote debugging works: `--remote-debugging-port`
is **silently ignored** when it points at your default profile directory. Google's
stated reason is that a non-default data directory uses a different encryption key,
so your real profile's saved passwords and cookies stay out of reach of anything
that attaches over the DevTools protocol.

The consequence: a tool like this **cannot** drive the Chrome you browse in daily.
It gets its own profile folder (`chrome-profile/`), you sign into LinkedIn there
once, and the session persists in that folder.

It is still a real, visible Chrome window. You can watch it, scroll it, and take
the mouse at any moment.

> Verified on Chrome 158: port opens, profile persists, session survives restarts.

---

## Step 1 — Attach

`src/core/browser.js`

1. `GET http://127.0.0.1:9222/json/version` to check Chrome is listening. Probing
   first means a failure produces a useful message instead of a timeout.
2. `chromium.connectOverCDP(...)` from `playwright-core`.
3. Take `browser.contexts()[0]` — the existing context, with your real session.
4. Find an already-open `linkedin.com` tab. AutoReach never navigates on its own;
   if there's no LinkedIn tab, it stops and tells you.

`playwright-core` is used instead of `playwright` deliberately — the full package
downloads ~400MB of browsers at install time, and we don't use any of them.

---

## Step 2 — Verify the fingerprint

`healthChecks()` in `src/core/browser.js`, surfaced by `npm run doctor`.

The reason this tool attaches instead of launching is that `playwright.launch()`
passes `--enable-automation`, which sets `navigator.webdriver = true` and shows the
"Chrome is being controlled by automated software" bar. Attaching to a Chrome you
started yourself does neither.

That's an assumption worth testing rather than trusting, so `doctor` checks it:

| Check | Expected |
|---|---|
| `navigator.webdriver` | `false` |
| User-agent | no `HeadlessChrome` |
| `window.chrome` | present |
| `navigator.plugins` | non-empty |
| WebGL renderer | real GPU, not SwiftShader |

If `navigator.webdriver` is `true`, `doctor` refuses to bless the run. See
[detection.md](detection.md).

---

## Step 3 — Scrape the connections list

`src/core/scrape.js`

Scrolling is incremental, not a jump to the bottom — the scroll pattern itself is
observable. Each round: scroll ~60–110% of the viewport, pause 0.7–2.2s, and 15% of
the time scroll *back* a little, because humans overshoot and correct. Any
"Load more" button gets clicked. This repeats until the number of people found
stops growing for three consecutive rounds.

Extraction has two strategies:

- **By card** — find the repeated row container, read the name and profile link
  from inside it. Preferred, because it keeps name and link unambiguously paired.
- **By link** — harvest every `a[href*="/in/"]` on the page and read each link's
  text. Used when the card selector no longer matches. Less precise, but it
  survives a LinkedIn redesign that the card selector doesn't.

Results are deduplicated on a **normalised** profile URL (origin + path, lowercased,
query string dropped), so `/in/Alex-Morgan/?trk=abc` and `/in/alex-morgan` are one
person, not two.

People whose display name is a LinkedIn placeholder — "LinkedIn Member", shown for
restricted or out-of-network profiles — are dropped here. Greeting one produces
"Hi LinkedIn," which is worse than not messaging them.

Output: `data/connections.json`.

---

## Step 4 — Build each message

`src/core/message.js`

`config/message.txt` is a template:

```
{Hi|Hey|Hello} {first_name},

Hope you're doing well. I wanted to reach out and reconnect.
```

**Spintax** — `{a|b|c}` picks one option at random. Only groups containing a `|`
are treated as spintax, which is why `{first_name}` passes through untouched.

**First-name extraction** is messier than it sounds. LinkedIn display names carry
emoji, credentials, pronouns, company names and honorifics:

| Display name | First name |
|---|---|
| `Alex Morgan, MBA` | `Alex` |
| `Alex \| Founder at Acme` | `Alex` |
| `Dr. Priya Sharma` | `Priya` |
| `🚀 Rohit Verma` | `Rohit` |
| `Sarah Chen (she/her)` | `Sarah` |
| `ALEX MORGAN` | `Alex` (not shouted back) |
| `Jean-Luc Picard` | `Jean-Luc` |
| `Madonna` | `Madonna` |
| `Nguyễn Văn An` | `Nguyễn` |

When nothing sane survives, it falls back to the full name, then to `there` — it
never renders an empty greeting.

---

## Step 5 — Send

`src/core/send.js`

For each person:

1. Locate their row by profile slug, walk up to the containing card, find the
   **Message** button inside it.
2. Scroll it into view, pause, click.
3. Wait for the composer overlay.
4. **Type the message one character at a time**, 40–160ms apart, with occasional
   longer pauses mid-sentence. Playwright's `fill()` is never used: it injects the
   whole string in zero milliseconds, which no human does.
5. Newlines are entered as **Shift+Enter**, never Enter. On accounts with
   "press Enter to send" enabled, a bare Enter would fire a half-written message.
6. Click Send.
7. **Verify** — confirm the composer cleared. A click that silently did nothing is
   treated as a failure, not a success.
8. Close the overlay, log the send, wait, move on.

---

## Step 6 — Pacing and stopping

`src/core/pacing.js` and `src/core/runner.js`

Delays are drawn from a **skewed** distribution, not a uniform one:

```js
min + (max - min) * Math.pow(Math.random(), 1.8)
```

Most gaps land toward the short end with an occasional long one — the shape of real
human behaviour. A uniform spread is itself a signature, and a fixed delay is the
most obvious one there is.

The run halts on any of:

| Condition | Why |
|---|---|
| Daily cap reached | Volume is the dominant detection signal |
| Session window elapsed (20–40 min) | No marathon sessions |
| Captcha or checkpoint **visible** | Never push through a warning |
| Restriction banner | Same |
| 3 consecutive failures | Something changed; stop before making it worse |
| `data/STOP` exists | Your kill switch |
| Ctrl-C | Finishes the current step, then stops |

State is written as it goes, so a stop is always resumable.

---

## Step 7 — Dedupe

`src/core/history.js`

`data/sent-log.json` records every send. Before each run the target list is filtered
against it, on normalised URLs, so nobody is messaged twice — across restarts and
crashes included.

Dry-run entries are tagged `dryRun: true` and **do not** block a later real send.

---

## Design note: why the core emits events

`src/core/runner.js` extends `EventEmitter` and emits `start`, `progress`, `sent`,
`failed`, `blocked`, `paused`, `done`. It never prints anything.

The CLI subscribes and prints. A GUI could subscribe and render. The core doesn't
know or care which is attached — so adding an interface later doesn't mean touching
the engine.

`sendToPerson` is also injectable, which is how `npm test` exercises caps, dedupe
and every kill switch with no browser involved at all.
