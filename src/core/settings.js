import fs from 'node:fs';
import { SETTINGS_FILE } from './paths.js';

export function loadSettings(overrides = {}) {
  const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  return { ...raw, ...overrides };
}
