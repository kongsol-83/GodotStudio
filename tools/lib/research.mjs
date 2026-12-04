import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { BRIEF_ID, parseContract, readContract } from './contract.mjs';
import { fromRoot, rel } from './env.mjs';
import { STREAK } from './ledger.mjs';

export const KINDS = ['reference-game', 'art-reference', 'technique'];
export const DEPTHS = {
  quick: { calls: 5, findings: 5 },
  standard: { calls: 12, findings: 8 },
  deep: { calls: 25, findings: 12 },
};
export const CONCLUSION_LIMIT = 3;
export const CONCLUSION_CHARS = 160;
export const FINDING_CHARS = 300;
const FOR = /^(kickoff|cd|(unit|switch):[a-z][a-z0-9-]*)$/;
const FINDING = /^-\s*(F\d+)\s*\[(확인|인용|추정)\]\s*(.*)$/;
const SOURCE = /^(\d+)\.\s+(.+)$/;
const CITES = /\(출처\s*([\d,\s]+)\)/g;
const LOCAL = /(?:^|[\s(`])((?:\.cache|\.cursor|projects|templates|tools)\/[\w./@-]*\w)/;
const TAKEAWAY = /(가져올 것|피할 것)\s*:/;
const NOTHING = /^\s*-?\s*(없음|없다)?\.?\s*$/;

export function parseBrief(text) {
  const { meta, title, sections } = parseContract(text);
  const filled = (name) => (sections[name] ?? []).filter((l) => l.trim());
  const findings = [];
  for (const line of sections['발견'] ?? []) {
    const m = line.match(FINDING);
    if (m) findings.push({ id: m[1], grade: m[2], text: m[3].trim() });
    else if (findings.length && /^\s+\S/.test(line)) findings.at(-1).text += ` ${line.trim()}`;
  }
  for (const f of findings) {
    f.sources = [...f.text.matchAll(CITES)].flatMap((c) => c[1].split(',').map((n) => Number(n.trim())).filter(Boolean));
  }
  const sources = filled('출처').flatMap((line) => {
    const m = line.trim().match(SOURCE);
    return m ? [{ n: Number(m[1]), text: m[2].trim() }] : [];
  });
  return {
    meta,
    title,
    conclusion: filled('결론').filter((l) => /^\s*-\s+\S/.test(l)).map((l) => l.replace(/^\s*-\s+/, '').trim()),
    findings,
    sources,
    notFound: sections['못 찾은 것'] ? filled('못 찾은 것') : null,
  };
}

export function briefProblems(brief, { id } = {}) {
  const out = [];
  const { meta } = brief;
  if (!meta.id) out.push('frontmatter 에 id 가 없습니다');
  else if (id && meta.id !== id) out.push(`파일 이름(${id})과 id(${meta.id})가 다릅니다`);
  if (!KINDS.includes(meta.kind)) out.push(`kind 는 ${KINDS.join(', ')} 가운데 하나입니다`);
  if (!meta.question) out.push('frontmatter 에 question(알아내려던 것)이 없습니다');
  if (!FOR.test(meta.for ?? '')) out.push('for 는 kickoff, cd, unit:<유닛>, switch:<유닛> 가운데 하나입니다');
  if (!DEPTHS[meta.depth]) out.push(`depth 는 ${Object.keys(DEPTHS).join(', ')} 가운데 하나입니다`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date ?? '')) out.push('date 는 YYYY-MM-DD 입니다');
  if (!/^\d+$/.test(meta.calls ?? '')) out.push('calls 에 쓴 호출 수(검색, 문서 열기, Steam 조회)를 숫자로 적으세요');

  if (!brief.conclusion.length) out.push('## 결론 에 불릿이 없습니다');
  else if (brief.conclusion.length > CONCLUSION_LIMIT) out.push(`## 결론 은 불릿 ${CONCLUSION_LIMIT}개까지입니다(지금 ${brief.conclusion.length}개)`);
  brief.conclusion.forEach((c, i) => {
    if (c.length > CONCLUSION_CHARS) out.push(`결론 ${i + 1}번이 ${c.length}자입니다. ${CONCLUSION_CHARS}자까지입니다. 근거는 발견에 두고 다음 역할이 다르게 할 것만 남기세요`);
  });

  const limit = DEPTHS[meta.depth]?.findings;
  const looked = (brief.notFound ?? []).some((l) => !NOTHING.test(l));
  const sourced = brief.findings.some((f) => f.grade !== '추정');
  if (!sourced && !looked) {
    out.push(
      brief.findings.length
        ? '발견이 전부 [추정] 입니다. 출처에서 확인한 것을 하나는 적거나, ## 못 찾은 것 에 찾아본 자리를 적으세요'
        : '## 발견 에 "- F1 [확인] ..." 형식의 항목이 없습니다. 찾지 못했으면 ## 못 찾은 것 에 찾아본 자리를 적으세요',
    );
  }
  if (limit && brief.findings.length > limit) out.push(`발견이 ${brief.findings.length}개입니다. depth ${meta.depth} 는 ${limit}개까지입니다. 브리프를 읽을 역할이 쓸 것만 남기세요`);
  if (brief.findings.length && !brief.findings.some((f) => TAKEAWAY.test(f.text))) out.push('발견 가운데 "가져올 것:" 이나 "피할 것:" 이 하나도 없습니다');
  const known = new Set(brief.sources.map((s) => s.n));
  const seen = new Set();
  for (const f of brief.findings) {
    if (seen.has(f.id)) out.push(`${f.id} 가 중복입니다`);
    seen.add(f.id);
    if (f.text.length > FINDING_CHARS) out.push(`${f.id} 가 ${f.text.length}자입니다. ${FINDING_CHARS}자까지입니다. 발견 하나에 사실 하나만 두고, 다음 역할의 행동을 바꾸지 않는 문장은 지우세요`);
    if (f.grade !== '추정' && !f.sources.length) out.push(`${f.id} [${f.grade}] 에 (출처 n) 이 없습니다. 출처가 없으면 [추정] 으로 내리세요`);
    for (const n of f.sources) if (!known.has(n)) out.push(`${f.id} 가 가리키는 출처 ${n} 이 ## 출처 에 없습니다`);
  }

  if (brief.notFound === null) out.push('## 못 찾은 것 절이 없습니다. 없으면 "- 없음" 이라고 적으세요');
  else if (!brief.notFound.length) out.push('## 못 찾은 것 이 비어 있습니다. 없으면 "- 없음" 이라고 적으세요');

  if (sourced && !brief.sources.length) out.push('## 출처 에 "1. 제목 — URL 또는 저장소 경로" 형식의 항목이 없습니다');
  for (const s of brief.sources) {
    if (/https?:\/\/\S+/.test(s.text)) continue;
    const local = s.text.match(LOCAL)?.[1];
    if (!local) out.push(`출처 ${s.n} 에 URL 이나 저장소 경로가 없습니다`);
    else if (!existsSync(fromRoot(local))) out.push(`출처 ${s.n} 의 경로가 없습니다: ${local}`);
  }
  return out;
}

export function briefFile(p, id) {
  return path.join(p.research, `${id}.md`);
}

export function readBrief(p, id) {
  const file = briefFile(p, id);
  if (!existsSync(file)) return null;
  const brief = parseBrief(readFileSync(file, 'utf8'));
  return { id, file, mtimeMs: statSync(file).mtimeMs, ...brief, problems: briefProblems(brief, { id }) };
}

export function listBriefs(p) {
  if (!existsSync(p.research)) return [];
  return readdirSync(p.research)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => readBrief(p, f.slice(0, -3)));
}

export function switchBriefId(unit) {
  return `switch-${unit.id}-a${unit.attempts}`;
}

export function unitResearch(p, unit) {
  const wanted = (readContract(p.units, unit.id)?.research ?? []).filter((r) => BRIEF_ID.test(r.id)).map((r) => ({ ...r, for: `unit:${unit.id}` }));
  if (unit.needsApproachSwitch) {
    wanted.push({
      id: switchBriefId(unit),
      question: `같은 접근으로 ${(unit.repeatedItems ?? []).join(', ') || '같은 항목'} 이 ${STREAK}번 연속 떨어졌다. 원인과 아직 쓰지 않은 접근을 찾는다`,
      for: `switch:${unit.id}`,
      kind: 'technique',
    });
  }
  const briefs = listBriefs(p);
  const linked = briefs.filter((b) => [`unit:${unit.id}`, `switch:${unit.id}`].includes(b.meta.for));
  const ready = new Set(linked.filter((b) => !b.problems.length).map((b) => rel(b.file)));
  const missing = [];
  for (const w of wanted) {
    const brief = briefs.find((b) => b.id === w.id);
    if (brief && !brief.problems.length) ready.add(rel(brief.file));
    else missing.push({ ...w, file: rel(briefFile(p, w.id)), problems: brief?.problems ?? [] });
  }
  return { ready: [...ready], missing };
}

export function withResearch(p, ledger, next) {
  if (!['build', 'switch-approach'].includes(next.action)) return next;
  const { ready, missing } = unitResearch(p, ledger.units.find((u) => u.id === next.unit));
  if (missing.length) return { ...next, action: 'research', then: next.action, research: ready, missing };
  return ready.length ? { ...next, research: ready } : next;
}
