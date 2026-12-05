import fs from 'node:fs';
import { MESSAGE_FILE } from './paths.js';

// Titles people put before their name on LinkedIn. Heuristic by nature - a
// leading word matching one of these is dropped so greetings don't read
// "Hi Architect,". Not exhaustive; `npm run send` flags anything suspicious
// that survives.
const HONORIFICS =
  /^(mr|mrs|ms|miss|dr|prof|professor|sir|madam|er|ca|cs|cfa|adv|advocate|architect|engineer|chef|coach|capt|captain|maj|major|col|colonel|rev|reverend|pastor|pandit|pt|shri|smt|late)\.?$/i;

// Emoji, pictographs, variation selectors, ZWJ.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{FE0F}\u{200D}\u{2B00}-\u{2BFF}]/gu;

/**
 * Pull a usable first name out of a LinkedIn display name.
 * Returns null when nothing sane survives - callers must fall back rather than
 * render an empty greeting.
 */
export function extractFirstName(fullName) {
  if (!fullName) return null;

  let s = String(fullName)
    .replace(EMOJI, ' ')
    .replace(/\(.*?\)/g, ' ')          // "Alex (Acme Corp)"
    .split(/[,|\u2013\u2014\u00b7]/)[0] // credentials / headline after , | - .
    .replace(/\b(she|he|they)\/(her|him|them)\b/gi, ' ') // pronoun tags
    .replace(/[^\p{L}\p{M}'\-\s.]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s) return null;

  let parts = s.split(' ').filter(Boolean);
  while (parts.length > 1 && HONORIFICS.test(parts[0].replace(/\./g, ''))) parts.shift();
  if (!parts.length) return null;

  let first = parts[0].replace(/\.+$/, '');
  if (first.length < 2 && parts.length > 1) first = parts[1].replace(/\.+$/, '');
  if (!first || first.length < 2) return null;

  // Shouty all-caps names read badly in a greeting.
  if (first === first.toUpperCase() && first.length > 1) {
    first = first[0].toUpperCase() + first.slice(1).toLowerCase();
  }
  return first;
}

/** Resolve {a|b|c} spintax groups. Placeholders like {first_name} have no pipe and are left alone. */
export function resolveSpintax(text, rng = Math.random) {
  return text.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, group) => {
    const opts = group.split('|');
    return opts[Math.floor(rng() * opts.length)];
  });
}

export function renderTemplate(template, vars, rng = Math.random) {
  let out = resolveSpintax(template, rng);
  for (const [k, v] of Object.entries(vars)) {
    out = out.replaceAll(`{${k}}`, v);
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

/**
 * Render a message EXACTLY as the author wrote it.
 *
 * renderTemplate() trims and collapses trailing whitespace, which is fine for a
 * template file but wrong for text a person pasted - their blank lines, leading
 * spaces and line breaks must survive byte for byte. Placeholders are still
 * substituted; nothing else is touched.
 */
export function renderExact(template, vars, rng = Math.random) {
  let out = resolveSpintax(template, rng);
  for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, v);
  return out;
}

export function buildMessageExact(template, person, rng = Math.random) {
  const first = extractFirstName(person.name) || person.name?.trim() || 'there';
  return renderExact(template, { first_name: first }, rng);
}

export function loadTemplate() {
  return fs.readFileSync(MESSAGE_FILE, 'utf8');
}

/** Builds the message for one person. Falls back to the full name, then a neutral greeting. */
export function buildMessage(template, person, rng = Math.random) {
  const first = extractFirstName(person.name) || person.name?.trim() || 'there';
  return renderTemplate(template, { first_name: first }, rng);
}

/**
 * Flags a first name that still looks like a title or an artefact rather than a
 * name, so the dry run can surface it before anything is sent. Extraction is
 * heuristic across an unbounded space of how people write their display names;
 * this is the safety net for what the heuristic misses.
 */
export function looksSuspicious(fullName) {
  const first = extractFirstName(fullName);
  if (!first) return 'no first name could be extracted';
  if (first.length <= 2) return `very short first name ("${first}")`;
  if (/^(the|team|official|founder|ceo|cto|coo|owner|director|head|mr|ms)$/i.test(first))
    return `looks like a title, not a name ("${first}")`;
  if (/\d/.test(first)) return `contains digits ("${first}")`;
  return null;
}

/** Remaining unresolved {placeholders} - surfaced by the dry run before anything sends. */
export function unresolvedPlaceholders(text) {
  return [...text.matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[0]);
}

/**
 * LinkedIn shows placeholder names for restricted/private/out-of-network profiles.
 * Greeting one produces "Hi LinkedIn," - these people get skipped, not messaged.
 */
const PLACEHOLDER_NAMES = [
  /^linkedin\s+member$/i,
  /^linkedin\s+user$/i,
  /^member$/i,
  /^private\b/i,
  /^restricted\b/i,
];

export function isUnusableName(fullName) {
  const s = String(fullName || '').trim();
  if (!s) return true;
  if (PLACEHOLDER_NAMES.some((re) => re.test(s))) return true;
  // Nothing resolvable AND no letters to fall back on.
  if (!extractFirstName(s) && !/\p{L}/u.test(s)) return true;
  return false;
}
