#!/usr/bin/env node
import { emit, fail, log, main } from './lib/cli.mjs';
import { listContracts, readContract } from './lib/contract.mjs';
import { rel } from './lib/env.mjs';
import { requireProject } from './lib/project.mjs';
import { briefFile, CONCLUSION_CHARS, DEPTHS, FINDING_CHARS, listBriefs, readBrief } from './lib/research.mjs';

function summary(b) {
  return { id: b.id, kind: b.meta.kind ?? null, for: b.meta.for ?? null, depth: b.meta.depth ?? null, calls: b.meta.calls ?? null, date: b.meta.date ?? null, question: b.meta.question ?? null, file: rel(b.file), problems: b.problems };
}

async function list([slug]) {
  const p = requireProject(slug);
  const briefs = listBriefs(p);
  const have = new Set(briefs.map((b) => b.id));
  const wanted = listContracts(p.units).flatMap((unit) =>
    (readContract(p.units, unit).research ?? []).filter((r) => !have.has(r.id)).map((r) => ({ unit, id: r.id, question: r.question, file: rel(briefFile(p, r.id)) })),
  );
  emit({ briefs: briefs.map(summary), wanted });
}

async function check([slug, id]) {
  const p = requireProject(slug);
  const briefs = id ? [readBrief(p, id)] : listBriefs(p);
  if (id && !briefs[0]) fail(`브리프가 없습니다: ${rel(briefFile(p, id))}`);
  for (const b of briefs) for (const msg of b.problems) log(`${rel(b.file)}: ${msg}`);
  const bad = briefs.filter((b) => b.problems.length);
  emit({ ok: bad.length === 0, checked: briefs.length, briefs: bad.map(summary) });
  return bad.length ? 1 : 0;
}

await main(
  { list, check },
  `사용법: npm run research -- <명령> <slug>   조사 브리프(design/research/<id>.md)
  list <slug>           브리프 목록과, 계약의 ## 조사 가 요구하지만 아직 없는 브리프(wanted)
  check <slug> [id]     브리프 형식 검사. 등급([확인] [인용] [추정]), 출처 번호, 못 찾은 것, 발견 상한(${Object.entries(DEPTHS).map(([k, v]) => `${k} ${v.findings}`).join(', ')}), 길이(결론 ${CONCLUSION_CHARS}자, 발견 ${FINDING_CHARS}자)`,
);
