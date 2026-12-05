import fs from 'node:fs';
import path from 'node:path';
import { SENT_LOG_FILE, DATA_DIR } from './paths.js';

const EMPTY = { firstRunDate: null, sent: [] };

function todayStr(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(SENT_LOG_FILE, 'utf8'));
    return { ...EMPTY, ...parsed, sent: parsed.sent || [] };
  } catch {
    return { ...EMPTY };
  }
}

export function save(log) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SENT_LOG_FILE, JSON.stringify(log, null, 2));
}

/** Normalise profile URLs so the same person can't slip through as a "new" entry. */
export function normalizeUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url, 'https://www.linkedin.com');
    return (u.origin + u.pathname).replace(/\/+$/, '').toLowerCase();
  } catch {
    return String(url).split('?')[0].replace(/\/+$/, '').toLowerCase();
  }
}

/**
 * URLs of people who have REALLY been messaged.
 *
 * Dry-run entries are excluded, matching filterUnsent(). Counting them would
 * mean anyone who ever appeared in a `send --dry-run` preview could never be
 * messaged for real - a silent, permanent skip.
 */
export function sentUrlSet(log = load()) {
  return new Set(
    log.sent.filter((e) => !e.dryRun).map((e) => normalizeUrl(e.profileUrl))
  );
}

/** Real sends only - dry runs never block a later real send. */
export function filterUnsent(people, log = load()) {
  const seen = new Set(
    log.sent.filter((e) => !e.dryRun).map((e) => normalizeUrl(e.profileUrl))
  );
  return people.filter((p) => !seen.has(normalizeUrl(p.profileUrl)));
}

export function countOn(dateStr, log = load()) {
  return log.sent.filter((e) => !e.dryRun && e.sentAt?.slice(0, 10) === dateStr).length;
}

export function countToday(log = load()) {
  return countOn(todayStr(), log);
}

/** 0 on the first day the tool is ever used - drives the ramp schedule. */
export function dayIndex(log = load()) {
  if (!log.firstRunDate) return 0;
  const first = new Date(log.firstRunDate + 'T00:00:00Z');
  const now = new Date(todayStr() + 'T00:00:00Z');
  return Math.max(0, Math.round((now - first) / 86400000));
}

export function record(entry) {
  const log = load();
  if (!log.firstRunDate && !entry.dryRun) log.firstRunDate = todayStr();
  log.sent.push({ ...entry, sentAt: new Date().toISOString() });
  save(log);
  return log;
}

export { todayStr };
