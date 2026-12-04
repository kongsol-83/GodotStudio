import { readFileSync, writeFileSync } from 'node:fs';

import { fromRoot } from './env.mjs';

const FILE = fromRoot('studio.config.json');

export function loadConfig() {
  return JSON.parse(readFileSync(FILE, 'utf8'));
}

export function saveConfig(config) {
  writeFileSync(FILE, JSON.stringify(config, null, 2) + '\n');
}

export function roleFor(config, specialty) {
  return config.roster.find((r) => r.specialty === specialty)?.role ?? null;
}
