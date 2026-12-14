import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { fail } from './cli.mjs';
import { parseCsv, stringifyCsv } from './csv.mjs';
import { chargeSpend } from './spend.mjs';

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

// 추정 단가는 1024x1024 기준이다. 더 큰 캔버스는 화소 수 비율로 올려 잡아 상한이 실제 청구보다 먼저 걸리게 한다
export function sizeFactor(size) {
  const m = String(size ?? '1024x1024').match(/^(\d+)x(\d+)$/);
  if (!m) return 1;
  return Math.max(1, (Number(m[1]) * Number(m[2])) / (1024 * 1024));
}

export function estimateCost(perImage, count, size) {
  return Math.round(perImage * count * sizeFactor(size) * 10000) / 10000;
}

// 정리한 그림의 출처와 라이선스를 정한다. given 은 인자로 받은 값, existing 은 에셋 표의 지금 행, model 은 유료 모델의 이름,
// generated 는 원본이 gen 이 낸 그림인지, replaces 는 --src 가 원본 자리에 다른 그림을 넣는지다. 생성물이 아닌 그림에 모델 이름을 붙이지 않는다
export function prepOrigin({ given = {}, existing = null, model, generated = false, replaces = false }) {
  const bare = (source) => (source ?? '').trim().replace(/\+prep$/, '');
  const hint = '--source "<출처>" 나 --source-file <파일> 로 주세요(따옴표가 든 출처는 파일로 줍니다)';
  if (given.source !== undefined) {
    const source = bare(given.source);
    if (!source || /[\r\n]/.test(source)) fail(`출처는 비어 있지 않은 한 줄입니다. ${hint}`);
    const license = given.license ?? existing?.license;
    if (!license) fail('출처를 새로 적을 때는 --license <라이선스> 도 주세요(생성물을 고친 그림이면 generated)');
    return { source: `${source}+prep`, license };
  }
  if (generated) return { source: `${model}+prep`, license: given.license ?? 'generated' };
  const kept = bare(existing?.source);
  if (!kept) fail(`이 그림의 출처를 모릅니다. gen 이 낸 원본이 아니고 에셋 표에도 없습니다. ${hint}`);
  if (replaces && kept === model) fail(`--src 로 넣는 그림은 gen 이 낸 원본이 아닌데 에셋 표의 출처가 모델 이름(${model})입니다. 이 그림의 출처를 ${hint}`);
  return { source: `${kept}+prep`, license: given.license ?? (existing.license || 'generated') };
}

// gen 이 낸 원본(옆에 프롬프트가 있다)의 자리에 다른 그림이 들어오면 원본과 프롬프트를 <id>.gen-<해시>.* 로 옮겨 남긴다. 옮긴 경로를 돌려준다
export function keepGenerated({ src, prompt }, incoming) {
  if (!existsSync(src) || !existsSync(prompt)) return null;
  const old = readFileSync(src);
  if (old.equals(incoming)) return null;
  const base = src.replace(/\.png$/, `.gen-${createHash('sha256').update(old).digest('hex').slice(0, 8)}`);
  renameSync(src, `${base}.png`);
  renameSync(prompt, `${base}.prompt.txt`);
  return `${base}.png`;
}

export function spend(slug, amount, { check = false, kind = 'image', note = '' } = {}) {
  return chargeSpend(slug, amount, { check, kind, note });
}
