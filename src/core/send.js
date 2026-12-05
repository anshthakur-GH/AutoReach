import { locateFirst } from './selectors.js';
import { typingDelay, sleep, rand, chance } from './pacing.js';
import { detectBlock } from './scrape.js';

function slugOf(profileUrl) {
  const m = String(profileUrl).match(/\/in\/([^/?#]+)/);
  return m ? m[1] : null;
}

/**
 * Find the person's row on the connections page and the Message control in it.
 *
 * LinkedIn embeds the profile slug in the card's own componentkey
 * ("ConnectionCard_0-alexmorgan"), which is the most stable handle available -
 * the CSS classes on this page are obfuscated and rotate between deploys.
 */
async function findCardFor(page, person, sel) {
  const slug = slugOf(person.profileUrl);
  if (!slug) return null;

  // Preferred: address the card directly by its componentkey.
  for (const cardSel of [
    `[componentkey^="ConnectionCard_"][componentkey$="-${slug}"]`,
    `[componentkey$="-${slug}"]`,
  ]) {
    const card = page.locator(cardSel).first();
    if (!(await card.count().catch(() => 0))) continue;
    const btn = await locateFirst(card, sel.cardMessageButton);
    if (btn && (await btn.count())) {
      const anchor = card.locator(`a[href*="/in/${slug}"]`).first();
      return { card, button: btn, anchor: (await anchor.count()) ? anchor : card };
    }
  }

  // Fallback: walk up from the profile link to whatever contains a Message control.
  const anchor = page.locator(`a[href*="/in/${slug}"]`).first();
  if (!(await anchor.count())) return null;

  for (const xp of [
    // Nearest ancestor that actually contains a Message control. Works on the
    // connections page and on the search-with-filters page, which has no
    // ConnectionCard_ keys at all.
    "xpath=ancestor::*[.//a[starts-with(@aria-label,'Send a message to')] or .//button[starts-with(@aria-label,'Send a message to')]][1]",
    'xpath=ancestor::*[@componentkey][1]',
    'xpath=ancestor::li[1]',
    'xpath=ancestor::div[.//a or .//button][1]',
    'xpath=..',
  ]) {
    const card = anchor.locator(xp);
    if (!(await card.count().catch(() => 0))) continue;
    const btn = await locateFirst(card, sel.cardMessageButton);
    if (btn && (await btn.count())) return { card, button: btn, anchor };
  }
  return null;
}

/**
 * Type into the composer one character at a time.
 *
 * Two things matter here. First, fill() injects the whole string instantly -
 * nobody types 400 characters in zero milliseconds, so we never use it.
 * Second, newlines go in as Shift+Enter: a bare Enter sends the message on
 * accounts that have "press Enter to send" enabled, which would fire a
 * half-written message.
 */
async function typeHuman(page, locator, text, settings) {
  await locator.click();
  await sleep(rand(250, 900));

  const lines = text.split('\n');
  for (let li = 0; li < lines.length; li++) {
    for (const ch of lines[li]) {
      await page.keyboard.type(ch, { delay: typingDelay(settings) });
      if (chance(settings.thinkPauseChance ?? 0.15)) {
        const [lo, hi] = settings.thinkPauseMs ?? [400, 1600];
        await sleep(rand(lo, hi));
      }
    }
    if (li < lines.length - 1) {
      await page.keyboard.press('Shift+Enter');
      await sleep(rand(120, 420));
    }
  }
  await sleep(rand(600, 1800)); // re-read before sending
}

async function composerText(page, sel) {
  const box = await locateFirst(page, sel.composerBox);
  if (!box) return null;
  return (await box.innerText().catch(() => '')).trim();
}

/**
 * Send one message. Returns { ok, reason, blocked }.
 * Never throws for an expected failure - the runner decides whether to continue.
 */
export async function sendToPerson(page, person, text, settings, sel) {
  const blockedBefore = await detectBlock(page, sel);
  if (blockedBefore) return { ok: false, blocked: blockedBefore, reason: `blocked:${blockedBefore}` };

  const found = await findCardFor(page, person, sel);
  if (!found) return { ok: false, reason: 'card-not-found' };

  await found.anchor.scrollIntoViewIfNeeded().catch(() => {});
  await sleep(rand(400, 1400));

  await found.button.click({ timeout: 15000 }).catch(() => {});
  await sleep(rand(900, 2200));

  const box = await locateFirst(page, sel.composerBox);
  if (!box) return { ok: false, reason: 'composer-did-not-open' };

  await typeHuman(page, box, text, settings);

  const typed = await composerText(page, sel);
  if (!typed) return { ok: false, reason: 'composer-empty-after-typing' };

  const send = await locateFirst(page, sel.sendButton);
  if (!send) return { ok: false, reason: 'send-button-not-found' };

  const disabled = await send.isDisabled().catch(() => false);
  if (disabled) return { ok: false, reason: 'send-button-disabled' };

  await send.click({ timeout: 15000 }).catch(() => {});
  await sleep(rand(1200, 2600));

  // Verify rather than assume: the composer clearing is the signal the send landed.
  const after = await composerText(page, sel);
  const cleared = after === '' || after === null;

  const blockedAfter = await detectBlock(page, sel);
  if (blockedAfter) return { ok: false, blocked: blockedAfter, reason: `blocked:${blockedAfter}` };

  if (!cleared) return { ok: false, reason: 'composer-still-has-text-after-send' };

  const close = await locateFirst(page, sel.composerCloseButton);
  if (close) {
    await close.click().catch(() => {});
    await sleep(rand(400, 1100));
  }

  return { ok: true };
}
