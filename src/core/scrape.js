import { locateFirst, anyVisible } from './selectors.js';
import { scrollPause, dwell, sleep, rand, chance } from './pacing.js';
import { normalizeUrl } from './history.js';
import { isUnusableName } from './message.js';

export async function detectBlock(page, sel) {
  for (const [kind, list] of Object.entries(sel.blockSignals || {})) {
    if (kind.startsWith('_') || !Array.isArray(list)) continue;
    if (await anyVisible(page, list)) return kind;
  }
  return null;
}

/**
 * Scroll the list by one step.
 *
 * The connections page does NOT scroll the document - `document.scrollingElement`
 * has scrollHeight === clientHeight and window.scrollY never moves. The list
 * lives inside an inner scroll container (currently <main>). Scrolling the window
 * is a no-op, which silently caps a scrape at the ~10 cards that happen to be
 * mounted. So: find the card's nearest scrollable ancestor and scroll that,
 * falling back to the window only if no such container exists.
 *
 * Returns diagnostics so the caller can tell "no new content" from "not scrolling".
 */
export async function scrollStep(page, cardSelectors, fraction) {
  return page.evaluate(
    ({ selectors, frac }) => {
      const scrollableAncestor = (start) => {
        let el = start;
        while (el && el !== document.body && el !== document.documentElement) {
          if (el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 150) return el;
          el = el.parentElement;
        }
        return null;
      };

      let card = null;
      for (const sel of selectors) {
        try {
          const f = document.querySelector(sel);
          if (f) { card = f; break; }
        } catch { /* next */ }
      }

      let box = card ? scrollableAncestor(card) : null;

      if (!box) {
        box = [...document.querySelectorAll('main, [role="main"], div')].find(
          (e) => e.scrollHeight > e.clientHeight + 100 && e.clientHeight > 200
        ) || null;
      }

      const amount = Math.round((box ? box.clientHeight : window.innerHeight) * frac);

      if (box) {
        const before = box.scrollTop;
        box.scrollTop = Math.min(before + amount, box.scrollHeight);
        return {
          mode: 'element',
          tag: box.tagName.toLowerCase(),
          before,
          after: box.scrollTop,
          max: box.scrollHeight - box.clientHeight,
          atBottom: box.scrollTop >= box.scrollHeight - box.clientHeight - 4,
          moved: box.scrollTop !== before,
        };
      }

      const before = window.scrollY;
      window.scrollBy(0, amount);
      const se = document.scrollingElement || document.documentElement;
      return {
        mode: 'window',
        before,
        after: window.scrollY,
        max: se.scrollHeight - se.clientHeight,
        atBottom: window.scrollY >= se.scrollHeight - se.clientHeight - 4,
        moved: window.scrollY !== before,
      };
    },
    { selectors: cardSelectors, frac: fraction }
  );
}

/**
 * Read every connection card currently in the DOM.
 *
 * Two things this has to get right:
 *
 * 1. The list is VIRTUALISED - LinkedIn keeps only ~10 cards mounted and
 *    recycles them as you scroll. Harvesting once at the end would capture only
 *    the final screenful, so the caller accumulates across scroll rounds.
 *
 * 2. Harvesting must be scoped to the cards. The page carries ~60 `/in/` links
 *    while showing 10 connections - the rest are sidebar suggestions and other
 *    widgets, who are not your connections and must not be messaged.
 */
