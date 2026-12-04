import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  archiveHandoff,
  boundRun,
  expectsHandoff,
  followupFor,
  handoffRequest,
  isResearcher,
  researchBriefs,
  researchEntries,
  researchFollowup,
  signature,
  subagentRun,
} from '../.cursor/hooks/run-state.mjs';

const ROSTER = [
  { specialty: 'architecture', role: 'gds-tech-director', director: true },
  { specialty: 'gameplay', role: 'gds-gameplay-programmer' },
  { specialty: 'ui', role: 'gds-ui-programmer' },
  { specialty: 'tech-art', role: 'gds-tech-artist' },
];

function studioRoot(projects) {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-hooks-'));
  for (const [slug, ledger] of Object.entries(projects)) {
    const studio = path.join(root, 'projects', slug, '.studio');
    mkdirSync(studio, { recursive: true });
    writeFileSync(path.join(studio, 'ledger.json'), JSON.stringify(ledger));
  }
  return root;
}

test('이어가기 지시문은 원장의 다음 할 일과 읽을 파일을 담는다', () => {
  const msg = followupFor('demo', { action: 'build', unit: 'dash', status: 'building', attempts: 2, lastFailed: ['LINT'] });
  assert.match(msg, /build dash/);
  assert.match(msg, /최근 실패 LINT/);
  assert.match(msg, /projects\/demo\/design\/units\/dash\.md/);
  assert.match(msg, /\.cursor\/skills\/gds-run\/SKILL\.md/);
  assert.doesNotMatch(msg, /AskQuestion/);
});

test('제작 지시문은 원장이 준 역할을 needs 순서대로 적는다', () => {
  const next = { action: 'build', unit: 'dash', status: 'planned', attempts: 0, needs: ['gameplay', 'tech-art', 'enemy-ai'], roles: ['gds-gameplay-programmer', 'gds-tech-artist', null] };
  assert.match(followupFor('demo', next), /gds-gameplay-programmer → gds-tech-artist → enemy-ai\(맡을 역할 없음\)/);
});

test('접근 전환 지시문은 반복 실패와 지난 접근을 싣고 gds-tech-director 를 가리킨다', () => {
  const next = { action: 'switch-approach', unit: 'dash', status: 'building', attempts: 2, lastFailed: ['LINT'], needs: ['gameplay'], roles: ['gds-gameplay-programmer'], repeatedItems: ['LINT'], approaches: ['직접 이동', '물리'] };
  const msg = followupFor('demo', next);
  assert.match(msg, /반복해서 떨어진 항목 LINT/);
  assert.match(msg, /지난 접근 직접 이동 → 물리/);
  assert.match(msg, /gds-tech-director/);
  assert.match(msg, /projects\/demo\/\.studio\/check\.json/);
  assert.doesNotMatch(msg, /맡길 역할/);
});

