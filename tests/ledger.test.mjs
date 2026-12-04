import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  criteriaViolations,
  emptyLedger,
  LedgerError,
  lockedCriteria,
  nextAction,
  parseLadder,
  parseSpendCap,
  planPending,
  recordAttempt,
  registerApproach,
  syncUnits,
  transition,
  unitRoles,
  unusedRoles,
} from '../tools/lib/ledger.mjs';
import { sweepScratch } from '../tools/lib/project.mjs';

const ROSTER = [
  { specialty: 'game-design', role: 'gds-game-director', director: true },
  { specialty: 'gameplay', role: 'gds-gameplay-programmer' },
  { specialty: 'tech-art', role: 'gds-tech-artist' },
  { specialty: 'audio', role: 'gds-audio-designer' },
];

function unitsDir(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gds-units-'));
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

const contract = (id, deps = [], lines = ['- C1 움직인다']) =>
  `---\nid: ${id}\nmilestone: M0\nneeds: [gameplay]\ndeps: [${deps.join(', ')}]\n---\n# ${id}\n## 인터페이스\nprobe x\n## 완료 조건\n${lines.join('\n')}\n`;

test('허용되지 않은 전이는 거부한다', () => {
  const u = { id: 'a', status: 'planned', history: [] };
  assert.throws(() => transition(u, 'passed'), LedgerError);
  assert.throws(() => transition(u, 'blocked'), LedgerError);
  transition(u, 'building');
  transition(u, 'blocked');
  transition(u, 'building');
  transition(u, 'passed');
  assert.throws(() => transition(u, 'building'), LedgerError);
});

test('같은 접근으로 같은 항목이 연속 실패하면 접근 전환을 요구한다', () => {
  const u = { id: 'a', attempts: 0, approaches: ['A'], attemptLog: [], needsApproachSwitch: false };
  recordAttempt(u, { verdict: 'FAIL', failedItems: ['ENGINE', 'LINT'] });
  assert.equal(u.needsApproachSwitch, false);
  recordAttempt(u, { verdict: 'FAIL', failedItems: ['ENGINE'] });
  assert.equal(u.needsApproachSwitch, true);
  assert.deepEqual(u.repeatedItems, ['ENGINE']);
  assert.throws(() => registerApproach(u, ' a '), /이미 시도한 접근/);
  registerApproach(u, 'B: 물리 대신 직접 이동');
  assert.equal(u.needsApproachSwitch, false);
  recordAttempt(u, { verdict: 'FAIL', failedItems: ['ENGINE'] });
  assert.equal(u.needsApproachSwitch, false);
});

test('다음 할 일은 deps 가 통과한 유닛부터 고르고, 없으면 멈춘다', () => {
  const dir = unitsDir({ 'a.md': contract('a'), 'b.md': contract('b', ['a']) });
  const ledger = emptyLedger('t');
  syncUnits(ledger, dir);
  ledger.run = { active: true, milestone: 'M0' };
  assert.deepEqual([nextAction(ledger).action, nextAction(ledger).unit], ['build', 'a']);
  ledger.units[0].status = 'building';
  ledger.units[0].needsApproachSwitch = true;
  assert.deepEqual([nextAction(ledger).action, nextAction(ledger).unit], ['switch-approach', 'a']);
  ledger.units[0].status = 'blocked';
  const stop = nextAction(ledger);
  assert.equal(stop.action, 'stop');
  assert.deepEqual(stop.blocked, ['a']);
  assert.deepEqual(stop.waitingOnDeps, [{ id: 'b', deps: ['a'] }]);
  ledger.units[0].status = 'passed';
  assert.deepEqual([nextAction(ledger).action, nextAction(ledger).unit], ['build', 'b']);
  ledger.units[1].status = 'passed';
  assert.deepEqual(nextAction(ledger, [], ['M0', 'M1']), { action: 'plan', milestone: 'M1', from: 'M0' });
  const end = nextAction(ledger, [], ['M0']);
  assert.deepEqual([end.action, end.done], ['stop', true]);
  const lost = nextAction(ledger, [], ['M1']);
  assert.deepEqual([lost.action, lost.done], ['stop', false]);
});

test('마일스톤 사다리를 scope.md 의 표 첫 열에서 읽는다', () => {
  const scope = [
    '# 범위',
    '| 표 | 다른 |',
    '| M9 다른 표 | x |',
    '## 마일스톤 사다리',
    '',
    '| 마일스톤 | 한 줄 |',
    '| --- | --- |',
    '| M0 토이 | 굽기 |',
    '| M1 순환 | 판 |',
    '| M2 종류와 행동 카드 | 고명 |',
    '## 유닛 윤곽',
    '| M3 | x | y |',
  ].join('\n');
  assert.deepEqual(parseLadder(scope), ['M0', 'M1', 'M2']);
  assert.deepEqual(parseLadder('# 범위'), []);
});

test('계획 단계에서 끊긴 실행은 이어받을 수 있다고 판단한다', () => {
  const dir = unitsDir({ 'a.md': contract('a') });
  const ledger = emptyLedger('t');
  syncUnits(ledger, dir);
  ledger.lock = { milestone: 'M0' };
  assert.equal(planPending(ledger, ['M0', 'M1']), false);
  ledger.units[0].status = 'passed';
  assert.equal(planPending(ledger, ['M0', 'M1']), true);
  assert.equal(planPending(ledger, ['M0']), false);
  ledger.run = { active: false, milestone: 'M0' };
  assert.equal(planPending(ledger, ['M0', 'M1']), true);
  assert.equal(planPending(emptyLedger('t'), ['M0', 'M1']), false);
});

test('다음 할 일은 needs 순서대로 맡길 역할을 싣고, 접근 전환에는 지난 접근을 싣는다', () => {
  const dir = unitsDir({ 'a.md': contract('a').replace('needs: [gameplay]', 'needs: [gameplay, tech-art, enemy-ai]') });
  const ledger = emptyLedger('t');
  syncUnits(ledger, dir);
  ledger.run = { active: true, milestone: 'M0' };
  assert.deepEqual(nextAction(ledger, ROSTER).roles, ['gds-gameplay-programmer', 'gds-tech-artist', null]);
  assert.deepEqual(nextAction(ledger).roles, [null, null, null]);
  const u = ledger.units[0];
  u.status = 'building';
  u.approaches = ['A'];
  recordAttempt(u, { verdict: 'FAIL', failedItems: ['LINT'] });
  recordAttempt(u, { verdict: 'FAIL', failedItems: ['LINT', 'DATA'] });
  const next = nextAction(ledger, ROSTER);
  assert.equal(next.action, 'switch-approach');
  assert.deepEqual([next.repeatedItems, next.approaches, next.lastFailed], [['LINT'], ['A'], ['LINT', 'DATA']]);
});

test('쓰이지 않은 역할은 owner 와 needs 를 함께 보고, 디렉터는 세지 않는다', () => {
  const units = [{ id: 'a', owner: 'gds-gameplay-programmer', needs: ['gameplay', 'tech-art'] }];
  assert.deepEqual(unitRoles(units[0], ROSTER), ['gds-gameplay-programmer', 'gds-tech-artist']);
  assert.deepEqual(unusedRoles(ROSTER, units), ['gds-audio-designer']);
  assert.deepEqual(unusedRoles(ROSTER, []), ['gds-gameplay-programmer', 'gds-tech-artist', 'gds-audio-designer']);
});

test('잠긴 완료 조건은 지우거나 고쳐 쓸 수 없고, 분할하면 from 으로 옮겨야 한다', () => {
  const dir = unitsDir({ 'a.md': contract('a', [], ['- C1 움직인다', '- C2 멈춘다']) });
  const ledger = emptyLedger('t');
  ledger.lock = { criteria: lockedCriteria(ledger, dir, 'M0') };
  assert.deepEqual(criteriaViolations(ledger, dir), []);
  writeFileSync(path.join(dir, 'a.md'), contract('a', [], ['- C1 조금 움직인다']));
  assert.equal(criteriaViolations(ledger, dir).length, 2);
  writeFileSync(path.join(dir, 'a.md'), contract('a', [], ['- C1 움직인다']));
  writeFileSync(path.join(dir, 'a2.md'), contract('a2', [], ['- C1 멈춘다 (from: a.C2)']));
  assert.deepEqual(criteriaViolations(ledger, dir), []);
});

test('잠긴 완료 조건에 대체 표시를 붙여도 문장은 그대로로 보고, 이름에 - 가 든 유닛에서 옮긴 조건도 알아본다', () => {
  const dir = unitsDir({ 'run-timer.md': contract('run-timer', [], ['- C1 움직인다', '- C2 다시 시작을 누르면 새 판이 시작된다']) });
  const ledger = emptyLedger('t');
  ledger.lock = { criteria: lockedCriteria(ledger, dir, 'M0') };
  writeFileSync(path.join(dir, 'run-timer.md'), contract('run-timer', [], ['- C1 움직인다 (대체: outgame-hub)', '- C2 다시 시작을 누르면 새 판이 시작된다']));
  assert.deepEqual(criteriaViolations(ledger, dir), []);
  writeFileSync(path.join(dir, 'run-timer.md'), contract('run-timer', [], ['- C1 조금 움직인다 (대체: outgame-hub)', '- C2 다시 시작을 누르면 새 판이 시작된다']));
  assert.equal(criteriaViolations(ledger, dir).length, 1);
  writeFileSync(path.join(dir, 'run-timer.md'), contract('run-timer', [], ['- C1 움직인다']));
  writeFileSync(path.join(dir, 'outgame-hub.md'), contract('outgame-hub', [], ['- C1 다시 시작을 누르면 새 판이 시작된다 (from: run-timer.C2)']));
  assert.deepEqual(criteriaViolations(ledger, dir), []);
});

test('scratch 는 안의 파일과 폴더만 지우고 폴더는 남긴다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gds-scratch-'));
  mkdirSync(path.join(dir, 'w', 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'w', 'src', 'a.txt'), 'x');
  writeFileSync(path.join(dir, 'args.json'), '{}');
  assert.deepEqual(sweepScratch(dir).sort(), ['args.json', 'w']);
  assert.deepEqual([existsSync(dir), readdirSync(dir)], [true, []]);
  assert.deepEqual(sweepScratch(path.join(dir, 'none')), []);
});

test('유료 지출 상한을 scope.md 에서 읽는다', () => {
  assert.equal(parseSpendCap('- 유료 에셋 예산: $20'), 20);
  assert.equal(parseSpendCap('- 유료 에셋 예산: 없음'), 0);
  assert.equal(parseSpendCap('- 플랫폼: Windows'), null);
});
