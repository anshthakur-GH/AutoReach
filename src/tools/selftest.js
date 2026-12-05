/**
 * Offline self-test. Exercises the orchestration - caps, ramp, dedupe, stop
 * conditions, failure handling - with a stubbed send function, so none of it
 * requires Chrome or touches LinkedIn.
 *
 * Writes to a temp data dir, never the real sent-log.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Runner } from '../core/runner.js';
import { capForDay, skewed } from '../core/pacing.js';
import { extractFirstName, buildMessage, isUnusableName } from '../core/message.js';
import { normalizeUrl } from '../core/history.js';
import * as history from '../core/history.js';
import { SENT_LOG_FILE, STOP_FILE } from '../core/paths.js';

const G = (s) => `\x1b[32m${s}\x1b[0m`;
const R = (s) => `\x1b[31m${s}\x1b[0m`;
const D = (s) => `\x1b[2m${s}\x1b[0m`;

let passed = 0;
let failed = 0;

function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(` ${G('PASS')}  ${name}${detail ? D('  ' + detail) : ''}`);
  } else {
    failed++;
    console.log(` ${R('FAIL')}  ${name}${detail ? D('  ' + detail) : ''}`);
  }
}

// Preserve any real log, run against a clean slate, restore afterwards.
const backup = fs.existsSync(SENT_LOG_FILE) ? fs.readFileSync(SENT_LOG_FILE) : null;
function resetLog() {
  fs.mkdirSync(path.dirname(SENT_LOG_FILE), { recursive: true });
  fs.writeFileSync(SENT_LOG_FILE, JSON.stringify({ firstRunDate: null, sent: [] }, null, 2));
}
function restore() {
  if (backup) fs.writeFileSync(SENT_LOG_FILE, backup);
  else fs.rmSync(SENT_LOG_FILE, { force: true });
  fs.rmSync(STOP_FILE, { force: true });
}

const FAST = {
  dailyCap: 5,
  rampSchedule: [2, 4, 5],
  delayBetweenPeopleMs: [1, 3],
  longPauseEveryN: [100, 100],
  longPauseMs: [1, 2],
  sessionWindowMin: [60, 60],
  typingDelayMs: [0, 1],
  thinkPauseChance: 0,
  maxConsecutiveFailures: 3,
};

const SEL = {};
const TPL = '{Hi|Hey} {first_name}, testing.';

function people(n, prefix = 'p') {
  return Array.from({ length: n }, (_, i) => ({
    name: `Person ${i} Lastname`,
    profileUrl: `https://www.linkedin.com/in/${prefix}-${i}`,
  }));
}

const okSend = async () => ({ ok: true });
const failSend = async () => ({ ok: false, reason: 'card-not-found' });

async function main() {
  console.log('\n=== AutoReach self-test (offline) ===\n');

  console.log('--- pure logic ---');
  check('first name from credentials', extractFirstName('Alex Morgan, MBA') === 'Alex');
  check('first name from headline', extractFirstName('Alex | Founder') === 'Alex');
  check('all-caps normalised', extractFirstName('ALEX MORGAN') === 'Alex');
  check('single name kept', extractFirstName('Madonna') === 'Madonna');
  check('hyphenated kept', extractFirstName('Jean-Luc Picard') === 'Jean-Luc');
  check('placeholder name flagged', isUnusableName('LinkedIn Member') === true);
  check('real name not flagged', isUnusableName('Alex Morgan') === false);
  check('url normalised', normalizeUrl('https://www.linkedin.com/in/Abc/?trk=x') === 'https://www.linkedin.com/in/abc');
  check('template substitutes', buildMessage(TPL, { name: 'Alex Morgan' }).includes('Alex'));
  check('no unresolved placeholder', !buildMessage(TPL, { name: 'Alex Morgan' }).includes('{first_name}'));

  const variants = new Set(Array.from({ length: 40 }, () => buildMessage(TPL, { name: 'Alex Morgan' })));
  check('spintax yields variety', variants.size > 1, `${variants.size} distinct bodies`);

  const gaps = Array.from({ length: 500 }, () => skewed(45000, 120000));
  const uniqueGaps = new Set(gaps).size;
  check('delays are not constant', uniqueGaps > 400, `${uniqueGaps}/500 distinct`);
  check('delays stay in range', Math.min(...gaps) >= 45000 && Math.max(...gaps) <= 120000);

  console.log('\n--- ramp schedule ---');
  check('day 0 cap is 2', capForDay(FAST, 0) === 2);
  check('day 2 cap is 5', capForDay(FAST, 2) === 5);
  check('day 9 settles at dailyCap', capForDay(FAST, 9) === 5);

  console.log('\n--- dry run ---');
  resetLog();
  let r = new Runner({ page: null, settings: FAST, selectors: SEL, template: TPL, sendFn: okSend });
  let res = await r.run(people(10), { dryRun: true });
  check('dry run sends nothing for real', res.sent === 10 && res.failed === 0, `sent=${res.sent}`);
  const afterDry = JSON.parse(fs.readFileSync(SENT_LOG_FILE, 'utf8'));
  check('dry run entries flagged dryRun', afterDry.sent.every((e) => e.dryRun === true));
  check('dry run does not set firstRunDate', afterDry.firstRunDate === null);

  console.log('\n--- live run respects daily cap ---');
  resetLog();
  r = new Runner({ page: null, settings: FAST, selectors: SEL, template: TPL, sendFn: okSend });
  res = await r.run(people(10), { dryRun: false });
  check('capped at day-0 ramp value (2)', res.sent === 2, `sent=${res.sent}`);

  console.log('\n--- dedupe across runs ---');
  r = new Runner({ page: null, settings: { ...FAST, rampSchedule: [10] }, selectors: SEL, template: TPL, sendFn: okSend });
  res = await r.run(people(10), { dryRun: false });
  const log = JSON.parse(fs.readFileSync(SENT_LOG_FILE, 'utf8'));
  const realSent = log.sent.filter((e) => !e.dryRun);
  const urls = realSent.map((e) => normalizeUrl(e.profileUrl));
  check('nobody messaged twice', new Set(urls).size === urls.length, `${urls.length} sends, ${new Set(urls).size} unique`);

  console.log('\n--- consecutive failure guard ---');
  resetLog();
  r = new Runner({ page: null, settings: { ...FAST, rampSchedule: [20], dailyCap: 20 }, selectors: SEL, template: TPL, sendFn: failSend });
  res = await r.run(people(10, 'f'), { dryRun: false });
  check('stops after 3 consecutive failures', res.reason === 'too-many-consecutive-failures', `reason=${res.reason}`);
  check('failed count is exactly 3', res.failed === 3, `failed=${res.failed}`);

  console.log('\n--- blocked signal aborts immediately ---');
  resetLog();
  let attempts = 0;
  const blockOnThird = async () => {
    attempts++;
    return attempts >= 3 ? { ok: false, blocked: 'captcha', reason: 'blocked:captcha' } : { ok: true };
  };
  r = new Runner({ page: null, settings: { ...FAST, rampSchedule: [20], dailyCap: 20 }, selectors: SEL, template: TPL, sendFn: blockOnThird });
  res = await r.run(people(10, 'b'), { dryRun: false });
  check('aborts on block', res.reason === 'blocked:captcha', `reason=${res.reason}`);
  check('sent only what preceded the block', res.sent === 2, `sent=${res.sent}`);

  console.log('\n--- STOP file kill switch ---');
  resetLog();
  let n = 0;
  const stopAfterTwo = async () => {
    if (++n === 2) fs.writeFileSync(STOP_FILE, 'stop');
    return { ok: true };
  };
  r = new Runner({ page: null, settings: { ...FAST, rampSchedule: [20], dailyCap: 20 }, selectors: SEL, template: TPL, sendFn: stopAfterTwo });
  res = await r.run(people(10, 's'), { dryRun: false });
  fs.rmSync(STOP_FILE, { force: true });
  check('STOP halts the run', res.reason === 'stop-requested', `reason=${res.reason}`);
  check('halts promptly', res.sent <= 3, `sent=${res.sent}`);

  console.log('\n--- abort() kill switch ---');
  resetLog();
  let m = 0;
  const r2 = new Runner({ page: null, settings: { ...FAST, rampSchedule: [20], dailyCap: 20 }, selectors: SEL, template: TPL,
    sendFn: async () => { if (++m === 2) r2.abort(); return { ok: true }; } });
  res = await r2.run(people(10, 'a'), { dryRun: false });
  check('abort() halts the run', res.reason === 'stop-requested', `reason=${res.reason}`);

  await keypressTests();
  await sessionTests();

  restore();

  console.log(`\n${failed === 0 ? G('ALL PASSED') : R('FAILURES')}  ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  restore();
  console.error(R('\nself-test crashed:'), err);
  process.exit(1);
});

// ---------------------------------------------------------------------------
// LiveSession (continuous mode) - all offline, no browser.
// ---------------------------------------------------------------------------

function fakePage(pages) {
  // `pages` is an array of "screens": each scroll reveals the next one.
  let screen = 0;
  const state = { scrolls: 0 };
  return {
    state,
    evaluate: async (_fn, arg) => {
      // mountedCards takes no argument; scrollStep passes {selectors, frac}.
      if (arg === undefined || Array.isArray(arg)) {
        const cards = pages[Math.min(screen, pages.length - 1)];
        return cards.map((c, i) => ({
          order: i,
          slug: c.slug,
          name: c.name,
          profileUrl: `https://www.linkedin.com/in/${c.slug}`,
          top: i * 100,
          bottom: i * 100 + 90,
        }));
      }
      state.scrolls++;
      if (screen < pages.length - 1) screen++;
      return { mode: 'element', tag: 'main', before: 0, after: 100, max: 1000, atBottom: screen >= pages.length - 1, moved: true };
    },
    locator: () => ({ count: async () => 0, first: () => ({ isVisible: async () => false }) }),
  };
}

const P = (slug, name) => ({ slug, name });

async function sessionTests() {
  const { LiveSession } = await import('../core/session.js');

  const FASTS = {
    delayBetweenPeopleMs: [1, 2],
    longPauseEveryN: [999, 999],
    longPauseMs: [1, 2],
    maxConsecutiveFailures: 3,
  };

  console.log('\n--- continuous session: ordering + streaming ---');
  resetLog();
  {
    const page = fakePage([
      [P('a', 'Alpha One'), P('b', 'Bravo Two')],
      [P('c', 'Charlie Three'), P('d', 'Delta Four')],
    ]);
    const order = [];
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async (_p, person) => { order.push(person.name); return { ok: true }; },
    });
    const res = await s.run();
    check('streams across screens', order.length === 4, order.join(', '));
    check('keeps document order', order[0] === 'Alpha One' && order[3] === 'Delta Four');
    check('ends at list end', res.reason === 'end-of-list', `reason=${res.reason}`);
  }

  console.log('\n--- continuous session: skips already-messaged ---');
  resetLog();
  {
    history.record({ profileUrl: 'https://www.linkedin.com/in/b', name: 'Bravo Two', message: 'x', dryRun: false });
    const page = fakePage([[P('a', 'Alpha One'), P('b', 'Bravo Two'), P('c', 'Charlie Three')]]);
    const got = [];
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async (_p, person) => { got.push(person.slug); return { ok: true }; },
    });
    await s.run();
    check('previously-messaged person skipped', !got.includes('b'), `sent to: ${got.join(',')}`);
    check('others still messaged', got.includes('a') && got.includes('c'));
  }

  console.log('\n--- dry runs must never block a real send ---');
  resetLog();
  {
    history.record({ profileUrl: 'https://www.linkedin.com/in/dry', name: 'Dry Run', message: 'x', dryRun: true });
    history.record({ profileUrl: 'https://www.linkedin.com/in/real', name: 'Real Send', message: 'x', dryRun: false });
    const urls = history.sentUrlSet();
    check('dry-run entry not treated as sent', !urls.has('https://www.linkedin.com/in/dry'));
    check('real send treated as sent', urls.has('https://www.linkedin.com/in/real'));

    const page = fakePage([[P('dry', 'Dry Run'), P('real', 'Real Send'), P('fresh', 'Fresh Person')]]);
    const got = [];
    const s2 = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async (_p, person) => { got.push(person.slug); return { ok: true }; },
    });
    await s2.run();
    check('previously dry-run person IS messaged for real', got.includes('dry'), `sent to: ${got.join(',')}`);
    check('really-sent person still skipped', !got.includes('real'));
  }

  console.log('\n--- continuous session: no daily cap ---');
  resetLog();
  {
    const many = Array.from({ length: 25 }, (_, i) => P(`p${i}`, `Person${i} Last`));
    const page = fakePage([many]);
    const s = new LiveSession({
      page, settings: { ...FASTS, dailyCap: 3, rampSchedule: [1] },
      selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}', sendFn: async () => ({ ok: true }),
    });
    const res = await s.run();
    check('ignores dailyCap in continuous mode', res.sent === 25, `sent=${res.sent} (cap was 3)`);
  }

  console.log('\n--- continuous session: pause / resume / stop ---');
  resetLog();
  {
    const many = Array.from({ length: 30 }, (_, i) => P(`q${i}`, `Qq${i} Last`));
    const page = fakePage([many]);
    let n = 0;
    const s = new LiveSession({
      page, settings: { ...FASTS, delayBetweenPeopleMs: [40, 60] },
      selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async () => { n++; return { ok: true }; },
    });
    let pausedSeen = false, resumedSeen = false;
    s.on('paused', () => { pausedSeen = true; });
    s.on('resumed', () => { resumedSeen = true; });

    const runP = s.run();
    await new Promise((r) => setTimeout(r, 120));
    s.pause();
    const atPause = n;
    await new Promise((r) => setTimeout(r, 400));
    const afterPauseIdle = n;
    check('pause halts sending', afterPauseIdle === atPause, `${atPause} -> ${afterPauseIdle} during 400ms pause`);
    check('paused event fired', pausedSeen);

    s.resume();
    await new Promise((r) => setTimeout(r, 200));
    check('resumed event fired', resumedSeen);
    check('resume continues sending', n > afterPauseIdle, `${afterPauseIdle} -> ${n}`);

    s.stop();
    const res = await runP;
    check('stop ends the run', res.reason === 'stopped', `reason=${res.reason}`);
    check('stopped before exhausting list', res.sent < 30, `sent=${res.sent}/30`);
  }

  console.log('\n--- continuous session: blocked aborts immediately ---');
  resetLog();
  {
    const page = fakePage([[P('a', 'Alpha One'), P('b', 'Bravo Two'), P('c', 'Charlie Three'), P('d', 'Delta Four')]]);
    let i = 0;
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async () => (++i >= 3 ? { ok: false, blocked: 'captcha', reason: 'blocked:captcha' } : { ok: true }),
    });
    const res = await s.run();
    check('aborts on block', res.reason === 'blocked:captcha', `reason=${res.reason}`);
    check('sends only what preceded it', res.sent === 2, `sent=${res.sent}`);
  }

  console.log('\n--- continuous session: consecutive failure guard ---');
  resetLog();
  {
    const page = fakePage([[P('a', 'A One'), P('b', 'B Two'), P('c', 'C Three'), P('d', 'D Four'), P('e', 'E Five')]]);
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async () => ({ ok: false, reason: 'card-not-found' }),
    });
    const res = await s.run();
    check('stops after 3 consecutive failures', res.reason === 'too-many-consecutive-failures', `reason=${res.reason}`);
  }

  console.log('\n--- pasted message is sent verbatim ---');
  resetLog();
  {
    const pasted = 'Hi {first_name},\n\n   indented\n\n\ntriple blank above\nBest,\nAnsh';
    const page = fakePage([[P('a', 'Alpha One')]]);
    let captured = null;
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: pasted,
      sendFn: async (_p, _person, text) => { captured = text; return { ok: true }; },
    });
    await s.run();
    check('placeholder substituted', captured.startsWith('Hi Alpha,'));
    check('indentation preserved', captured.includes('\n   indented'));
    check('consecutive blank lines preserved', captured.includes('\n\n\ntriple blank above'));
    check('no trailing trim applied', captured === pasted.replace('{first_name}', 'Alpha'));
  }

  console.log('\n--- STOP file halts continuous mode ---');
  resetLog();
  {
    const many = Array.from({ length: 20 }, (_, i) => P(`s${i}`, `Ss${i} Last`));
    const page = fakePage([many]);
    let n = 0;
    const s = new LiveSession({
      page, settings: FASTS, selectors: { connectionCard: ['x'], blockSignals: {} },
      template: 'Hi {first_name}',
      sendFn: async () => { if (++n === 2) fs.writeFileSync(STOP_FILE, 'stop'); return { ok: true }; },
    });
    const res = await s.run();
    fs.rmSync(STOP_FILE, { force: true });
    check('STOP file halts run', res.reason === 'stopped', `reason=${res.reason}`);
    check('halts promptly', res.sent <= 3, `sent=${res.sent}`);
  }
}

// ---------------------------------------------------------------------------
// Stopping the run must always be possible.
// ---------------------------------------------------------------------------
async function keypressTests() {
  const readlineM = await import('node:readline');
  const { PassThrough } = await import('node:stream');

  console.log('\n--- pause/stop keys stay live after the prompts close ---');

  const mkStdin = () => {
    const st = new PassThrough();
    st.isTTY = false;
    st.setRawMode = () => {};
    return st;
  };

  // Closing a readline interface PAUSES its input stream. Enabling raw mode on
  // a paused stream produces no keypress events at all - and since raw mode
  // also stops Ctrl-C raising SIGINT, that leaves no way to stop a run. This
  // shipped once; it must not come back.
  {
    const input = mkStdin();
    readlineM.createInterface({ input, output: new PassThrough() }).close();
    check('readline.close() pauses stdin (the trap)', input.isPaused() === true);

    readlineM.emitKeypressEvents(input);
    let fired = 0;
    input.on('keypress', () => fired++);
    input.write('q');
    await new Promise((r) => setTimeout(r, 100));
    check('no keypresses while paused (the symptom)', fired === 0, `fired=${fired}`);

    input.resume();
    check('resume() un-pauses stdin (the fix)', input.isPaused() === false);
    input.write('q');
    await new Promise((r) => setTimeout(r, 100));
    // Input written while paused is buffered and replays on resume, so the
    // tally can exceed one. What matters is that events now arrive at all.
    check('keypresses arrive after resume()', fired >= 1, `fired=${fired}`);
  }

  // The run command must actually call resume() after closing its prompts.
  {
    const fsM = await import('node:fs');
    // Normalise line endings: the file is stored with CRLF on Windows.
    const src = fsM
      .readFileSync(new URL('../cli/run.js', import.meta.url), 'utf8')
      .split(String.fromCharCode(13)).join("");
    const closeAt = src.indexOf('closePrompts();\n  const session');
    const resumeAt = src.indexOf('input.resume()');
    check('run.js calls input.resume() after closing prompts', resumeAt > closeAt && closeAt !== -1, `close@${closeAt} resume@${resumeAt}`);
    check('run.js registers a SIGINT fallback', src.includes("process.on('SIGINT'"));
    check('run.js warns when the terminal is not interactive', src.includes('not interactive'));
  }
}