test('조사 지시문은 준비되지 않은 브리프와 질문을 싣고 gds-researcher 를 가리킨다', () => {
  const next = {
    action: 'research',
    then: 'switch-approach',
    unit: 'dash',
    status: 'building',
    attempts: 2,
    research: ['projects/demo/design/research/dash-feel.md'],
    missing: [
      { id: 'switch-dash-a2', question: '원인과 아직 쓰지 않은 접근을 찾는다', file: 'projects/demo/design/research/switch-dash-a2.md', problems: [] },
      { id: 'dash-afterimage', question: '잔상 그리는 법', file: 'projects/demo/design/research/dash-afterimage.md', problems: ['## 못 찾은 것 절이 없습니다'] },
    ],
  };
  const msg = followupFor('demo', next);
  assert.match(msg, /research dash/);
  assert.match(msg, /switch-dash-a2\.md — 원인과 아직 쓰지 않은 접근을 찾는다/);
  assert.match(msg, /dash-afterimage\.md \(형식 문제: ## 못 찾은 것 절이 없습니다\) — 잔상 그리는 법/);
  assert.match(msg, /gds-researcher/);
  assert.match(msg, /원장이 switch-approach 를 냅니다/);
  assert.match(msg, /읽을 것: .*projects\/demo\/design\/research\/dash-feel\.md/);
  assert.doesNotMatch(msg, /맡길 역할|AskQuestion/);
  assert.match(followupFor('demo', { action: 'build', unit: 'dash', status: 'planned', attempts: 0, research: ['projects/demo/design/research/dash-feel.md'] }), /읽을 것: .*dash-feel\.md/);
});

test('리서처는 역할 이름이나 카드 경로로 알아본다', () => {
  assert.equal(isResearcher({ subagent_type: 'gds-researcher' }), true);
  assert.equal(isResearcher({ subagent_type: 'generalPurpose', task: '.cursor/agents/gds-researcher.md 를 읽고 그 역할로 조사한다' }), true);
  assert.equal(isResearcher({ subagent_type: 'gds-tech-director', task: 'gds-researcher.md 의 브리프를 읽는다' }), false);
  assert.equal(isResearcher({ subagent_type: 'explore', task: '코드를 찾아본다' }), false);
});

test('리서처가 끝나면 브리프의 형식을 보고, 두 번까지만 고쳐 쓰게 한다', () => {
  const root = studioRoot({ demo: { units: [] } });
  const dir = path.join(root, 'projects', 'demo', 'design', 'research');
  mkdirSync(dir, { recursive: true });
  const brief = (extra) =>
    ['---', 'id: vs-levelup', 'kind: reference-game', 'question: 레벨업 간격', 'for: kickoff', 'depth: quick', 'calls: 4', 'date: 2026-11-29', '---', '# 레벨업', '## 결론', '- 간격이 벌어진다', '## 발견', '- F1 [확인] 초반에 몰려 있다. 가져올 것: 비율 (출처 1)', ...extra, '## 출처', '1. 스토어 — https://store.steampowered.com/app/1794680', ''].join('\n');
  const file = path.join(dir, 'vs-levelup.md');
  const rel = 'projects/demo/design/research/vs-levelup.md';
  const done = { subagent_type: 'general-purpose', status: 'completed', duration_ms: 60000, loop_count: 0, task: `.cursor/agents/gds-researcher.md 를 읽고 그 역할로 일한다. 쓸 경로: ${rel}` };

  const none = researchBriefs(done, root);
  assert.deepEqual(none, [{ slug: 'demo', id: 'vs-levelup', file: rel, absent: true, problems: [] }]);
  assert.match(researchFollowup(done, none), /조사 브리프가 없습니다.*projects\/demo\/design\/research\/vs-levelup\.md 에 \.cursor\/skills\/gds-research\/SKILL\.md/);
  assert.match(researchFollowup({ ...done, task: 'gds-researcher.md' }, []), /조사 브리프가 없습니다.*projects\/<slug>\/design\/research\/<id>\.md/);
  assert.equal(researchFollowup({ subagent_type: 'gds-researcher', status: 'completed' }, []), null);

  writeFileSync(file, brief([]));
  writeFileSync(path.join(dir, 'other.md'), '나란히 도는 다른 리서처가 쓰는 중인 브리프');
  const bad = researchBriefs(done, root);
  assert.deepEqual(bad.map((b) => [b.id, b.absent]), [['vs-levelup', false]]);
  const msg = researchFollowup(done, bad);
  assert.match(msg, /형식 검사에 떨어졌습니다.*조사를 더 하지 말고/);
  assert.match(msg, /projects\/demo\/design\/research\/vs-levelup\.md: ## 못 찾은 것 절이 없습니다/);
  assert.equal(researchFollowup({ ...done, loop_count: 2 }, bad), null);
  assert.equal(researchFollowup({ ...done, status: 'error' }, bad), null);
  const [{ slug, entry }] = researchEntries(done, bad, 't0');
  assert.deepEqual([slug, entry.briefs, entry.durationMs, entry.problems, entry.loop], ['demo', ['vs-levelup'], 60000, 1, 0]);

  writeFileSync(file, brief(['## 못 찾은 것', '- 없음']));
  const good = researchBriefs(done, root);
  assert.deepEqual(good.map((b) => [b.id, b.problems]), [['vs-levelup', []]]);
  assert.equal(researchFollowup(done, good), null);

  const unnamed = researchBriefs({ ...done, task: 'gds-researcher.md 의 역할로 조사한다' }, root);
  assert.deepEqual(unnamed.map((b) => b.id).sort(), ['other', 'vs-levelup']);
  assert.deepEqual(researchBriefs({ ...done, task: 'gds-researcher.md', modified_files: [file] }, root).map((b) => b.id), ['vs-levelup']);
});

test('계획 지시문은 디렉터와 advance 로 잇게 하고, 멈춤 지시문은 run-stop 을 알린다', () => {
  const plan = followupFor('demo', { action: 'plan', milestone: 'M1', from: 'M0' });
  assert.match(plan, /plan M1 \(M0 의 유닛이 모두 통과\).*gds-game-director.*npm run ledger -- advance demo/);
  assert.match(plan, /projects\/demo\/design\/gdd\/scope\.md/);
  assert.doesNotMatch(plan, /인계 카드/);
  const stop = followupFor('demo', { action: 'stop', why: '할 수 있는 유닛이 없습니다', blocked: ['a'] });
  assert.match(stop, /run-stop/);
  assert.doesNotMatch(stop, /인계 카드|parked/);
});

test('진전 없음은 같은 할 일, 같은 마일스톤, 같은 시도 수로 판단한다', () => {
  assert.equal(signature({ action: 'build', unit: 'a', status: 'building', attempts: 1 }), signature({ action: 'build', unit: 'a', status: 'building', attempts: 1 }));
  assert.notEqual(signature({ action: 'build', unit: 'a', status: 'building', attempts: 1 }), signature({ action: 'build', unit: 'a', status: 'building', attempts: 2 }));
  assert.notEqual(signature({ action: 'plan', milestone: 'M1' }), signature({ action: 'plan', milestone: 'M2' }));
});

test('인계는 제작 중인 유닛을 맡은 역할에게만 요구한다', () => {
  const ledger = {
    run: { milestone: 'M0' },
    units: [
      { id: 'dash', milestone: 'M0', status: 'building', owner: 'gds-gameplay-programmer', needs: ['gameplay', 'tech-art'] },
      { id: 'hud', milestone: 'M0', status: 'passed', owner: 'gds-ui-programmer', needs: ['ui'] },
    ],
  };
  const expects = (payload) => expectsHandoff(ledger, payload, ROSTER);
  assert.equal(expects({ subagent_type: 'gds-gameplay-programmer' }), true);
  assert.equal(expects({ subagent_type: 'gds-tech-artist' }), true);
  assert.equal(expects({ subagent_type: 'gds-ui-programmer' }), false);
  assert.equal(expects({ subagent_type: 'gds-tech-director', task: 'gds-gameplay-programmer.md 의 접근이 두 번 떨어졌다' }), false);
  assert.equal(expects({ subagent_type: 'generalPurpose', task: '.cursor/agents/gds-tech-artist.md 를 읽고 그 역할로 dash 를 만든다' }), true);
  assert.equal(expects({ subagent_type: 'explore', task: '코드를 찾아본다' }), false);
  assert.match(handoffRequest('demo'), /gds-run\/maker\.md/);
});

test('인계를 handoff-log 에 쌓고 같은 내용은 두 번 쌓지 않는다', () => {
  const studio = mkdtempSync(path.join(tmpdir(), 'gds-handoff-'));
  const write = (text) => writeFileSync(path.join(studio, 'handoff.md'), text);
  assert.equal(archiveHandoff(studio, { at: 't0', subagent: 'gds-gameplay-programmer' }), false);
  write('# dash 인계 (gds-gameplay-programmer, 시도 1)\n- 확인하지 못한 것: 조작감\n');
  assert.equal(archiveHandoff(studio, { at: 't1', subagent: 'gds-gameplay-programmer' }), true);
  assert.equal(archiveHandoff(studio, { at: 't2', subagent: 'gds-gameplay-programmer' }), false);
  write('# dash 인계 (gds-tech-artist, 시도 1)\n- 확인하지 못한 것: 잔상의 타이밍\n');
  assert.equal(archiveHandoff(studio, { at: 't3', subagent: 'gds-tech-artist' }), true);
  const log = readFileSync(path.join(studio, 'handoff-log.md'), 'utf8');
  assert.ok(log.indexOf('조작감') < log.indexOf('잔상의 타이밍'));
  assert.equal(log.match(/확인하지 못한 것/g).length, 2);
});

test('서브에이전트의 실행은 대화 ID 로 찾고, 못 찾으면 하나뿐인 활성 실행을 쓴다', () => {
  const run = (conversationId) => ({ run: { active: true, milestone: 'M0', conversationId }, units: [] });
  const one = studioRoot({ demo: run('c1') });
  assert.equal(boundRun('c1', one).slug, 'demo');
  assert.equal(boundRun('c2', one), null);
  assert.equal(subagentRun({ parent_conversation_id: 'c1' }, one).slug, 'demo');
  assert.equal(subagentRun({ conversation_id: 'sub-1' }, one).slug, 'demo');
  const two = studioRoot({ demo: run('c1'), other: run('c2') });
  assert.equal(subagentRun({ conversation_id: 'c2' }, two).slug, 'other');
  assert.equal(subagentRun({ conversation_id: 'sub-1' }, two), null);
});
