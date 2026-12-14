import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { chargeSpend, loadSpend, setCap } from '../tools/lib/spend.mjs';

function makePaths() {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-spend-'));
  const studio = path.join(root, '.studio');
  mkdirSync(studio, { recursive: true });
  return { root, studio, spend: path.join(studio, 'spend.json') };
}

test('기본 상한은 0 이며, cap 설정 범위 내에서만 지출을 허용한다', () => {
  const p = makePaths();
  assert.equal(chargeSpend(p, 0.07, { check: true }).allowed, false);

  setCap(p, 0.2);
  assert.equal(chargeSpend(p, 0.07, { check: true }).allowed, true);
  assert.equal(loadSpend(p).total, 0);

  const first = chargeSpend(p, 0.07, { note: 'hero' });
  assert.equal(first.allowed, true);
  assert.equal(first.total, 0.07);

  const second = chargeSpend(p, 0.14, { note: 'over' });
  assert.equal(second.allowed, false);
  assert.equal(loadSpend(p).total, 0.07);
  assert.equal(loadSpend(p).entries.length, 1);
});

test('spend.json 이 없으면 기존 ledger.json 의 spend 상한을 이어받는다', () => {
  const p = makePaths();
  writeFileSync(path.join(p.studio, 'ledger.json'), JSON.stringify({ spend: { cap: 1.5, currency: 'USD', total: 0.5, entries: [] } }));
  const state = loadSpend(p);
  assert.equal(state.cap, 1.5);
  assert.equal(state.total, 0.5);
});
