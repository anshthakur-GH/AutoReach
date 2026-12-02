# Detection, risk, and what this tool deliberately will not do

Read this before you send anything.

---

## The honest framing

LinkedIn's User Agreement prohibits automated access and bulk messaging. The risk
of using a tool like this is **not legal** — it is account restriction, up to and
including an ID-verification lockout.

There is no published number to stay under. LinkedIn's **commercial use limit**,
which gets cited constantly in this context, counts *search* volume per calendar
month and has nothing to do with messaging. The "100–150 messages per week"
figures circulating online come from vendors selling automation tools, not from
LinkedIn.

So the strategy is not "stay under the limit". It is **stay far enough below any
plausible threshold that you never find out where it is.**

---

## The fingerprint problem is solved by architecture, not tricks

Most browser-automation "stealth" tooling exists to paper over the tells of
*headless Chromium*. This tool has none of those tells, because it doesn't use
headless Chromium — it attaches to the real Chrome you launched.

| Common bot tell | Cause | Here |
|---|---|---|
| `navigator.webdriver === true` | `--enable-automation`, passed by `playwright.launch()` | We attach instead of launching, so it's `false` |
| "Controlled by automated software" infobar | Same flag | Never appears |
| `HeadlessChrome` in user-agent | Headless build | Real headful Chrome |
| No GPU / SwiftShader renderer | Headless rendering | Real GPU |
| Empty `navigator.plugins` | Headless | Real plugin list |
| Clean cookie jar, no history | Fresh automation profile | Persistent profile that accumulates real history |

Nothing is spoofed, patched or faked. The browser genuinely *is* Chrome, driven
through a debugging protocol Google ships on purpose. There's nothing to detect
because there's nothing being hidden.

**Verify rather than assume** — `npm run doctor` checks every row above and refuses
to bless a run if `navigator.webdriver` comes back `true`.

Reference: [Chrome: changes to remote debugging switches](https://developer.chrome.com/blog/remote-debugging-port)

---

## What's left is behaviour

Since the browser is indistinguishable from you using it by hand, the only thing
that can give a run away is *how it behaves*.

### Volume — the one that matters most

`dailyCap` defaults to **30**, and `rampSchedule` starts at **5**.

The ramp matters as much as the cap. An account that has never bulk-messaged and
suddenly sends 30 in a day is anomalous *because of the change*, not the number.
The default climbs 5 → 5 → 10 → 10 → 20 → 20 → 30 across the first week.

### Timing — the most obvious tell

A message every exactly 60 seconds is the clearest robot signature that exists.

Gaps are 45–120s drawn from a **skewed** curve, so the distribution has the shape
of human behaviour rather than a flat band. Every 6–12 messages there's a 5–15
minute break. Sessions run 20–40 minutes and then stop on their own.

Run it during hours you normally use LinkedIn. A burst of activity at 3am on an
account that's never active at 3am is a behavioural anomaly no amount of jitter
hides.

### Typing

Characters go in individually, 40–160ms apart, with occasional longer pauses
mid-sentence. Playwright's `fill()` is never used — it sets the whole value
instantly, and nobody types 400 characters in zero milliseconds.

### Message bodies

Identical text sent to many recipients is cheap to detect with content hashing.
`{first_name}` plus `{Hi|Hey|Hello}` spintax means no two messages are
byte-identical.

### Never push through a warning

If a captcha, checkpoint, or restriction banner appears, the run stops
immediately and does not retry. Continuing after a warning turns a soft signal
into a hard one.

> **Implementation note.** LinkedIn ships a *hidden* captcha iframe in the DOM of
> ordinary pages. Block detection therefore tests **visibility**, not presence — a
> presence-only check aborts every run on a false positive. This was a real bug,
> caught by running `doctor` against a live page.

---

## What this tool will not do

Deliberately absent, and not accepted as contributions:

- **Captcha solving** (services or otherwise)
- **Proxy / IP rotation**
- **Fingerprint spoofing** — patching `navigator`, canvas noise, UA faking
- **Alt-account handling** to work around a restriction
- **Scraping people who aren't your connections**

Two reasons. The first is that these cross the line from *behaving like a
well-mannered client* into *defeating a security control*.

The second is practical: each of them **increases** your risk. An IP that changes
mid-session is a strong signal on its own. A captcha solved seconds after being
triggered is louder than the captcha was. These techniques protect the tool
operator at scale; they do not protect a single real account that wants to keep
working.

---

## The thing that outweighs all of the above

**Recipient complaints.**

Someone clicking "report" or "I don't know this person" escalates faster than any
timing heuristic, and no amount of pacing engineering offsets it.

A message 200 people find irrelevant will get you restricted at 10/day. A message
people are glad to receive won't at 30. If you spend your effort anywhere, spend
it on `config/message.txt` — not on tuning the delays.

---

## Before you go wide

1. `npm test` — 28 offline checks
2. `npm run doctor` — fingerprint + selectors, must be green
3. `npm run send` — dry run, sends nothing
4. `node src/cli/index.js send --live --limit 1` — **one** person who is expecting it
5. Confirm it arrived in LinkedIn's own UI
6. `--limit 3`, watching the window the whole time
7. Only then, a normal run

Your account, your call.
