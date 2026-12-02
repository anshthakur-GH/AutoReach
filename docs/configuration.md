# Configuration reference

Three files in `config/`. None require a restart or rebuild.

---

## `config/message.txt`

The message template.

```
{Hi|Hey|Hello} {first_name},

Hope you're doing well. I wanted to reach out and reconnect.

Best,
[Your name]
```

| Syntax | Meaning |
|---|---|
| `{first_name}` | The recipient's first name |
| `{a｜b｜c}` (pipe-separated) | Picks one option at random — "spintax" |

Only groups containing a pipe are treated as spintax, so `{first_name}` passes
through untouched. Spintax can appear in any line, as often as you like.

A dry run (`npm run send`) prints the rendered message for the first three
recipients and flags any placeholder that failed to resolve.

---

## `config/settings.json`

```json
{
  "debugPort": 9222,

  "dailyCap": 30,
  "rampSchedule": [5, 5, 10, 10, 20, 20, 30],

  "delayBetweenPeopleMs": [45000, 120000],
  "longPauseEveryN": [6, 12],
  "longPauseMs": [300000, 900000],
  "sessionWindowMin": [20, 40],

  "typingDelayMs": [40, 160],
  "thinkPauseChance": 0.18,
  "thinkPauseMs": [400, 1600],

  "scrollPauseMs": [700, 2200],
  "dwellAfterLoadMs": [1200, 3500],

  "maxConsecutiveFailures": 3,
  "dryRun": true,

  "connectionsUrl": "https://www.linkedin.com/mynetwork/invite-connect/connections/"
}
```

### Connection

| Key | Default | Meaning |
|---|---|---|
| `debugPort` | `9222` | Must match `scripts\start-chrome.bat` |
| `connectionsUrl` | LinkedIn connections | Used only to warn you if the open tab looks wrong |

### Volume

| Key | Default | Meaning |
|---|---|---|
| `dailyCap` | `30` | Hard ceiling of real sends per calendar day |
| `rampSchedule` | `[5,5,10,10,20,20,30]` | Per-day caps for the first days; each capped by `dailyCap` |

Day 0 is the first day a **real** send happens — dry runs don't start the clock.
Once the ramp is exhausted, `dailyCap` applies.

Why ramp at all: an account that has never bulk-messaged and suddenly sends 30 in
a day is anomalous because of the *change*, not the number.

### Pacing

| Key | Default | Meaning |
|---|---|---|
| `delayBetweenPeopleMs` | `[45000, 120000]` | Gap between messages, skewed toward the low end |
| `longPauseEveryN` | `[6, 12]` | Take a long break after this many sends |
| `longPauseMs` | `[300000, 900000]` | 5–15 minutes |
| `sessionWindowMin` | `[20, 40]` | Run stops after this long regardless of remaining cap |

All `[min, max]` pairs are randomised per use, never fixed. A constant delay is the
most recognisable automation signature there is.

### Typing

| Key | Default | Meaning |
|---|---|---|
| `typingDelayMs` | `[40, 160]` | Per keystroke |
| `thinkPauseChance` | `0.18` | Probability of a pause after any character |
| `thinkPauseMs` | `[400, 1600]` | Length of that pause |

A 300-character message takes roughly 30–60 seconds to type. That is the point.

### Scrolling

| Key | Default | Meaning |
|---|---|---|
| `scrollPauseMs` | `[700, 2200]` | Between scroll steps |
| `dwellAfterLoadMs` | `[1200, 3500]` | Pause on arrival before acting |

### Safety

| Key | Default | Meaning |
|---|---|---|
| `maxConsecutiveFailures` | `3` | Abort after this many failures in a row |
| `dryRun` | `true` | Default mode; `--live` overrides per run |

---

## `config/selectors.json`

CSS selectors, each an ordered fallback list. See [maintenance.md](maintenance.md).

---

## CLI reference

| Command | Effect |
|---|---|
| `npm test` | 28 offline checks, no browser needed |
| `npm run check` | Attach and verify the fingerprint |
| `npm run doctor` | Fingerprint + every selector against the live page |
| `npm run discover` | Dump live DOM candidates |
| `npm run scrape` | Scrape to `data/connections.json` |
| `npm run send` | Dry run — sends nothing |
| `npm run send:live` | Real send; prompts for `yes` |
| `... send --limit N` | Cap this run at N people |
| `... send --fresh` | Re-scrape before sending |

---

## Generated files — none are committed

| Path | Contents | Why it stays local |
|---|---|---|
| `data/connections.json` | Scraped names + profile URLs | Real people's personal data |
| `data/sent-log.json` | Who was messaged, when | Same |
| `data/discovery.json` | DOM dump from `discover` | May embed names |
| `data/STOP` | Kill switch | Local state |
| `chrome-profile/` | Chrome user data, cookies, `Login Data` | **Account access** |

All gitignored. Verify with `git status --ignored` before publishing anything.
