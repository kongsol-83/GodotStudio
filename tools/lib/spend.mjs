import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { projectPaths } from './project.mjs';

export function emptySpend() {
  return { cap: 0, currency: 'USD', total: 0, entries: [] };
}

export function loadSpend(p) {
  if (existsSync(p.spend)) return JSON.parse(readFileSync(p.spend, 'utf8'));
  const legacy = path.join(p.studio, 'ledger.json');
  if (existsSync(legacy)) {
    try {
      const s = JSON.parse(readFileSync(legacy, 'utf8'))?.spend;
      if (s && typeof s === 'object') {
        return {
          cap: typeof s.cap === 'number' ? s.cap : 0,
          currency: s.currency ?? 'USD',
          total: Number(s.total ?? 0),
          entries: Array.isArray(s.entries) ? s.entries : [],
        };
      }
    } catch {}
  }
  return emptySpend();
}

export function saveSpend(p, state) {
  mkdirSync(path.dirname(p.spend), { recursive: true });
  const tmp = `${p.spend}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  renameSync(tmp, p.spend);
}

export function setCap(p, cap) {
  const n = Number(cap);
  if (!Number.isFinite(n) || n < 0) throw new Error(`유료 지출 상한은 0 이상 숫자여야 합니다: ${cap}`);
  const state = loadSpend(p);
  state.cap = Math.round(n * 10000) / 10000;
  saveSpend(p, state);
  return state;
}

export function chargeSpend(slugOrPaths, amount, { check = false, kind = 'image', note = '' } = {}) {
  const p = typeof slugOrPaths === 'string' ? projectPaths(slugOrPaths) : slugOrPaths;
  const cost = Number(amount);
  if (!Number.isFinite(cost) || cost < 0) throw new Error(`유효하지 않은 비용: ${amount}`);
  const state = loadSpend(p);
  const cap = typeof state.cap === 'number' ? state.cap : 0;
  const next = Math.round((state.total + cost) * 10000) / 10000;
  const allowed = next <= cap + 1e-9;
  if (!allowed || check) {
    return { allowed, total: state.total, next, cap, currency: state.currency };
  }
  state.total = next;
  state.entries.push({ at: new Date().toISOString(), kind, amount: cost, note: note || kind });
  saveSpend(p, state);
  return { allowed: true, total: state.total, cap, currency: state.currency };
}
