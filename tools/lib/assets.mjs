import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { parseCsv, stringifyCsv } from './csv.mjs';
import { ROOT } from './env.mjs';

const HEADER = ['id', 'path', 'kind', 'source', 'license'];

export function registerAsset(p, { id, resPath, kind, source, license }) {
  const file = path.join(p.data, 'assets.csv');
  const rows = existsSync(file) ? parseCsv(readFileSync(file, 'utf8')).map((r) => [...r]) : [HEADER];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const idx = Object.fromEntries(HEADER.map((h) => [h, header.indexOf(h)]));
  if (Object.values(idx).some((i) => i < 0)) throw new Error(`assets.csv 의 열이 ${HEADER.join(',')} 가 아닙니다`);
  let row = rows.slice(1).find((r) => r[idx.id] === id);
  if (!row) {
    row = new Array(header.length).fill('');
    rows.push(row);
  }
  row[idx.id] = id;
  row[idx.path] = resPath;
  row[idx.kind] = kind;
  row[idx.source] = source;
  row[idx.license] = license;
  writeFileSync(file, stringifyCsv(rows));
  return { id, path: resPath };
}

export function spend(slug, amount, { check = false, kind = 'image', note = '' } = {}) {
  const args = ['tools/ledger.mjs', 'spend', slug, '--amount', String(amount), '--kind', kind, '--note', note || kind];
  if (check) args.push('--check');
  const r = spawnSync('node', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  let out = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {}
  return { allowed: r.status === 0 && out?.allowed === true, ...out };
}
