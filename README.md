# AutoReach — Offline Browser Automation

Send a templated LinkedIn message to your 1st-degree connections, one at a time,
by driving a **real Chrome window you can watch**.

**"Offline" is literal.** No LLM. No AI. No API keys. No cloud service. No
telemetry. The only network traffic is your own browser talking to LinkedIn.
Everything here is CSS selectors, clicks and keystrokes — if you can do it by hand,
this does the same thing with a timer attached.

```
npm install
scripts\start-chrome.bat     # dedicated Chrome profile, log in once
npm run doctor               # verify everything before sending
npm start                    # run it
```

`npm start` waits for you to filter/scroll the list, asks which message to use,
shows exactly what the first person will receive, then sends down the list until
you press **P** to pause or **Q** to stop.

**→ [HOW-TO-RUN.md](HOW-TO-RUN.md)** is the operating guide.

---

## Read this first

LinkedIn's User Agreement prohibits automated access and bulk messaging. The risk
is **not legal** — it's account restriction.

There is no published number to stay under. LinkedIn's "commercial use limit",
cited constantly in this context, counts *search* volume and has nothing to do with
messaging. The "100–150/week" figures online come from vendors selling automation
tools, not from LinkedIn.

So this tool doesn't try to ride a limit. It starts at **5 messages a day**, ramps
to 30 over a week, paces 45–120 seconds apart, and stops dead at the first sign of
a captcha or warning. Defaults are deliberately timid.

And the factor that outweighs every technical measure: **recipient complaints.**
Someone clicking "report" escalates faster than any timing heuristic. A message
people are glad to receive is worth more than any setting in this repo.

Your account, your call. Full reasoning in **[docs/detection.md](docs/detection.md)**.

---

## How it works, in one picture

```
  You                     AutoReach (Node)              Chrome (your machine)
   │                            │                              │
   │  start-chrome.bat          │                              │
   ├───────────────────────────────────────────────────────────▶ --remote-debugging-port
   │  log into LinkedIn once    │                              │ --user-data-dir=chrome-profile
   ├───────────────────────────────────────────────────────────▶
   │  npm run scrape            │   connectOverCDP(:9222)      │
   ├───────────────────────────▶├─────────────────────────────▶│  scroll, read DOM
   │   data/connections.json    │◀─────────────────────────────┤
   │◀───────────────────────────┤                              │
   │  npm run send --live       │   click, type, click Send    │
   ├───────────────────────────▶├─────────────────────────────▶│
   │   data/sent-log.json       │◀──── verify, wait, next ─────┤
   │◀───────────────────────────┤                              │
```

AutoReach **never launches a browser of its own** and **never handles your
password**. It attaches to a Chrome you started, and drives the tab you have open.

That's also why it's hard to detect: `playwright.launch()` passes
`--enable-automation`, which sets `navigator.webdriver = true`. Attaching to a
self-launched Chrome doesn't. The browser genuinely *is* Chrome — nothing is
spoofed, patched or faked, so there's nothing to catch.

`npm run doctor` verifies that rather than assuming it.

---

## Documentation

| Doc | What's in it |
|---|---|
| **[docs/setup.md](docs/setup.md)** | Install, first run, troubleshooting |
| **[docs/how-it-works.md](docs/how-it-works.md)** | Architecture, every step in detail |
| **[docs/detection.md](docs/detection.md)** | Risk, pacing design, and what this won't do |
| **[docs/configuration.md](docs/configuration.md)** | Every setting and CLI flag |
| **[docs/maintenance.md](docs/maintenance.md)** | Fixing it when LinkedIn changes its layout |

---

## Why a separate Chrome profile

Chrome 136 (April 2025) made `--remote-debugging-port` **silently ignored** when
pointed at your default profile directory — a non-default data dir uses a different
encryption key, keeping your real cookies out of reach over the DevTools protocol.

So a tool like this *cannot* drive your everyday Chrome. It gets its own profile
folder, you sign in there once, and the session persists. It's still a real,
visible window — watch it, scroll it, take the mouse whenever you like.

Verified on Chrome 158.
[Google's writeup.](https://developer.chrome.com/blog/remote-debugging-port)

---

## Safety rails

| Rail | Behaviour |
|---|---|
| **Dry run by default** | `npm run send` sends nothing. `--live` is explicit and prompts for `yes` |
| **Daily cap + ramp** | 5/day on day one, 30 by day seven |
| **Randomised pacing** | 45–120s, skewed distribution; long breaks every 6–12 |
| **Session windows** | Stops after 20–40 minutes |
| **Real typing** | Per-character, 40–160ms. `fill()` is never used |
| **Shift+Enter for newlines** | A bare Enter would fire a half-written message |
| **Send verification** | Confirms the composer cleared; a silent no-op counts as failure |
| **Dedupe** | Nobody is messaged twice, across crashes and restarts |
| **Hard stops** | Captcha, checkpoint, restriction banner, 3 consecutive failures |
| **Kill switch** | Create `data/STOP` — halts within ~1s, mid-wait. Ctrl-C also works |

```sh
npm test   # 60 offline checks covering every rail above, no browser needed
```

---

## What this will not do

Deliberately absent, and not accepted as contributions:

- Captcha solving
- Proxy / IP rotation
- Fingerprint spoofing (`navigator` patching, canvas noise, UA faking)
- Alt-account handling to evade a restriction
- Scraping people who aren't your connections

Two reasons. These cross from *behaving like a well-mannered client* into
*defeating a security control*. And practically, each one **raises** your risk —
an IP changing mid-session is a strong signal by itself; a captcha solved seconds
after being triggered is louder than the captcha was.

---

## Privacy

Nothing leaves your machine. There is no server, no analytics, no account.

Two paths are gitignored and must stay that way:

- **`chrome-profile/`** — a real Chrome user-data directory containing cookies and
  `Login Data`. Publishing it would hand over account access.
- **`data/`** — scraped names, profile URLs, and a log of who was messaged. That's
  third-party personal data about your connections.

```sh
git status --ignored   # confirm before you ever push
```

---

## Layout

```
config/      settings.json, selectors.json, message.txt   <- you edit these
src/core/    UI-agnostic engine: browser, scrape, send, pacing, history, runner
src/cli/     command-line interface
src/tools/   doctor, discover, selftest
docs/        documentation
data/        generated, never committed
```

`src/core/runner.js` emits events rather than printing, and its send function is
injectable. That's what lets `npm test` exercise caps, dedupe and every kill switch
with no browser involved — and what would let a GUI subscribe to exactly what the
CLI does, without touching the engine.

---

## Requirements

Windows · Node 18+ · Google Chrome · one dependency (`playwright-core`)

---

## License

MIT — see [LICENSE](LICENSE). Provided as-is. You are responsible for how you use
it and for your own compliance with LinkedIn's terms.
