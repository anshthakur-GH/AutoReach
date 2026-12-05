import fs from 'node:fs';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

import { loadSettings } from '../core/settings.js';
import { loadSelectors } from '../core/selectors.js';
import { attach, findLinkedInPage, healthChecks } from '../core/browser.js';
import { scrapeConnections } from '../core/scrape.js';
import { Runner, stopFileExists } from '../core/runner.js';
import { loadTemplate, buildMessage, unresolvedPlaceholders, looksSuspicious } from '../core/message.js';
import * as history from '../core/history.js';
import { capForDay } from '../core/pacing.js';
import { CONNECTIONS_FILE, STOP_FILE, DATA_DIR } from '../core/paths.js';
import { cmdRun } from './run.js';

const G = (s) => `\x1b[32m${s}\x1b[0m`;
const R = (s) => `\x1b[31m${s}\x1b[0m`;
const Y = (s) => `\x1b[33m${s}\x1b[0m`;
const D = (s) => `\x1b[2m${s}\x1b[0m`;
const B = (s) => `\x1b[1m${s}\x1b[0m`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--live') args.live = true;
    else if (a === '--dry-run') args.live = false;
    else if (a === '--limit') args.limit = parseInt(argv[++i], 10);
    else if (a === '--max') args.max = parseInt(argv[++i], 10);
    else if (a === '--fresh') args.fresh = true;
    else if (a.startsWith('--')) args[a.slice(2)] = true;
    else args._.push(a);
  }
  return args;
}

async function connect() {
  const settings = loadSettings();
  const selectors = loadSelectors();
  const { browser, context, version } = await attach(settings);
  const page = await findLinkedInPage(context);
  return { settings, selectors, browser, page, version };
}

async function cmdCheck() {
  const { browser, page, version } = await connect();
  console.log(G('\nAttached.'), D(version?.Browser || ''));
  console.log(D(`Tab: ${page.url()}\n`));
  const { checks } = await healthChecks(page);
  for (const c of checks) {
    const mark = c.pass ? G('PASS') : c.critical ? R('FAIL') : Y('WARN');
    console.log(` ${mark}  ${c.name}  ${D(c.detail)}`);
  }
  console.log('');
  await browser.close();
}

async function cmdScrape(args = {}) {
  const { settings, selectors, browser, page } = await connect();

  if (!/linkedin\.com\/mynetwork/.test(page.url())) {
    console.log(Y('\nHeads up:'), 'that tab is not on your connections list.');
    console.log(D(`  current: ${page.url()}`));
    console.log(D(`  expected something under: ${settings.connectionsUrl}`));
    console.log(D('  Navigate there in the Chrome window, then re-run.\n'));
  }

  console.log('\nScrolling the connections list...');
  if (args.max) console.log(D(`  stopping once ${args.max} people are collected`));

  const result = await scrapeConnections(
    page,
    settings,
    selectors,
    (ev, data) => {
      if (ev !== 'progress') return;
      const s = data.scroll;
      const pos = s ? `${s.tag || s.mode} ${s.after}/${s.max}${s.atBottom ? ' (bottom)' : ''}` : '';
      process.stdout.write(
        `\r  round ${String(data.round).padStart(3)}  found ${String(data.found).padStart(5)}  ${D(pos)}        `
      );
    },
    { max: args.max }
  );
  console.log('');

  if (result.blocked) {
    console.log(R(`\nBlocked: ${result.blocked}. Stopping.\n`));
    await browser.close();
    process.exit(1);
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONNECTIONS_FILE, JSON.stringify(result.people, null, 2));

  console.log(G(`\nFound ${result.people.length} connections`), D(`(via ${result.method})`));
  if (result.skipped?.length) {
    console.log(Y(`Skipped ${result.skipped.length}`), D('(restricted/placeholder names)'));
  }
  console.log(D(`Saved to ${CONNECTIONS_FILE}\n`));
  result.people.slice(0, 15).forEach((p, i) => console.log(`  ${String(i + 1).padStart(3)}. ${p.name}`));
  if (result.people.length > 15) console.log(D(`  ... and ${result.people.length - 15} more`));
  console.log('');

  await browser.close();
}

