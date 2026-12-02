# Setup

Windows, Node 18+, and Google Chrome installed. That's the whole list.

---

## 1. Install

```sh
npm install
```

One dependency: `playwright-core`. No browser download — AutoReach attaches to the
Chrome you already have.

---

## 2. Launch the AutoReach Chrome profile

```sh
scripts\start-chrome.bat
```

This opens Chrome with its **own profile folder** (`chrome-profile/`), separate
from the Chrome you browse in daily.

That separation is required, not a preference: Chrome 136+ silently ignores
`--remote-debugging-port` when it points at the default profile. See
[how-it-works.md](how-it-works.md#why-a-separate-chrome-profile).

If the script can't find `chrome.exe`, open it and set the `CHROME` variable by hand.

---

## 3. Log into LinkedIn — once

In the window that just opened, sign into LinkedIn normally.

The session lives in `chrome-profile/` and persists across restarts. You do this
once, not per run.

> `chrome-profile/` is gitignored and must stay that way. It contains cookies and
> Chrome's `Login Data` store. Publishing it would hand over account access.

---

## 4. Verify

```sh
npm test        # 28 offline checks - no browser needed
npm run check   # attach to Chrome, verify the automation fingerprint
npm run doctor  # the above, plus every selector against the live page
```

`doctor` must report **`navigator.webdriver is false`**. If it says `true`, stop —
the assumptions this tool is built on don't hold on your setup. See
[detection.md](detection.md).

Expected on first run: several selector groups report `DEAD`. That's normal if
you're not on the connections page yet — go to **My Network → Connections** and
re-run. If they're still dead there, see [maintenance.md](maintenance.md).

---

## 5. Write your message

Edit `config/message.txt`:

```
{Hi|Hey|Hello} {first_name},

Hope you're doing well. I wanted to reach out and reconnect.

Best,
[Your name]
```

- `{first_name}` is replaced per person
- `{a|b|c}` picks one at random, so no two messages are identical

Spend real time here. Message relevance affects your account's safety more than
any setting in `config/settings.json`.

---

## 6. First run

```sh
npm run scrape                              # read the connections list
npm run send                                # dry run - sends NOTHING
node src/cli/index.js send --live --limit 1 # one real message
```

`--live` always requires typing `yes`. Send that first real message to someone who
is expecting it, and confirm it arrived in LinkedIn's UI before going wider.

---

## Kill switch

```sh
echo. > data\STOP   # halts a run within ~1 second, mid-wait
del data\STOP       # allow runs again
```

Ctrl-C also works — it finishes the current step, then stops cleanly. Either way
the run is resumable; nobody gets messaged twice.

---

## Troubleshooting

**`Could not reach Chrome's debug port on 9222`**
Chrome isn't running with debugging on. Run `scripts\start-chrome.bat`. If your
normal Chrome is open and the profile won't start, close all Chrome windows first.

**`No LinkedIn tab found`**
AutoReach never navigates on its own. Open LinkedIn in the AutoReach window.

**`navigator.webdriver` is `true`**
Something launched Chrome with `--enable-automation`. Close every Chrome window
and relaunch via the script only.

**Selectors `DEAD` on the real connections page**
LinkedIn changed its markup. See [maintenance.md](maintenance.md) — it's a config
edit, not a code change.
