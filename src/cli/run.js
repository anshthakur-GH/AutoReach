import readline from 'node:readline';
import { stdin as input, stdout as output } from 'node:process';

import { loadSettings } from '../core/settings.js';
import { loadSelectors } from '../core/selectors.js';
import { attach, findLinkedInPage, healthChecks } from '../core/browser.js';
import {
  LiveSession, loadLastMessage, saveLastMessage, topVisiblePerson, mountedCards, LAST_MESSAGE_FILE,
} from '../core/session.js';
import { buildMessageExact, looksSuspicious } from '../core/message.js';
import * as history from '../core/history.js';
import { STOP_FILE } from '../core/paths.js';

const G = (s) => `\x1b[32m${s}\x1b[0m`;
const R = (s) => `\x1b[31m${s}\x1b[0m`;
const Y = (s) => `\x1b[33m${s}\x1b[0m`;
const C = (s) => `\x1b[36m${s}\x1b[0m`;
const D = (s) => `\x1b[2m${s}\x1b[0m`;
const B = (s) => `\x1b[1m${s}\x1b[0m`;

const rule = (n = 58) => D('─'.repeat(n));

/**
 * One readline for the whole prompt phase.
 *
 * Creating a fresh interface per question drops whatever stdin had already
 * buffered, so an answer that arrives quickly is swallowed and the prompt
 * hangs. One interface, reused, closed before the send loop starts.
 */
let rl = null;
function prompts() {
  if (!rl) rl = readline.createInterface({ input, output });
  return rl;
}
function closePrompts() {
  if (rl) { rl.close(); rl = null; }
}

function ask(question) {
  return new Promise((res) => prompts().question(question, (a) => res(a)));
}

/** Read a pasted, multi-line message. Kept byte for byte as typed. */
function askMultiline() {
  return new Promise((res) => {
    const r = prompts();
    const lines = [];
    console.log(D('  Paste your message. Finish with a line containing only:  END'));
    console.log(D('  (blank lines and indentation are preserved exactly)\n'));
    const onLine = (line) => {
      if (line.trim() === 'END') {
        r.off('line', onLine);
        res(lines.join('\n'));
        return;
      }
      lines.push(line);
    };
    r.on('line', onLine);
  });
}

