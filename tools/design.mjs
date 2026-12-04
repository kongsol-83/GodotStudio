#!/usr/bin/env node
import { emit, log, main } from './lib/cli.mjs';
import { designIssues, gddHash, openFor, parseOpenQuestions } from './lib/design.mjs';
import { requireProject } from './lib/project.mjs';

async function check([slug], flags) {
  const p = requireProject(slug);
  const { issues, contracts } = designIssues(p, { milestone: flags.milestone });
  for (const i of issues) log(`${i.file}: ${i.message}`);
  const questions = parseOpenQuestions(p);
  emit({
    ok: issues.length === 0,
    gddHash: gddHash(p),
    units: Object.keys(contracts),
    openQuestions: flags.milestone ? openFor(p, String(flags.milestone)).length : questions.filter((q) => q.open).length,
    issues,
  });
  return issues.length ? 1 : 0;
}

await main({ check }, '사용법: npm run design -- check <slug> [--milestone M0]   GDD, 유닛 계약, 데이터 표의 참조 검사');
