#!/usr/bin/env node
import { emit, fail, main } from './lib/cli.mjs';
import { requireProject } from './lib/project.mjs';
import { loadSpend, setCap } from './lib/spend.mjs';

async function status([slug]) {
  const p = requireProject(slug);
  emit(loadSpend(p));
}

async function cap([slug, amount]) {
  const p = requireProject(slug);
  if (amount === undefined) fail('사용법: npm run spend -- cap <slug> <USD 금액>');
  emit(setCap(p, amount));
}

await main(
  { status, cap },
  `사용법: npm run spend -- <명령> <slug> ...
  status <slug>            현재 유료 API 지출과 상한 조회
  cap <slug> <USD 금액>    유료 API 지출 상한 설정 (0 이면 유료 호출 차단)`,
);
