#!/usr/bin/env node
import { emit, log, main } from './lib/cli.mjs';
import { lintProject } from './lib/lint.mjs';
import { requireProject } from './lib/project.mjs';

async function run([slug]) {
  const p = requireProject(slug);
  const issues = lintProject(p.game);
  for (const i of issues) log(`${i.file}:${i.line} [${i.rule}] ${i.message}`);
  emit({ ok: issues.length === 0, count: issues.length, issues });
  return issues.length ? 1 : 0;
}

await main({ run }, '사용법: npm run lint -- <slug>   하드코딩 린트(스크립트, 씬, 리소스)');
