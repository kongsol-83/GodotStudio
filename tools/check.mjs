#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { verifyProject } from './lib/check.mjs';
import { emit, log, main } from './lib/cli.mjs';
import { rel } from './lib/env.mjs';
import { requireProject } from './lib/project.mjs';

async function run([slug], flags) {
  const p = requireProject(slug);
  const fast = Boolean(flags.fast);
  const testsOnly = Boolean(flags.tests);
  const forceImport = Boolean(flags['force-import']);
  const strictL10n = Boolean(flags['strict-l10n']);
  const filter = typeof flags.filter === 'string' ? flags.filter : '';
  const mode = fast ? '빠른 정적 검사(LINT/DATA/SCENES)' : testsOnly ? '헤드리스 테스트(IMPORT/TESTS)' : '전체 검사(LINT/DATA/SCENES/ENGINE/TESTS)';
  const t0 = Date.now();
  log(`검사 ${slug}: ${mode}${strictL10n ? ' [strict-l10n]' : ''}`);
  const result = { slug, ...(await verifyProject(p, { fast, testsOnly, filter, forceImport, strictL10n })) };
  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  mkdirSync(path.dirname(p.check), { recursive: true });
  writeFileSync(p.check, JSON.stringify(result, null, 2) + '\n');
  for (const [id, v] of Object.entries(result.items)) {
    let extra = '';
    if (id === 'TESTS' && v.verdict !== 'SKIP') extra = ` (${v.passed} pass, ${v.failed} fail)`;
    if (id === 'ENGINE' && v.import?.skipped) extra = ' (import cached)';
    log(`  ${v.verdict.padEnd(5)} ${id}${extra}`);
  }
  log(`결과: ${result.verdict} (${elapsedSec}s)`);
  emit({
    verdict: result.verdict,
    elapsedSec: Number(elapsedSec),
    result: rel(p.check),
    failedItems: result.failedItems,
    ...(result.items.TESTS ? { tests: { verdict: result.items.TESTS.verdict, passed: result.items.TESTS.passed, failed: result.items.TESTS.failed } } : {}),
  });
  return result.verdict === 'PASS' ? 0 : 1;
}

await main(
  { run },
  `사용법: npm run check -- <slug> [--fast] [--tests] [--filter <패턴>] [--force-import] [--strict-l10n]
  기본            LINT, DATA, SCENES, ENGINE(증분 import + 단일 프로세스 parse/boot), TESTS
  --fast          LINT, DATA, SCENES 만 수백 ms 내에 검사
  --tests         증분 import 후 헤드리스 동작 테스트(core/test_runner.gd)만 실행
  --filter        특정 테스트 파일/메서드 이름만 필터링
  --force-import  임포트 캐시를 무시하고 --import 를 강제 재실행
  --strict-l10n   다국어 문자열 공백 0건 엄격 검사 활성화 (STUDIO_STRICT_L10N=1)`,
);