async function cmdSend(args) {
  const live = args.live === true;
  const { settings, selectors, browser, page } = await connect();
  const template = loadTemplate();

  let people;
  if (args.fresh || !fs.existsSync(CONNECTIONS_FILE)) {
    console.log('\nNo saved list (or --fresh given). Scraping first...');
    const r = await scrapeConnections(page, settings, selectors, () => {});
    if (r.blocked) {
      console.log(R(`Blocked: ${r.blocked}`));
      await browser.close();
      process.exit(1);
    }
    people = r.people;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CONNECTIONS_FILE, JSON.stringify(people, null, 2));
  } else {
    people = JSON.parse(fs.readFileSync(CONNECTIONS_FILE, 'utf8'));
  }

  const log = history.load();
  const dayIdx = history.dayIndex(log);
  const cap = capForDay(settings, dayIdx);
  const eligible = history.filterUnsent(people, log);

  console.log(`\n${B('AutoReach')} ${live ? R('LIVE SEND') : G('DRY RUN')}`);
  console.log(D('-'.repeat(52)));
  console.log(`  scraped          ${people.length}`);
  console.log(`  already messaged ${people.length - eligible.length}`);
  console.log(`  eligible         ${eligible.length}`);
  console.log(`  day index        ${dayIdx}  ${D(`(cap today: ${cap}, sent today: ${history.countToday(log)})`)}`);
  if (args.limit) console.log(`  --limit          ${args.limit}`);
  console.log(D('-'.repeat(52)));

  const preview = eligible.slice(0, 3);
  if (!preview.length) {
    console.log(Y('\nNobody left to message.\n'));
    await browser.close();
    return;
  }

  // Name parsing is heuristic across an unbounded space of display names.
  // Surface the doubtful ones across the WHOLE queue, not just the previewed few.
  const suspicious = eligible
    .map((p) => ({ p, why: looksSuspicious(p.name) }))
    .filter((x) => x.why);

  if (suspicious.length) {
    console.log(Y(`\n${suspicious.length} name(s) may not render well:`));
    suspicious.slice(0, 12).forEach((x) =>
      console.log(D(`  ${x.p.name}  ->  ${x.why}`))
    );
    if (suspicious.length > 12) console.log(D(`  ... and ${suspicious.length - 12} more`));
    console.log(D('  Edit data/connections.json to fix or remove them.'));
  }

  console.log('\nMessage preview:\n');
  for (const p of preview) {
    const text = buildMessage(template, p);
    const missing = unresolvedPlaceholders(text);
    console.log(D(`  --- to ${p.name} ---`));
    text.split('\n').forEach((l) => console.log('  ' + l));
    if (missing.length) console.log(R(`  !! unresolved placeholders: ${missing.join(', ')}`));
    console.log('');
  }

  if (live) {
    console.log(R('This will send real messages from your LinkedIn account.'));
    const rl = readline.createInterface({ input, output });
    const ans = await rl.question(`Type ${B('yes')} to proceed: `);
    rl.close();
    if (ans.trim().toLowerCase() !== 'yes') {
      console.log(D('\nAborted.\n'));
      await browser.close();
      return;
    }
    if (stopFileExists()) {
      console.log(Y(`\nSTOP file present at ${STOP_FILE} - delete it first.\n`));
      await browser.close();
      return;
    }
  }

  const runner = new Runner({ page, settings, selectors, template });

  runner.on('start', (s) => console.log(D(`\nattempting ${s.willAttempt} of ${s.eligible} eligible\n`)));
  runner.on('progress', (p) => process.stdout.write(`[${p.index}/${p.total}] ${p.person.name} ... `));
  runner.on('sent', (e) => console.log(e.dryRun ? D('would send') : G('sent')));
  runner.on('failed', (e) => console.log(R(`failed (${e.reason})`)));
  runner.on('blocked', (e) => console.log(R(`\n\nBLOCKED: ${e.kind}. Stopping immediately.`)));
  runner.on('paused', (e) => {
    if (e.kind === 'long') console.log(D(`   long pause ${Math.round(e.ms / 1000)}s`));
    else console.log(D(`   waiting ${Math.round(e.ms / 1000)}s`));
  });

  process.on('SIGINT', () => {
    console.log(Y('\n\nCtrl-C - finishing current step then stopping...'));
    runner.abort();
  });

  const res = await runner.run(eligible, { dryRun: !live, limit: args.limit ?? null });

  console.log(`\n${B('Done.')} sent=${res.sent} failed=${res.failed} reason=${res.reason}`);
  if (!live) console.log(D('That was a dry run. Re-run with --live to actually send.'));
  console.log('');

  await browser.close();
}

const HELP = `
${B('AutoReach')} - Offline Browser Automation

  ${B('npm start')}                     continuous send (the main one)
                                 asks you to set up the list, pick a message,
                                 then sends until you pause or stop it

  npm run check                 attach to Chrome and verify the fingerprint
  npm run discover              dump live selectors from the current page
  npm run doctor                full health + selector check
  npm run scrape                scrape connections to data/connections.json
  node src/cli/index.js scrape --max 50   stop after N people (testing)

  node src/cli/index.js send              dry run (default - sends nothing)
  node src/cli/index.js send --live       actually send
  node src/cli/index.js send --live --limit 1
  node src/cli/index.js send --fresh      re-scrape before sending

  Kill switch: create the file data/STOP to halt a run in progress.
`;

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];

const run = {
  run: cmdRun,
  check: cmdCheck,
  scrape: () => cmdScrape(args),
  send: () => cmdSend(args),
}[cmd];

if (!run) {
  console.log(HELP);
  process.exit(cmd ? 1 : 0);
}

run().catch((err) => {
  console.error('\n' + R('Error:'), err.message + '\n');
  process.exit(1);
});
