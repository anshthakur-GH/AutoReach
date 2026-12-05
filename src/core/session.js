import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { scrollStep, detectBlock } from './scrape.js';
import { sendToPerson } from './send.js';
import { buildMessageExact } from './message.js';
import { humanDelay, longPauseDelay, sleep, rand } from './pacing.js';
import * as history from './history.js';
import { STOP_FILE, DATA_DIR } from './paths.js';

export const LAST_MESSAGE_FILE = `${DATA_DIR}/last-message.txt`;

export function loadLastMessage() {
  try {
    const t = fs.readFileSync(LAST_MESSAGE_FILE, 'utf8');
    return t.length ? t : null;
  } catch {
    return null;
  }
}

export function saveLastMessage(text) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LAST_MESSAGE_FILE, text);
}

/**
 * Every connection card currently mounted, in document order, with its position
 * in the viewport. The list is virtualised, so this is a moving window over the
 * real list rather than the whole thing.
 */
export async function mountedCards(page, _cardSelectors) {
  return page.evaluate(() => {
    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

    // Anchor on the Message control, not the card container.
    //
    // The connections page wraps each person in [componentkey^='ConnectionCard_'],
    // but LinkedIn's "Search with filters" page - the natural way to filter a
    // connection list - uses random UUID componentkeys with no shared prefix.
    // The one thing both pages have is a per-person
    //   a[aria-label="Send a message to <Name>"]
    // which carries the name cleanly AND is the element we need to click. So we
    // start there and walk up to the row to find the profile link.
    const anchors = [
      ...document.querySelectorAll(
        "a[aria-label^='Send a message to'], button[aria-label^='Send a message to']"
      ),
    ];

    const seen = new Set();
    const out = [];

    anchors.forEach((anchor, i) => {
      const name = clean(anchor.getAttribute('aria-label').replace(/^Send a message to\s*/i, ''));
      if (!name) return;

      // Nearest ancestor that also holds this person's profile link.
      let profileUrl = null;
      let row = anchor;
      for (let d = 0; row && d < 8; d++, row = row.parentElement) {
        const a = row.querySelector("a[href*='/in/']");
        if (a && a.href) { profileUrl = a.href; break; }
      }
      if (!profileUrl) return;

      const slug = (profileUrl.match(/\/in\/([^/?#]+)/) || [])[1];
      if (!slug || seen.has(slug)) return;
      seen.add(slug);

      const r = (row || anchor).getBoundingClientRect();
      out.push({ order: i, slug, name, profileUrl, top: r.top, bottom: r.bottom });
    });

    return out;
  });
}

/**
 * The person sitting at the top of the viewport right now - where the user
 * scrolled to. Cards scrolled above the fold are skipped; a card straddling the
 * top edge counts only if a reasonable part of it is showing.
 */
export async function topVisiblePerson(page, cardSelectors) {
  const cards = await mountedCards(page, cardSelectors);
  return cards.find((c) => c.bottom > 40) || cards[0] || null;
}

/**
 * Continuous send loop.
 *
 * Streams down the list from wherever the user left it, sending to each person
 * in turn, and keeps going until paused or stopped. Unlike the batch runner this
 * does NOT enforce a daily cap - the operator decides when to stop. The hard
 * safety stops remain: a visible captcha, checkpoint or restriction banner ends
 * the run immediately, because continuing past one turns a soft signal into a
 * hard one.
 *
 * Events: person, sent, failed, skipped, blocked, waiting, paused, resumed,
 *         scrolling, exhausted, done
 */
export class LiveSession extends EventEmitter {
  constructor({ page, settings, selectors, template, sendFn = sendToPerson }) {
    super();
    this.page = page;
    this.settings = settings;
    this.sel = selectors;
    this.template = template;
    this.sendFn = sendFn;

    this.paused = false;
    this.stopped = false;
    this.processed = new Set();
    this.sent = 0;
    this.failed = 0;
  }

  pause() { if (!this.paused) { this.paused = true; this.emit('paused'); } }
  resume() { if (this.paused) { this.paused = false; this.emit('resumed'); } }
  togglePause() { this.paused ? this.resume() : this.pause(); }
  stop() { this.stopped = true; }

  stopRequested() {
    return this.stopped || fs.existsSync(STOP_FILE);
  }

  /** Sleep that stays responsive to pause/stop, and reports the countdown. */
  async wait(ms, label) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.stopRequested()) return false;
      if (this.paused) {
        // Pausing freezes the countdown rather than burning through it.
        while (this.paused && !this.stopRequested()) await sleep(250);
        if (this.stopRequested()) return false;
        continue;
      }
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      this.emit('waiting', { secondsLeft: left, label });
      await sleep(Math.min(1000, Math.max(50, end - Date.now())));
    }
    return true;
  }

  /** Next person at or below the current position who hasn't been handled. */
  async nextTarget() {
    const sentUrls = history.sentUrlSet();
    let emptyScrolls = 0;

    while (!this.stopRequested()) {
      const cards = await mountedCards(this.page, this.sel.connectionCard);

      const candidate = cards.find(
        (c) =>
          !this.processed.has(c.slug) &&
          !sentUrls.has(history.normalizeUrl(c.profileUrl)) &&
          c.bottom > 40
      );

      if (candidate) return candidate;

      // Mark everything currently above the fold as handled so we never walk
      // backwards, then pull in more.
      for (const c of cards) if (c.bottom <= 40) this.processed.add(c.slug);

      this.emit('scrolling', { mounted: cards.length });
      const s = await scrollStep(this.page, this.sel.connectionCard, 0.8);
      await sleep(rand(1200, 2600));

      emptyScrolls++;
      if (s?.atBottom && emptyScrolls > 4) {
        this.emit('exhausted', {});
        return null;
      }
      if (emptyScrolls > 40) {
        this.emit('exhausted', { reason: 'no new cards' });
        return null;
      }
    }
    return null;
  }

  async run() {
    let consecutiveFailures = 0;
    let reason = 'stopped';
    let sinceLongPause = 0;
    const [lpLo, lpHi] = this.settings.longPauseEveryN || [6, 12];
    let nextLongPause = rand(lpLo, lpHi);

    while (!this.stopRequested()) {
      if (this.paused) {
        while (this.paused && !this.stopRequested()) await sleep(250);
        continue;
      }

      const blocked = await detectBlock(this.page, this.sel);
      if (blocked) {
        this.emit('blocked', { kind: blocked });
        reason = `blocked:${blocked}`;
        break;
      }

      const person = await this.nextTarget();
      if (!person) { reason = this.stopRequested() ? 'stopped' : 'end-of-list'; break; }

      this.processed.add(person.slug);
      const text = buildMessageExact(this.template, person);
      this.emit('person', { person, index: this.sent + this.failed + 1 });

      let result;
      try {
        result = await this.sendFn(this.page, person, text, this.settings, this.sel);
      } catch (err) {
        result = { ok: false, reason: `exception:${err.message}` };
      }

      if (result.blocked) {
        this.emit('blocked', { kind: result.blocked, person });
        reason = `blocked:${result.blocked}`;
        break;
      }

      if (result.ok) {
        this.sent++;
        sinceLongPause++;
        consecutiveFailures = 0;
        history.record({ profileUrl: person.profileUrl, name: person.name, message: text, dryRun: false });
        this.emit('sent', { person, text, total: this.sent });
      } else {
        this.failed++;
        consecutiveFailures++;
        this.emit('failed', { person, reason: result.reason });
        if (consecutiveFailures >= (this.settings.maxConsecutiveFailures ?? 3)) {
          reason = 'too-many-consecutive-failures';
          break;
        }
      }

      let ms = humanDelay(this.settings);
      let label = 'next';
      if (sinceLongPause >= nextLongPause) {
        ms = longPauseDelay(this.settings);
        label = 'long break';
        sinceLongPause = 0;
        nextLongPause = rand(lpLo, lpHi);
      }
      if (!(await this.wait(ms, label))) { reason = 'stopped'; break; }
    }

    this.emit('done', { reason, sent: this.sent, failed: this.failed });
    return { reason, sent: this.sent, failed: this.failed };
  }
}