async function harvestVisibleCards(page, cardSelectors) {
  return page.evaluate((selectors) => {
    let cards = [];
    for (const sel of selectors) {
      try {
        const found = document.querySelectorAll(sel);
        if (found.length) { cards = [...found]; break; }
      } catch { /* next */ }
    }

    const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

    return cards
      .map((card) => {
        const link = card.querySelector("a[href*='/in/']");
        let profileUrl = link ? link.href : null;
        if (!profileUrl) {
          const key = card.getAttribute('componentkey') || '';
          const m = key.match(/^ConnectionCard_\d+-(.+)$/);
          if (m) profileUrl = `https://www.linkedin.com/in/${m[1]}`;
        }
        if (!profileUrl) return null;

        // Name, best source first. ARIA labels give the name on its own;
        // innerText glues name to headline with no separator
        // ("Alex MorganManaging Director - North & Senior Finance...").
        let name = '';

        const msg = card.querySelector(
          "a[aria-label^='Send a message to'], button[aria-label^='Send a message to']"
        );
        if (msg) name = clean(msg.getAttribute('aria-label').replace(/^Send a message to\s*/i, ''));

        if (!name) {
          const pic = card.querySelector("[aria-label$='profile picture']");
          if (pic) name = clean(pic.getAttribute('aria-label').replace(/[’']s profile picture$/i, ''));
        }

        if (!name) {
          const more = card.querySelector("button[aria-label^='More actions for']");
          if (more) name = clean(more.getAttribute('aria-label').replace(/^More actions for\s*/i, ''));
        }

        if (!name) {
          const p = card.querySelector("a[href*='/in/'] p");
          if (p) {
            name = clean([...p.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
            if (!name) name = clean(p.textContent).split('\n')[0];
          }
        }

        if (!name) return null;
        return { name, profileUrl };
      })
      .filter(Boolean);
  }, cardSelectors);
}

/**
 * Scroll the connections list until it stops yielding new people, accumulating
 * as we go. Scrolling is incremental with randomised pauses rather than a jump
 * to the bottom - the scroll pattern is itself observable.
 *
 * `opts.max` stops early once that many people are collected; useful for testing
 * against a large network without walking the whole list.
 */
export async function scrapeConnections(page, settings, sel, emit = () => {}, opts = {}) {
  const max = opts.max ?? settings.maxPeople ?? Infinity;
  await sleep(dwell(settings));

  const collected = new Map();
  const absorb = (rows) => {
    for (const r of rows) {
      const key = normalizeUrl(r.profileUrl);
      if (key && !collected.has(key)) collected.set(key, { name: r.name, profileUrl: key });
    }
  };

  absorb(await harvestVisibleCards(page, sel.connectionCard));

  let stable = 0;
  let lastCount = collected.size;
  let lastScroll = null;
  let neverMoved = true;
  const maxRounds = settings.maxScrollRounds ?? 600;

  for (let round = 0; round < maxRounds && stable < 5 && collected.size < max; round++) {
    const block = await detectBlock(page, sel);
    if (block) return { people: [], skipped: [], blocked: block, scroll: lastScroll };

    lastScroll = await scrollStep(page, sel.connectionCard, 0.6 + Math.random() * 0.5);
    if (lastScroll?.moved) neverMoved = false;
    await sleep(scrollPause(settings));

    // Humans overshoot and correct.
    if (chance(0.15)) {
      await scrollStep(page, sel.connectionCard, -(0.1 + Math.random() * 0.15));
      await sleep(rand(400, 1200));
    }

    const more = await locateFirst(page, sel.loadMoreButton);
    if (more && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {});
      await sleep(rand(1500, 3200));
    }

    // Absorb every round - cards are recycled out of the DOM as we pass them.
    absorb(await harvestVisibleCards(page, sel.connectionCard));

    emit('progress', { phase: 'scroll', round, found: collected.size, scroll: lastScroll });

    stable = collected.size === lastCount ? stable + 1 : 0;
    lastCount = collected.size;
  }

  const all = [...collected.values()];
  const skipped = all.filter((p) => isUnusableName(p.name));
  const people = all.filter((p) => !isUnusableName(p.name));

  return {
    people,
    skipped,
    method: 'cards',
    blocked: null,
    scroll: lastScroll,
    warning: neverMoved && collected.size <= 12
      ? 'The list never scrolled - no scrollable container responded. Selector or layout change.'
      : null,
  };
}
