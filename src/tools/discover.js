import fs from 'node:fs';
import path from 'node:path';
import { loadSettings } from '../core/settings.js';
import { attach, findLinkedInPage } from '../core/browser.js';
import { DATA_DIR } from '../core/paths.js';

/**
 * Dumps candidate selectors from whatever LinkedIn is actually serving today,
 * so selectors.json gets written from observation rather than from memory.
 */
async function discover() {
  const settings = loadSettings();
  const { browser, context } = await attach(settings);
  const page = await findLinkedInPage(context);

  console.log('\n=== AutoReach selector discovery ===');
  console.log('Page:', page.url(), '\n');

  const report = await page.evaluate(() => {
    const out = {};

    const cssPath = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const bits = [];
      let cur = el;
      for (let d = 0; cur && cur.nodeType === 1 && d < 4; d++, cur = cur.parentElement) {
        let s = cur.tagName.toLowerCase();
        if (cur.id) { bits.unshift(`#${cur.id}`); break; }
        const stable = [...cur.classList].filter((c) => !/^(ember|artdeco-.*--\d|_)/.test(c)).slice(0, 2);
        if (stable.length) s += '.' + stable.join('.');
        for (const a of ['data-view-name', 'componentkey', 'data-test-id', 'role']) {
          if (cur.hasAttribute(a)) { s += `[${a}="${cur.getAttribute(a)}"]`; break; }
        }
        bits.unshift(s);
      }
      return bits.join(' > ');
    };

    // 1. Profile links - the backbone of the connections list.
    const links = [...document.querySelectorAll('a[href*="/in/"]')];
    out.profileLinks = {
      count: links.length,
      samplePaths: [...new Set(links.slice(0, 12).map((a) => cssPath(a)))],
      sampleText: links.slice(0, 6).map((a) => a.textContent.trim().split('\n')[0]),
    };

    // 2. Repeated ancestor containers = the card/row element.
    const tally = {};
    for (const a of links) {
      let cur = a.parentElement;
      for (let d = 0; cur && d < 6; d++, cur = cur.parentElement) {
        if (cur.tagName === 'LI' || cur.getAttribute?.('componentkey') || cur.getAttribute?.('data-view-name')) {
          const p = cssPath(cur);
          if (p) tally[p] = (tally[p] || 0) + 1;
          break;
        }
      }
    }
    out.candidateCards = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([sel, n]) => ({ sel, n }));

    // 3. Buttons, grouped by label.
    const btns = {};
    for (const b of document.querySelectorAll('button, a[role="button"]')) {
      const label = (b.innerText || b.getAttribute('aria-label') || '').trim().split('\n')[0].slice(0, 40);
      if (!label) continue;
      (btns[label] ||= { count: 0, paths: new Set() });
      btns[label].count++;
      if (btns[label].paths.size < 2) btns[label].paths.add(cssPath(b));
    }
    out.buttons = Object.entries(btns)
      .filter(([l]) => /message|load more|show more|send|connect|next/i.test(l))
      .map(([label, v]) => ({ label, count: v.count, paths: [...v.paths] }));

    // 4. Any open message composer.
    out.composers = [...document.querySelectorAll('[contenteditable="true"]')].map((el) => ({
      path: cssPath(el),
      role: el.getAttribute('role'),
      ariaLabel: el.getAttribute('aria-label'),
      classes: el.className?.toString().slice(0, 120),
    }));

    return out;
  });

  console.log('--- Profile links ---');
  console.log(`found: ${report.profileLinks.count}`);
  report.profileLinks.samplePaths.forEach((p) => console.log('  ', p));
  console.log('sample names:', report.profileLinks.sampleText);

  console.log('\n--- Candidate card containers (most repeated wins) ---');
  report.candidateCards.forEach(({ sel, n }) => console.log(`   x${String(n).padEnd(4)} ${sel}`));

  console.log('\n--- Relevant buttons ---');
  report.buttons.forEach((b) => {
    console.log(`   "${b.label}" x${b.count}`);
    b.paths.forEach((p) => console.log('       ', p));
  });

  console.log('\n--- Composers (open a message window first to populate this) ---');
  report.composers.forEach((c) => console.log('   ', c.path, c.ariaLabel ? `[${c.ariaLabel}]` : ''));

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const out = path.join(DATA_DIR, 'discovery.json');
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\nFull dump: ${out}`);
  console.log('Update config/selectors.json from the above, then run `npm run doctor`.\n');

  await browser.close();
}

discover().catch((err) => {
  console.error('\ndiscover failed:', err.message, '\n');
  process.exit(1);
});
