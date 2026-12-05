import fs from 'node:fs';
import { SELECTORS_FILE } from './paths.js';

export function loadSelectors() {
  return JSON.parse(fs.readFileSync(SELECTORS_FILE, 'utf8'));
}

/**
 * Try each selector in a fallback list; return the first that matches >=1 element.
 * `scope` may be a Page or a Locator. Returns null when none match.
 */
export async function resolve(scope, candidates) {
  if (!Array.isArray(candidates)) return null;
  for (const sel of candidates) {
    try {
      if ((await scope.locator(sel).count()) > 0) return sel;
    } catch {
      // Invalid/unsupported selector for this scope - just try the next one.
    }
  }
  return null;
}

/** Resolve and return a Locator for all matches, or null. */
export async function locateAll(scope, candidates) {
  const sel = await resolve(scope, candidates);
  return sel ? scope.locator(sel) : null;
}

/** Resolve and return a Locator for the first match, or null. */
export async function locateFirst(scope, candidates) {
  const all = await locateAll(scope, candidates);
  return all ? all.first() : null;
}

/** True if ANY selector in the list currently matches. Used for block detection. */
export async function anyPresent(scope, candidates) {
  return (await resolve(scope, candidates)) !== null;
}

/**
 * True if any candidate matches AND is actually visible.
 *
 * Presence alone is not enough: LinkedIn ships a hidden captcha iframe in the
 * DOM of ordinary pages, so a presence-only check aborts every run on a false
 * positive. Block detection must key on what the user can actually see.
 */
export async function anyVisible(scope, candidates) {
  if (!Array.isArray(candidates)) return null;
  for (const sel of candidates) {
    try {
      const loc = scope.locator(sel);
      const n = await loc.count();
      for (let i = 0; i < Math.min(n, 5); i++) {
        if (await loc.nth(i).isVisible().catch(() => false)) return sel;
      }
    } catch {
      // Unsupported selector in this scope - try the next.
    }
  }
  return null;
}
