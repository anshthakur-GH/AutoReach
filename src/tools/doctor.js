import { loadSettings } from '../core/settings.js';
import { loadSelectors, resolve, anyVisible } from '../core/selectors.js';
import { attach, findLinkedInPage, healthChecks, listPages } from '../core/browser.js';

const GREEN = (s) => `\x1b[32m${s}\x1b[0m`;
const RED = (s) => `\x1b[31m${s}\x1b[0m`;
const YELLOW = (s) => `\x1b[33m${s}\x1b[0m`;
const DIM = (s) => `\x1b[2m${s}\x1b[0m`;

export async function doctor() {
  const settings = loadSettings();
  const sel = loadSelectors();

  console.log('\n=== AutoReach doctor ===\n');

  const { browser, context, version } = await attach(settings);
  console.log(GREEN('OK'), 'Attached over CDP');
  console.log(DIM(`   ${version?.Browser || 'unknown build'}`));

  const pages = await listPages(context);
  console.log(DIM(`   ${pages.length} tab(s) open in that window`));

  const page = await findLinkedInPage(context);
  console.log(GREEN('OK'), 'LinkedIn tab found');
  console.log(DIM(`   ${page.url()}`));

  console.log('\n--- Automation fingerprint ---');
  const { checks } = await healthChecks(page);
  let criticalFailed = false;
  for (const c of checks) {
    const mark = c.pass ? GREEN('PASS') : c.critical ? RED('FAIL') : YELLOW('WARN');
    if (!c.pass && c.critical) criticalFailed = true;
    console.log(` ${mark}  ${c.name}`);
    console.log(DIM(`        ${c.detail}`));
  }

  console.log('\n--- Selectors ---');
  const groups = Object.entries(sel).filter(
    ([k, v]) => Array.isArray(v) && !k.startsWith('_')
  );
  let dead = 0;
  for (const [key, candidates] of groups) {
    const hit = await resolve(page, candidates);
    if (hit) {
      const count = await page.locator(hit).count();
      console.log(` ${GREEN('PASS')}  ${key.padEnd(22)} ${count} match(es)`);
      console.log(DIM(`        ${hit}`));
    } else {
      dead++;
      console.log(` ${RED('DEAD')}  ${key.padEnd(22)} no candidate matched`);
      console.log(DIM(`        tried: ${candidates.join('  |  ')}`));
    }
  }

  console.log('\n--- Block signals (should all be absent) ---');
  for (const [kind, list] of Object.entries(sel.blockSignals || {})) {
    if (kind.startsWith('_') || !Array.isArray(list)) continue;
    const visible = await anyVisible(page, list);
    const inDom = await resolve(page, list);
    if (visible) console.log(` ${RED('VISIBLE')}  ${kind} -> ${visible}`);
    else if (inDom) console.log(` ${GREEN('clear')}    ${kind} ${DIM('(present in DOM but hidden - not a block)')}`);
    else console.log(` ${GREEN('clear')}    ${kind}`);
  }

  console.log('');
  if (criticalFailed) {
    console.log(RED('A critical fingerprint check failed.'));
    console.log('The detection assumptions behind this tool do not hold. Do not send until resolved.');
  } else if (dead) {
    console.log(YELLOW(`${dead} selector group(s) dead.`));
    console.log('Run `npm run discover` on this page, then update config/selectors.json.');
  } else {
    console.log(GREEN('All checks passed.'));
  }
  console.log('');

  await browser.close();
  return { criticalFailed, dead };
}

doctor().catch((err) => {
  console.error('\n' + RED('doctor failed:'), err.message + '\n');
  process.exit(1);
});
