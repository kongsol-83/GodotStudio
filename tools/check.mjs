#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { staticCheck } from './lib/check.mjs';
import { emit, log, main } from './lib/cli.mjs';
import { rel } from './lib/env.mjs';
import { loadLedger } from './lib/ledger.mjs';
import { requireProject } from './lib/project.mjs';

async function run([slug]) {
  const p = requireProject(slug);
  log(`정적 검사 ${slug}: 린트, 데이터, 계약 인터페이스, 임포트, 파싱, 부팅`);
  const units = loadLedger(p).units.map((u) => ({ id: u.id, status: u.status }));
  const result = { slug, ...(await staticCheck(p, { units })) };
  mkdirSync(path.dirname(p.check), { recursive: true });
  writeFileSync(p.check, JSON.stringify(result, null, 2));
  for (const [id, v] of Object.entries(result.items)) log(`  ${v.verdict.padEnd(5)} ${id}`);
  const pending = result.items.IFACE.pending;
  for (const i of pending) log(`  남음  IFACE ${i.message}`);
  log(`결과: ${result.verdict}`);
  emit({ verdict: result.verdict, result: rel(p.check), failedItems: result.failedItems, pending: pending.map((i) => ({ unit: i.unit, kind: i.kind, name: i.name })) });
  return result.verdict === 'PASS' ? 0 : 1;
}

await main(
  { run },
  `사용법: npm run check -- <slug>   정적 검사: 하드코딩 린트, 데이터 검증, 계약 인터페이스 대조, 임포트, 스크립트 파싱, 부팅. 기능은 보지 않는다
  IFACE 는 계약 frontmatter 의 signals, probes, scenes, inputs 가 코드와 데이터에 있는지 본다
  통과한 유닛의 이름이 없으면 FAIL 이고, 제작 중인 유닛의 이름은 pending 으로 남아 submit 이 받지 않는다`,
);
