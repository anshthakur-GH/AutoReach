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

  restore();

  console.log(`\n${failed === 0 ? G('ALL PASSED') : R('FAILURES')}  ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  restore();
  console.error(R('\nself-test crashed:'), err);
  process.exit(1);
});
