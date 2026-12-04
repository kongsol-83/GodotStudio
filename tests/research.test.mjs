import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { briefProblems, listBriefs, parseBrief, switchBriefId, unitResearch, withResearch } from '../tools/lib/research.mjs';

const META = { id: 'dash-afterimage', kind: 'technique', question: '잔상을 스프라이트 복제 없이 그리는 방법', for: 'unit:dash', depth: 'quick', calls: 3, date: '2026-11-29' };

function briefText({ meta = {}, conclusion = ['- 파티클로 그린다'], findings, notFound = ['- 없음'], sources } = {}) {
  const front = Object.entries({ ...META, ...meta }).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`);
  return [
    '---',
    ...front,
    '---',
    '# 잔상',
    '## 결론',
    ...conclusion,
    '## 발견',
    ...(findings ?? ['- F1 [확인] GPUParticles2D 가 텍스처를 받는다. 가져올 것: 파티클 한 개로 잔상을 낸다 (출처 1)', '- F2 [추정] 복제보다 싸다 (근거 F1)']),
    ...(notFound ? ['## 못 찾은 것', ...notFound] : []),
    '## 출처',
    ...(sources ?? ['1. 클래스 레퍼런스 — tools/lib/research.mjs (2026-11-29)']),
    '',
  ].join('\n');
}

const problems = (opts) => briefProblems(parseBrief(briefText(opts)), { id: 'dash-afterimage' }).join('\n');

test('형식이 맞는 브리프는 지적이 없다', () => {
  const brief = parseBrief(briefText());
  assert.deepEqual(brief.findings.map((f) => [f.id, f.grade, f.sources]), [['F1', '확인', [1]], ['F2', '추정', []]]);
  assert.deepEqual(brief.conclusion, ['파티클로 그린다']);
  assert.deepEqual(briefProblems(brief, { id: 'dash-afterimage' }), []);
  assert.equal(problems({ sources: ['1. 공식 문서 — https://docs.godotengine.org/en/stable/ (2026-11-29)'] }), '');
});

test('frontmatter 와 결론의 형식을 잡는다', () => {
  const text = problems({ meta: { id: 'other', kind: 'survey', for: 'everyone', depth: 'huge', date: '오늘', question: null, calls: '몇 번' }, conclusion: ['- a', '- b', '- c', '- d'] });
  assert.match(text, /calls 에 쓴 호출 수/);
  assert.match(text, /파일 이름\(dash-afterimage\)과 id\(other\)가 다릅니다/);
  assert.match(text, /kind 는 reference-game, art-reference, technique/);
  assert.match(text, /question/);
  assert.match(text, /for 는 kickoff, cd, unit:<유닛>, switch:<유닛>/);
  assert.match(text, /depth 는 quick, standard, deep/);
  assert.match(text, /date 는 YYYY-MM-DD/);
  assert.match(text, /결론 은 불릿 3개까지입니다\(지금 4개\)/);
  assert.match(problems({ conclusion: ['파티클로 그린다'] }), /결론 에 불릿이 없습니다/);
  assert.match(problems({ meta: { calls: null } }), /calls 에 쓴 호출 수/);
  assert.equal(problems({ meta: { calls: 9 } }), '');
});

test('결론과 발견의 길이를 잡는다', () => {
  assert.match(problems({ conclusion: [`- ${'가'.repeat(161)}`] }), /결론 1번이 161자입니다\. 160자까지입니다/);
  assert.equal(problems({ conclusion: [`- ${'가'.repeat(160)}`] }), '');
  const long = `- F1 [확인] ${'가'.repeat(290)}. 가져올 것: 파티클 (출처 1)`;
  assert.match(problems({ findings: [long] }), /F1 가 \d+자입니다\. 300자까지입니다\. 발견 하나에 사실 하나만/);
});

test('출처 없는 사실과 없는 출처 번호를 잡는다', () => {
  assert.match(problems({ findings: ['- F1 [확인] 텍스처를 받는다. 가져올 것: 파티클'] }), /F1 \[확인\] 에 \(출처 n\) 이 없습니다.*\[추정\] 으로 내리세요/);
  assert.match(problems({ findings: ['- F1 [인용] 텍스처를 받는다. 가져올 것: 파티클 (출처 1, 3)'] }), /F1 가 가리키는 출처 3 이 ## 출처 에 없습니다/);
  assert.match(problems({ sources: ['1. 어느 블로그'] }), /출처 1 에 URL 이나 저장소 경로가 없습니다/);
  assert.match(problems({ sources: ['1. 클래스 레퍼런스 — .cache/godot-api/0.0/classes/Nope.xml'] }), /출처 1 의 경로가 없습니다: \.cache\/godot-api\/0\.0\/classes\/Nope\.xml/);
  assert.match(problems({ findings: ['- F1 [확인] a. 피할 것: b (출처 1)', '- F1 [인용] c (출처 1)'] }), /F1 가 중복입니다/);
});

test('발견의 수와 쓸모를 잡는다', () => {
  const six = Array.from({ length: 6 }, (_, i) => `- F${i + 1} [확인] 사실 ${i}. 가져올 것: 것 (출처 1)`);
  assert.match(problems({ findings: six }), /발견이 6개입니다\. depth quick 는 5개까지입니다/);
  assert.equal(problems({ findings: six, meta: { depth: 'standard' } }), '');
  assert.match(problems({ findings: ['- F1 [확인] 텍스처를 받는다 (출처 1)'] }), /"가져올 것:" 이나 "피할 것:" 이 하나도 없습니다/);
  assert.match(problems({ findings: ['- F1 [추정] 아마 된다. 가져올 것: 파티클'] }), /발견이 전부 \[추정\] 입니다/);
  assert.equal(problems({ findings: ['- F1 [확인] 여러 줄로 쓴 발견', '  가져올 것: 파티클 (출처 1)'] }), '');
});

test('못 찾은 것은 비우지 못하고, 찾아본 자리를 적으면 발견이 없어도 통과한다', () => {
  assert.match(problems({ notFound: null }), /못 찾은 것 절이 없습니다/);
  assert.match(problems({ notFound: [] }), /못 찾은 것 이 비어 있습니다/);
  assert.match(problems({ findings: [], sources: [] }), /찾지 못했으면 ## 못 찾은 것 에 찾아본 자리를 적으세요/);
  assert.equal(problems({ findings: [], sources: [], conclusion: ['- 공식 자료에서 답을 찾지 못했다'], notFound: ['- 잔상의 비용. 클래스 레퍼런스와 공식 문서의 2D 파티클 장에서 찾지 못했다'] }), '');
});

function project(contract, briefs = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-research-'));
  const p = { slug: 'demo', units: path.join(root, 'design', 'units'), research: path.join(root, 'design', 'research') };
  mkdirSync(p.units, { recursive: true });
  mkdirSync(p.research, { recursive: true });
  writeFileSync(path.join(p.units, 'dash.md'), contract);
  for (const [id, text] of Object.entries(briefs)) writeFileSync(path.join(p.research, `${id}.md`), text);
  return p;
}

const CONTRACT = '---\nid: dash\nmilestone: M0\nneeds: [gameplay]\n---\n# 대시\n## 인터페이스\nprobe dash.active\n## 완료 조건\n- C1 대시한다\n';
const WANTS = `${CONTRACT}## 조사\n- dash-afterimage: 잔상을 스프라이트 복제 없이 그리는 방법\n`;
const unit = (extra = {}) => ({ id: 'dash', milestone: 'M0', status: 'planned', attempts: 0, ...extra });
const build = { action: 'build', unit: 'dash', status: 'planned', attempts: 0 };

test('조사가 적히지 않은 유닛은 그대로 제작으로 간다', () => {
  const p = project(CONTRACT);
  assert.deepEqual(unitResearch(p, unit()), { ready: [], missing: [] });
  assert.deepEqual(withResearch(p, { units: [unit()] }, build), build);
  assert.deepEqual(withResearch(p, { units: [unit()] }, { action: 'plan', milestone: 'M1', from: 'M0' }), { action: 'plan', milestone: 'M1', from: 'M0' });
});

test('계약이 요구한 브리프가 없으면 제작 앞에 research 를 낸다', () => {
  const p = project(WANTS);
  const next = withResearch(p, { units: [unit()] }, build);
  assert.equal(next.action, 'research');
  assert.equal(next.then, 'build');
  assert.deepEqual(next.research, []);
  assert.equal(next.missing.length, 1);
  assert.deepEqual([next.missing[0].id, next.missing[0].for, next.missing[0].question], ['dash-afterimage', 'unit:dash', '잔상을 스프라이트 복제 없이 그리는 방법']);
  assert.match(next.missing[0].file, /design\/research\/dash-afterimage\.md$/);
  assert.deepEqual(next.missing[0].problems, []);
});

test('형식이 틀린 브리프는 문제와 함께 남고, 고치면 제작에 경로가 실린다', () => {
  const bad = project(WANTS, { 'dash-afterimage': briefText({ notFound: null }) });
  const waiting = withResearch(bad, { units: [unit()] }, build);
  assert.equal(waiting.action, 'research');
  assert.match(waiting.missing[0].problems.join('\n'), /못 찾은 것 절이 없습니다/);

  const good = project(WANTS, { 'dash-afterimage': briefText(), 'dash-feel': briefText({ meta: { id: 'dash-feel', for: 'unit:dash' } }), 'other-unit': briefText({ meta: { id: 'other-unit', for: 'unit:jump' } }) });
  const next = withResearch(good, { units: [unit()] }, build);
  assert.equal(next.action, 'build');
  assert.equal(next.research.length, 2);
  assert.ok(next.research.some((f) => f.endsWith('design/research/dash-afterimage.md')));
  assert.ok(next.research.some((f) => f.endsWith('design/research/dash-feel.md')));
  assert.equal(listBriefs(good).length, 3);
});

test('접근 전환 앞에는 그 시도의 브리프를 요구한다', () => {
  const stuck = unit({ status: 'building', attempts: 2, needsApproachSwitch: true, repeatedItems: ['LINT'] });
  const sw = { action: 'switch-approach', unit: 'dash', status: 'building', attempts: 2 };
  assert.equal(switchBriefId(stuck), 'switch-dash-a2');

  const p = project(CONTRACT);
  const next = withResearch(p, { units: [stuck] }, sw);
  assert.deepEqual([next.action, next.then], ['research', 'switch-approach']);
  assert.deepEqual([next.missing[0].id, next.missing[0].for, next.missing[0].kind], ['switch-dash-a2', 'switch:dash', 'technique']);
  assert.match(next.missing[0].question, /LINT 이 2번 연속 떨어졌다/);

  const done = project(CONTRACT, { 'switch-dash-a2': briefText({ meta: { id: 'switch-dash-a2', for: 'switch:dash', depth: 'standard' } }) });
  const ready = withResearch(done, { units: [stuck] }, sw);
  assert.equal(ready.action, 'switch-approach');
  assert.ok(ready.research[0].endsWith('design/research/switch-dash-a2.md'));
  assert.equal(withResearch(done, { units: [{ ...stuck, attempts: 4 }] }, { ...sw, attempts: 4 }).action, 'research');
});
