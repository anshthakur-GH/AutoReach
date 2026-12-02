import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { STOP_FILE } from './paths.js';
import * as history from './history.js';
import { buildMessage } from './message.js';
import { sendToPerson } from './send.js';
import {
  humanDelay, longPauseDelay, sessionWindowMs, capForDay,
  sleepUnlessStopped, rand, sleep,
} from './pacing.js';

export function stopFileExists() {
  return fs.existsSync(STOP_FILE);
}

/**
 * Orchestrates a send run. Emits events rather than printing, so the CLI (and
 * later a GUI) can present progress however it likes without the core knowing.
 *
 * Events: start, progress, sent, skipped, failed, blocked, paused, done
 */
export class Runner extends EventEmitter {
  constructor({ page, settings, selectors, template, sendFn = sendToPerson }) {
    super();
    this.page = page;
    this.settings = settings;
    this.sel = selectors;
    this.template = template;
    this.sendFn = sendFn; // injectable: lets the orchestration be tested without a browser
    this.aborted = false;
  }

  abort() {
    this.aborted = true;
  }

  async shouldStop() {
    return this.aborted || stopFileExists();
  }

  async run(people, { dryRun = true, limit = null } = {}) {
    const log = history.load();
    const dayIdx = history.dayIndex(log);
    const cap = capForDay(this.settings, dayIdx);
    const alreadyToday = history.countToday(log);
    const remainingToday = Math.max(0, cap - alreadyToday);

    let queue = history.filterUnsent(people, log);
    if (limit != null) queue = queue.slice(0, limit);

    const budget = dryRun ? queue.length : Math.min(queue.length, remainingToday);
    const targets = queue.slice(0, budget);

    this.emit('start', {
      dryRun, dayIndex: dayIdx, cap, alreadyToday, remainingToday,
      eligible: queue.length, willAttempt: targets.length,
      skippedAlreadySent: people.length - queue.length,
    });

    if (!targets.length) {
      this.emit('done', { reason: remainingToday === 0 ? 'daily-cap-reached' : 'nothing-to-do', sent: 0 });
      return { sent: 0, failed: 0, reason: 'nothing-to-do' };
    }

    const sessionEnd = Date.now() + sessionWindowMs(this.settings);
    const [lpLo, lpHi] = this.settings.longPauseEveryN || [6, 12];
    let nextLongPauseAt = rand(lpLo, lpHi);

    let sent = 0, failed = 0, consecutiveFailures = 0, reason = 'complete';

    for (let i = 0; i < targets.length; i++) {
      const person = targets[i];

      if (await this.shouldStop()) { reason = 'stop-requested'; break; }
      if (!dryRun && Date.now() > sessionEnd) { reason = 'session-window-elapsed'; break; }

      const text = buildMessage(this.template, person);
      this.emit('progress', { phase: 'send', index: i + 1, total: targets.length, person });

      if (dryRun) {
        this.emit('sent', { person, text, dryRun: true });
        history.record({ profileUrl: person.profileUrl, name: person.name, message: text, dryRun: true });
        sent++;
        continue;
      }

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
        sent++;
        consecutiveFailures = 0;
        history.record({ profileUrl: person.profileUrl, name: person.name, message: text, dryRun: false });
        this.emit('sent', { person, text, dryRun: false });
      } else {
        failed++;
        consecutiveFailures++;
        this.emit('failed', { person, reason: result.reason });
        if (consecutiveFailures >= (this.settings.maxConsecutiveFailures ?? 3)) {
          reason = 'too-many-consecutive-failures';
          break;
        }
      }

      if (i === targets.length - 1) break;

      let waitMs = humanDelay(this.settings);
      if (sent > 0 && sent >= nextLongPauseAt) {
        waitMs = longPauseDelay(this.settings);
        nextLongPauseAt = sent + rand(lpLo, lpHi);
        this.emit('paused', { ms: waitMs, kind: 'long' });
      } else {
        this.emit('paused', { ms: waitMs, kind: 'normal' });
      }

      const completed = await sleepUnlessStopped(waitMs, () => this.shouldStop());
      if (!completed) { reason = 'stop-requested'; break; }
    }

    this.emit('done', { reason, sent, failed });
    return { sent, failed, reason };
  }
}
