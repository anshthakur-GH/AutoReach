import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT = path.resolve(here, '..', '..');
export const CONFIG_DIR = path.join(ROOT, 'config');
export const DATA_DIR = path.join(ROOT, 'data');

export const SETTINGS_FILE = path.join(CONFIG_DIR, 'settings.json');
export const SELECTORS_FILE = path.join(CONFIG_DIR, 'selectors.json');
export const MESSAGE_FILE = path.join(CONFIG_DIR, 'message.txt');

export const CONNECTIONS_FILE = path.join(DATA_DIR, 'connections.json');
export const SENT_LOG_FILE = path.join(DATA_DIR, 'sent-log.json');
export const STOP_FILE = path.join(DATA_DIR, 'STOP');
