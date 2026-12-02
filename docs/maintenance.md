# When LinkedIn changes its layout

It will. This is the main ongoing maintenance burden, and the project is built so
that fixing it is a **config edit, not a code change**.

---

## Diagnose

```sh
npm run doctor
```

Every selector group is reported individually:

```
 PASS  connectionCard         48 match(es)
       [componentkey*='ConnectionsList'] > div > div
 DEAD  cardMessageButton      no candidate matched
       tried: button:has-text('Message')  |  a:has-text('Message')
```

`DEAD` names exactly which group broke. That's usually the entire diagnosis.

---

## Discover the new markup

With the connections page open in the AutoReach Chrome window:

```sh
npm run discover
```

This reads the live DOM and reports what's actually there now:

- **Profile links** — how many, and their CSS paths
- **Candidate card containers** — ranked by how often they repeat. The container
  appearing once per person is your `connectionCard`.
- **Relevant buttons** — anything labelled Message / Load more / Send, with paths
- **Composers** — any `contenteditable`. Open a message window first to populate this.

Full output also lands in `data/discovery.json`.

Ember-generated and artdeco-versioned class names are filtered out of the suggested
paths, since those churn between deploys.

---

## Fix

Edit `config/selectors.json`. Every entry is an **ordered fallback list** — the
first selector that matches wins:

```json
"cardMessageButton": [
  "button[data-new-thing='message']",
  "button:has-text('Message')",
  ".mn-connection-card__message-btn"
]
```

Add the new selector at the **top**. Keep the old ones below — they cost nothing
when they don't match, and LinkedIn A/B-tests layouts, so some sessions may still
be served the previous markup.

Then confirm:

```sh
npm run doctor
```

No rebuild. No code edit. No restart.

---

## Selector reference

| Key | What it must match |
|---|---|
| `connectionCard` | The repeated row/card, one per person |
| `cardName` | The display-name element inside a card |
| `cardProfileLink` | The `/in/...` anchor inside a card |
| `cardMessageButton` | The Message button inside a card |
| `loadMoreButton` | "Load more" / "Show more results" |
| `composerBox` | The contenteditable message box |
| `sendButton` | The composer's Send button |
| `composerCloseButton` | Closes the message overlay |
| `sentMessageBubble` | A sent message in the thread |
| `blockSignals.captcha` | Captcha iframe / challenge |
| `blockSignals.checkpoint` | "unusual activity", restriction banners |

### Writing good selectors

Prefer, in order:

1. **Stable data attributes** — `[data-view-name='...']`, `[componentkey*='...']`
2. **Semantic / ARIA** — `button[aria-label='Message']`, `[role='textbox']`
3. **Text matching** — `button:has-text('Message')`. Works, but breaks for anyone
   using LinkedIn in another language.
4. **Class names** — last resort. LinkedIn regenerates these.

Never use `ember####` ids or anything carrying a version number.

---

## Block signals are visibility-based

`blockSignals` entries are checked for **visibility**, not mere presence.

LinkedIn ships a hidden captcha iframe in the DOM of ordinary pages. A
presence-only check matches it and aborts every run on a false positive. If you
add a new block signal, make sure it refers to something a user would actually
*see*.

`doctor` distinguishes the two:

```
 clear    captcha (present in DOM but hidden - not a block)
 VISIBLE  checkpoint -> text=/unusual activity/i
```

---

## After any change

```sh
npm test        # orchestration logic, no browser required
npm run doctor  # selectors against the live page
npm run send    # dry run before anything goes out
```