export async function cmdRun() {
  const settings = loadSettings();
  const selectors = loadSelectors();

  console.log(`\n${B('AutoReach')} ${D('— continuous send')}`);
  console.log(rule());

  // ---- 1. Attach ------------------------------------------------------
  const { browser, context, version } = await attach(settings);
  const page = await findLinkedInPage(context);
  console.log(`${G('✓')} attached to ${version?.Browser || 'Chrome'}`);

  const { checks } = await healthChecks(page);
  const bad = checks.filter((c) => !c.pass && c.critical);
  if (bad.length) {
    console.log(R('✗ automation fingerprint check failed:'));
    bad.forEach((c) => console.log(R(`    ${c.name} → ${c.detail}`)));
    console.log(R('  Not sending. Run `npm run doctor`.\n'));
    await browser.close();
    process.exit(1);
  }
  console.log(`${G('✓')} fingerprint clean ${D('(navigator.webdriver = false)')}`);

  const url = page.url();
  if (/linkedin\.com\/mynetwork/.test(url)) {
    console.log(`${G('✓')} on the connections list`);
  } else if (/linkedin\.com\/search\/results\/people/.test(url)) {
    console.log(`${G('✓')} on a people-search result list ${D('(filters supported)')}`);
    if (!/network=%5B%22F%22%5D|network=\["F"\]/.test(url)) {
      console.log(Y('!') + ` this search is not limited to 1st-degree connections`);
      console.log(D(`    add the "1st" connection filter unless you mean to message beyond your network`));
    }
  } else {
    console.log(Y('!') + ` that tab is neither your connections list nor a people search`);
    console.log(D(`    ${url}`));
  }

  // ---- 2. Wait for the operator to set up the list ---------------------
  console.log(`\n${B('Set up the list in Chrome now.')}`);
  console.log('  • apply any filters or sorting you want');
  console.log('  • scroll so the person you want to START FROM is at the top');
  console.log(D('\n  Nothing is sent until you confirm.'));

  let startPerson = null;
  for (;;) {
    const a = (await ask(`\n${C('Ready?')} [${B('ENTER')}=go  ${B('s')}=show who's at top  ${B('q')}=quit] > `)).trim().toLowerCase();
    if (a === 'q') { console.log(D('\nQuit. Nothing sent.\n')); closePrompts(); await browser.close(); process.exit(0); }
    if (a === 's') {
      const p = await topVisiblePerson(page, selectors.connectionCard);
      console.log(p ? D(`  top of list: ${p.name}`) : R('  no connection cards visible'));
      continue;
    }
    startPerson = await topVisiblePerson(page, selectors.connectionCard);
    if (!startPerson) { console.log(R('  No connection cards visible — scroll the list, then press ENTER.')); continue; }
    break;
  }
  console.log(`${G('✓')} starting from: ${B(startPerson.name)}`);

  // ---- 3. Choose the message ------------------------------------------
  const previous = loadLastMessage();
  let template = null;

  if (previous) {
    console.log(`\n${B('Previous message')}`);
    console.log(rule());
    previous.split('\n').forEach((l) => console.log('  ' + l));
    console.log(rule());
    const a = (await ask(`${C('Use this message?')} [${B('Y')}/n] > `)).trim().toLowerCase();
    if (a === '' || a === 'y' || a === 'yes') template = previous;
  } else {
    console.log(D('\nNo previous message saved.'));
  }

  if (template === null) {
    console.log('');
    template = await askMultiline();
    if (!template.trim()) { console.log(R('\nEmpty message. Nothing sent.\n')); closePrompts(); await browser.close(); process.exit(0); }
    saveLastMessage(template);
    console.log(`${G('✓')} saved to ${D(LAST_MESSAGE_FILE)}`);
  }

  // ---- 4. Preview against the real first recipient ---------------------
  // Preview whoever will ACTUALLY be messaged first. The person at the top of
  // the screen may already have been messaged in an earlier run, in which case
  // the session skips them - previewing their name would be a lie.
  const sentUrls = history.sentUrlSet();
  const visible = await mountedCards(page, selectors.connectionCard);
  const firstRecipient =
    visible.find(
      (c) => c.bottom > 40 && !sentUrls.has(history.normalizeUrl(c.profileUrl))
    ) || startPerson;

  if (firstRecipient.slug !== startPerson.slug) {
    console.log(D(`\n(${startPerson.name} was messaged in an earlier run — skipping to the next)`));
  }

  const preview = buildMessageExact(template, firstRecipient);
  console.log(`\n${B('This is exactly what')} ${B(firstRecipient.name)} ${B('will receive:')}`);
  console.log(rule());
  preview.split('\n').forEach((l) => console.log('  ' + l));
  console.log(rule());

  const sus = looksSuspicious(firstRecipient.name);
  if (sus) console.log(Y(`!  name warning: ${sus}`));
  if (/\{[a-z_]+\}/i.test(preview)) {
    console.log(Y(`!  unresolved placeholder(s): ${preview.match(/\{[a-z_]+\}/gi).join(', ')}`));
  }

  const already = history.load().sent.filter((e) => !e.dryRun).length;
  console.log(D(`\nalready messaged previously: ${already}  (those are skipped automatically)`));
  console.log(Y('No daily cap in this mode — it runs until you pause or stop it.'));

  const go = (await ask(`\n${R('Send for real?')} type ${B('yes')} to start > `)).trim().toLowerCase();
  if (go !== 'yes') { console.log(D('\nAborted. Nothing sent.\n')); closePrompts(); await browser.close(); process.exit(0); }

  // ---- 5. Run ----------------------------------------------------------
  closePrompts();
  const session = new LiveSession({ page, settings, selectors, template });

  console.log(`\n${rule()}`);
  console.log(`${B('Running.')}   ${B('P')}=pause/resume   ${B('Q')}=stop   ${B('Ctrl-C')}=stop`);
  console.log(D(`             if the keys do not respond, from another window:  ni data\\STOP -Force`));
  console.log(rule() + '\n');

  let line = '';
  const status = (s) => {
    process.stdout.write('\r' + ' '.repeat(Math.max(0, line.length)) + '\r');
    line = s;
    process.stdout.write(s);
  };
  const commit = (s) => {
    process.stdout.write('\r' + ' '.repeat(Math.max(0, line.length)) + '\r');
    line = '';
    console.log(s);
  };

  session.on('person', (e) => status(`  ${String(e.index).padStart(4)}. ${e.person.name} ${D('…sending')}`));
  session.on('sent', (e) => commit(`  ${String(e.total).padStart(4)}. ${e.person.name.padEnd(30)} ${G('sent')}`));
  session.on('failed', (e) => commit(`        ${e.person.name.padEnd(30)} ${R('failed')} ${D(e.reason)}`));
  session.on('scrolling', () => status(`  ${D('…loading more of the list')}`));
  session.on('waiting', (e) => status(`  ${D(`…${e.label} in ${e.secondsLeft}s`)}`));
  session.on('paused', () => commit(Y('  ‖ PAUSED — press P to resume, Q to stop')));
  session.on('resumed', () => commit(G('  ▶ resumed')));
  session.on('blocked', (e) => commit(R(`\n  BLOCKED: ${e.kind}. Stopping immediately — do not retry.`)));
  session.on('exhausted', () => commit(D('  reached the end of the list')));

  // Raw keypresses so P and Q work mid-run without needing Enter.
  //
  // closePrompts() calls rl.close(), which PAUSES stdin. Enabling raw mode on a
  // paused stream yields no 'keypress' events at all - and because raw mode also
  // stops Ctrl-C from raising SIGINT, that left no way to stop the run except
  // the STOP file. stdin must be explicitly resumed.
  const keysArmed = Boolean(input.isTTY);
  const wasRaw = keysArmed ? input.isRaw : false;

  readline.emitKeypressEvents(input);
  if (keysArmed) input.setRawMode(true);
  input.resume();

  const onKey = (_str, key) => {
    if (!key) return;
    if (key.ctrl && key.name === 'c') { commit(Y('\n  Ctrl-C — stopping cleanly…')); session.stop(); return; }
    if (key.name === 'p') session.togglePause();
    if (key.name === 'q') { commit(Y('  stopping…')); session.stop(); }
  };
  input.on('keypress', onKey);

  // Belt and braces: with raw mode on, Ctrl-C arrives as a keypress rather than
  // a signal, but if raw mode could not be enabled this still catches it.
  const onSigint = () => { commit(Y('\n  interrupt — stopping cleanly…')); session.stop(); };
  process.on('SIGINT', onSigint);

  if (!keysArmed) {
    console.log(Y('  ! this terminal is not interactive — P and Q will not work'));
    console.log(Y(`  ! to stop, run in another window:  ni "${STOP_FILE}" -Force`) + '\n');
  }

  const res = await session.run();

  input.off('keypress', onKey);
  process.off('SIGINT', onSigint);
  if (keysArmed) input.setRawMode(wasRaw);
  input.pause();

  console.log(`\n${rule()}`);
  console.log(`${B('Finished.')}  sent=${G(res.sent)}  failed=${res.failed ? R(res.failed) : '0'}  reason=${res.reason}`);
  if (res.reason.startsWith('blocked')) {
    console.log(R('LinkedIn showed a challenge. Stop for today — do not restart immediately.'));
  }
  console.log(D(`log: data/sent-log.json   (re-runs skip everyone already messaged)`));
  console.log(D(`to clear the kill switch: del data\\STOP`) + '\n');

  await browser.close();
  process.exit(0);
}
