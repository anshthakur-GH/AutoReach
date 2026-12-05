# How to run AutoReach

Runs entirely on your machine. No AI, no internet service, no account.
Just Chrome being driven by a script.

---

## Every time: 3 commands

```sh
scripts\start-chrome.bat     # 1. opens the AutoReach Chrome window
npm run doctor               # 2. check everything still works  (optional but wise)
npm start                    # 3. send
```

First time only: `npm install`, then log into LinkedIn in the Chrome window that
opens. That login is remembered forever.

---

## What `npm start` does, step by step

### 1. It checks, then waits for you

```
✓ attached to Chrome/158
✓ fingerprint clean
✓ on the connections list

Set up the list in Chrome now.
  • apply any filters or sorting you want
  • scroll so the person you want to START FROM is at the top

Ready? [ENTER=go  s=show who's at top  q=quit] >
```

**Nothing is sent while this is waiting.** Go to the Chrome window. Filter, sort,
search, scroll — whatever you want. The person sitting at the **top of the
screen** is where sending begins.

Both of these pages work:

| Page | How you get there |
|---|---|
| My Network → **Connections** | sort, or search by name |
| **Search with filters** | the link on the connections page — gives you location, company, industry, keyword filters |

If you use search filters, **keep the "1st" connection filter on** unless you
really mean to message people outside your network. AutoReach warns you if that
filter is missing.

Press `s` to double-check who that is before committing. Then press ENTER.

### 2. It asks about the message

If you've sent before, it prints your last message and asks:

```
Previous message
──────────────────────────────
  Hi {first_name},
  Hope you're doing well.
  Best,
  Ansh
──────────────────────────────
Use this message? [Y/n] >
```

- **`Y`** (or just ENTER) → reuse it
- **`N`** → paste a new one:

```
Paste your message. Finish with a line containing only:  END

Hi {first_name},

Saw you're working on something interesting.
Would love to connect properly.

Ansh
END
```

Your text is sent **exactly as you typed it** — blank lines, indentation and
line breaks all preserved. Nothing is reworded or reformatted.

Two optional bits of syntax:

| You type | Result |
|---|---|
| `{first_name}` | replaced with each person's first name |
| `{Hi\|Hey\|Hello}` | picks one at random, so messages aren't identical |

Plain text with neither is sent exactly as-is.

### 3. It shows you the real thing and asks once more

```
This is exactly what Alex Morgan will receive:
──────────────────────────────
  Hi Alex,
  ...
──────────────────────────────

No daily cap in this mode — it runs until you pause or stop it.

Send for real? type yes to start >
```

Anything other than `yes` aborts.

### 4. It sends, until you say stop

```
Running.   P=pause/resume   Q=stop

     1. Alex Morgan              sent
     2. Jordan Reyes             sent
        …next in 67s
```

| Key | Does |
|---|---|
| **P** | pause / resume (the countdown freezes too) |
| **Q** | stop cleanly |
| **Ctrl-C** | same as Q |

It keeps going down the list on its own, loading more as it goes, until you stop
it or it reaches the end.

---

## Stopping it from outside

If the terminal isn't in front of you:

PowerShell (what you're most likely in):

```powershell
ni data\STOP -Force    # stops within about a second
ri data\STOP           # allow runs again
```

Command Prompt:

```bat
echo. > data\STOP
del data\STOP
```

---

## Things it does without being asked

- **Never messages the same person twice.** Everyone you've already messaged is
  skipped automatically, forever, across restarts. Kept in `data/sent-log.json`.
- **Types like a person** — character by character, 45–120s between messages,
  with longer breaks now and then.
- **Stops dead** if LinkedIn shows a captcha, a checkpoint, or a restriction
  banner. Don't restart if that happens — leave it for the day.
- **Stops** after 3 failures in a row, since something has probably changed.

---

## If something breaks

| Symptom | Fix |
|---|---|
| `Could not reach Chrome's debug port` | Run `scripts\start-chrome.bat` first. If Chrome was already open, close every window and retry. |
| `No LinkedIn tab found` | Open LinkedIn in the AutoReach window. It never navigates on its own. |
| Nothing sends / "failed card-not-found" | LinkedIn changed its page. Run `npm run doctor` — it names the broken selector. Then `npm run discover` and edit `config/selectors.json`. |
| Wrong name in the greeting | Edit the message, or skip that person. |

`npm test` runs 60 checks with no browser needed — useful to confirm the logic
itself is intact.

---

## Two things worth remembering

**Start small.** A handful of messages, watch the window, confirm they land.
There's no cap in this mode, so the brakes are yours.

**The message matters more than the settings.** People reporting your message as
unwanted is what actually gets accounts restricted — far more than speed or
volume. A message someone is glad to receive is the best protection there is.
