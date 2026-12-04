import assert from 'node:assert/strict';
import { test } from 'node:test';

import { contractIssues, criteriaFingerprint, parseContract } from '../tools/lib/contract.mjs';

const TEXT = `---
id: dash
milestone: M0
needs: [gameplay]
deps: [move]
---
# 대시

## 인터페이스
신호 dash_started / probe dash.active

## 조정값
dash.distance, dash.duration (data/player.csv)

## 완료 조건
- C1 대시하면 dash.distance 만큼 간다
- C2 dash.distance 를 데이터에서만 바꿔도 C1 이 성립한다
- C3 대시 중간에 잔상이 보인다
`;

test('계약을 읽는다', () => {
  const c = parseContract(TEXT);
  assert.equal(c.meta.id, 'dash');
  assert.deepEqual(c.meta.needs, ['gameplay']);
  assert.deepEqual(c.tunables, ['dash.distance', 'dash.duration']);
  assert.deepEqual(c.criteria.map((x) => x.id), ['C1', 'C2', 'C3']);
  assert.deepEqual(contractIssues(c, { valueKeys: new Set(['dash.distance', 'dash.duration']) }), []);
  assert.equal(criteriaFingerprint(c).C3, '대시 중간에 잔상이 보인다');
});

test('형식이 틀린 계약을 잡는다', () => {
  const issues = contractIssues(parseContract('# x\n## 조정값\ndash.speed\n## 완료 조건\n- C1 보인다\n- C1 재밌다\n'), { valueKeys: new Set() });
  const text = issues.join('\n');
  assert.match(text, /id 가 없습니다/);
  assert.match(text, /needs/);
  assert.match(text, /인터페이스/);
  assert.match(text, /C1 가 중복/);
  assert.match(text, /dash\.speed 가 데이터 표에 없습니다/);
});

test('## 조사 는 브리프 id 와 질문으로 읽고 형식을 잡는다', () => {
  assert.deepEqual(parseContract(TEXT).research, []);
  const c = parseContract(`${TEXT}\n## 조사\n- dash-afterimage: 잔상을 복제 없이 그리는 방법\n설명 줄은 건너뛴다\n- Dash_FX: 대문자\n- dash-afterimage:\n`);
  assert.deepEqual(c.research[0], { id: 'dash-afterimage', question: '잔상을 복제 없이 그리는 방법' });
  const text = contractIssues(c).join('\n');
  assert.match(text, /Dash_FX 는 브리프 id 로 쓸 수 없습니다/);
  assert.match(text, /dash-afterimage 에 질문이 없습니다/);
  assert.match(text, /dash-afterimage 가 중복입니다/);
});

test('대체 표시와 수정 유닛의 원인, 인터페이스 목록의 형식을 읽고 잡는다', () => {
  const c = parseContract(TEXT.replace('- C3 대시 중간에 잔상이 보인다', '- C3 대시 중간에 잔상이 보인다 (대체: dash-trail.C1)'));
  assert.deepEqual(c.criteria.map((x) => x.supersededBy), [null, null, 'dash-trail.C1']);
  const bad = parseContract(TEXT.replace('needs: [gameplay]', 'needs: [gameplay]\nkind: fix\ncause: bug\nsignals: dash_started\nprobes: []'));
  const text = contractIssues(bad).join('\n');
  assert.match(text, /cause 는 defect 또는 change/);
  assert.match(text, /signals 는 \[a, b\] 형식/);
  assert.doesNotMatch(text, /probes 는/);
  assert.deepEqual(contractIssues(parseContract(TEXT.replace('needs: [gameplay]', 'needs: [gameplay]\nkind: fix\ncause: defect\nsignals: [dash_started]\nprobes: [dash.active]'))), []);
});

test('완료 조건이 없으면 잡는다', () => {
  const issues = contractIssues(parseContract('# x\n## 완료 조건\n움직인다\n'));
  assert.match(issues.join('\n'), /"- C1 \.\.\." 형식의 항목이 없습니다/);
});
