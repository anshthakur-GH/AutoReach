import { locateAll, locateFirst, anyVisible } from './selectors.js';
import { scrollPause, dwell, sleep, rand, chance } from './pacing.js';
import { normalizeUrl } from './history.js';
import { isUnusableName } from './message.js';

export async function detectBlock(page, sel) {
  for (const [kind, list] of Object.entries(sel.blockSignals || {})) {
    if (await anyVisible(page, list)) return kind;
  }
  return null;
}

/**
 * Harvest people directly from profile links. More durable than card containers,
 * whose class names LinkedIn regenerates - used as the fallback path.
 */
async function harvestByLinks(page) {
  return page.evaluate(() => {
    const out = [];
    for (const a of document.querySelectorAll('a[href*="/in/"]')) {
      const href = a.href;
      if (!/\/in\/[^/]+/.test(href)) continue;
      // Prefer an explicit name node, else the link's own trimmed text.
      let name = '';
      const strong = a.querySelector("p, span[dir='ltr'], span[aria-hidden='true']");
      if (strong) name = strong.textContent.trim();
      if (!name) name = a.textContent.trim();
      name = name.split('\n')[0].trim();
      if (!name) continue;
      out.push({ name, profileUrl: href });
    }
    return out;
  });
}

async function harvestByCards(page, sel) {
  const cards = await locateAll(page, sel.connectionCard);
  if (!cards) return null;
  const n = await cards.count();
  if (!n) return null;

  const people = [];
  for (let i = 0; i < n; i++) {
    const card = cards.nth(i);
    try {
      const link = await locateFirst(card, sel.cardProfileLink);
      if (!link) continue;
      const href = await link.getAttribute('href');
      if (!href || !/\/in\//.test(href)) continue;

      const nameEl = await locateFirst(card, sel.cardName);
      let name = nameEl ? (await nameEl.innerText()).trim() : (await link.innerText()).trim();
      name = name.split('\n')[0].trim();
      if (!name) continue;

      people.push({ name, profileUrl: new URL(href, 'https://www.linkedin.com').href, cardIndex: i });
    } catch {
      // A card that re-rendered mid-read is skipped rather than aborting the scrape.
    }
  }
  return people.length ? people : null;
}

function dedupe(people) {
  const seen = new Set();
  const out = [];
  for (const p of people) {
    const key = normalizeUrl(p.profileUrl);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ ...p, profileUrl: key });
  }
  return out;
}

/**
 * Scroll the connections list until it stops growing, then extract everyone.
 * Scrolling is incremental with randomised pauses rather than a jump to the
 * bottom - the scroll pattern is itself observable.
 */
export async function scrapeConnections(page, settings, sel, emit = () => {}) {
  await sleep(dwell(settings));

  let stable = 0;
  let lastCount = 0;
  const maxRounds = settings.maxScrollRounds ?? 120;

  for (let round = 0; round < maxRounds && stable < 3; round++) {
    const block = await detectBlock(page, sel);
    if (block) return { people: [], blocked: block };

    await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * (0.6 + Math.random() * 0.5))));
    await sleep(scrollPause(settings));

    // Occasional small scroll-back: humans overshoot and correct.
    if (chance(0.15)) {
      await page.evaluate(() => window.scrollBy(0, -Math.round(120 + Math.random() * 200)));
      await sleep(rand(400, 1200));
    }

    const more = await locateFirst(page, sel.loadMoreButton);
    if (more && (await more.isVisible().catch(() => false))) {
      await more.click().catch(() => {});
      await sleep(rand(1500, 3200));
    }

    const current = await harvestByLinks(page);
    const count = dedupe(current).length;
    emit('progress', { phase: 'scroll', round, found: count });

    stable = count === lastCount ? stable + 1 : 0;
    lastCount = count;
  }

  let people = await harvestByCards(page, sel);
  let method = 'cards';
  if (!people) {
    people = await harvestByLinks(page);
    method = 'links';
  }

  people = dedupe(people);

  const skipped = people.filter((p) => isUnusableName(p.name));
  people = people.filter((p) => !isUnusableName(p.name));

  return { people, skipped, method, blocked: null };
}
