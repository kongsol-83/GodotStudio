import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { parseContract } from '../tools/lib/contract.mjs';
import { codeLiterals, declaredInterface, interfaceCheck, interfaceDeclared, interfaceIssues } from '../tools/lib/iface.mjs';
import { submitVerdict } from '../tools/lib/ledger.mjs';

const contract = (extra) => `---\nid: dash\nmilestone: M0\nneeds: [gameplay]\n${extra}\n---\n# 대시\n## 인터페이스\n신호 dash_started\n## 완료 조건\n- C1 움직인다\n`;

function project() {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-iface-'));
  const p = { game: path.join(root, 'game'), data: path.join(root, 'game', 'data'), units: path.join(root, 'design', 'units') };
  mkdirSync(path.join(p.game, 'units', 'dash'), { recursive: true });
  mkdirSync(path.join(p.game, 'core'), { recursive: true });
  mkdirSync(p.data, { recursive: true });
  mkdirSync(p.units, { recursive: true });
  writeFileSync(path.join(p.data, 'scenes.csv'), 'id,path\ndash,res://units/dash/dash.tscn\n');
  writeFileSync(path.join(p.data, 'input.csv'), 'id,keys,desc\n');
  writeFileSync(
    path.join(p.game, 'units', 'dash', 'dash.gd'),
    ['extends Node', 'func _ready() -> void:', '\tStudioProbe.expose("dash.active", func(): return true)', '\tBus.emit_event(&"dash_started", {})', '\t# Bus.emit_event(&"dash_ended", {})'].join('\n'),
  );
  writeFileSync(path.join(p.game, 'core', 'bus.gd'), 'var x = "dash_ended"\n');
  return p;
}

test('계약 frontmatter 에서 인터페이스 목록을 읽고, 목록이 없는 계약을 가린다', () => {
  const c = parseContract(contract('signals: [dash_started, dash_ended]\nprobes: []\nscenes: [dash]'));
  assert.deepEqual(declaredInterface(c), { signals: ['dash_started', 'dash_ended'], probes: [], scenes: ['dash'], inputs: [] });
  assert.equal(interfaceDeclared(c), true);
  assert.equal(interfaceDeclared(parseContract(contract('signals: [dash_started]'))), false);
  assert.equal(interfaceDeclared(parseContract(contract('signals:\nprobes: []'))), false);
  assert.equal(interfaceDeclared(null), false);
});

test('코드의 문자열에서 이름을 모으고 주석과 core 는 세지 않는다', () => {
  const p = project();
  const literals = codeLiterals([path.join(p.game, 'units', 'dash', 'dash.gd')]);
  assert.equal(literals.has('dash_started'), true);
  assert.equal(literals.has('dash.active'), true);
  assert.equal(literals.has('dash_ended'), false);
});

test('계약에 적힌 이름이 코드와 데이터에 없으면 고치는 방법과 함께 알린다', () => {
  const c = parseContract(contract('signals: [dash_started, dash_ended]\nprobes: [dash.active, dash.traveled]\nscenes: [dash, dash_trail]\ninputs: [dash]'));
  const tables = { scenes: { rows: [{ id: 'dash' }] }, input: { rows: [] } };
  const issues = interfaceIssues('dash', c, { literals: new Set(['dash_started', 'dash.active']), tables });
  assert.deepEqual(issues.map((i) => [i.kind, i.name]), [['signal', 'dash_ended'], ['probe', 'dash.traveled'], ['scene', 'dash_trail'], ['input', 'dash']]);
  assert.match(issues[0].message, /Bus\.emit_event\(&"dash_ended"/);
  assert.match(issues[1].message, /StudioProbe\.expose\("dash\.traveled"/);
  assert.deepEqual(interfaceIssues('old', parseContract(contract('')), { literals: new Set(), tables }), []);
});

test('통과한 유닛의 빠진 이름은 실패로, 제작 중인 유닛의 것은 남은 것으로 가른다', () => {
  const p = project();
  writeFileSync(path.join(p.units, 'dash.md'), contract('signals: [dash_started, dash_ended]\nprobes: [dash.active]\nscenes: [dash]'));
  const building = interfaceCheck(p, [{ id: 'dash', status: 'building' }]);
  assert.deepEqual([building.issues.length, building.pending.map((i) => i.name)], [0, ['dash_ended']]);
  const passed = interfaceCheck(p, [{ id: 'dash', status: 'passed' }]);
  assert.deepEqual([passed.issues.map((i) => i.name), passed.pending.length], [['dash_ended'], 0]);
  assert.deepEqual(interfaceCheck(p, [{ id: 'dash', status: 'planned' }, { id: 'gone', status: 'passed' }]), { issues: [], pending: [] });
});

test('제출은 그 유닛의 남은 이름이 있으면 IFACE 로 떨어뜨린다', () => {
  const pending = [{ unit: 'dash', kind: 'signal', name: 'dash_ended', message: 'm' }, { unit: 'shop', kind: 'probe', name: 'shop.open', message: 'm' }];
  const pass = { verdict: 'PASS', failedItems: [], items: { IFACE: { verdict: 'PASS', issues: [], pending } } };
  assert.deepEqual(submitVerdict(pass, 'dash').failedItems, ['IFACE']);
  assert.equal(submitVerdict(pass, 'dash').verdict, 'FAIL');
  assert.equal(submitVerdict(pass, 'dash').pending.length, 1);
  assert.equal(submitVerdict(pass, 'move').verdict, 'PASS');
  assert.deepEqual(submitVerdict({ verdict: 'FAIL', failedItems: ['LINT', 'IFACE'], items: { IFACE: { pending } } }, 'dash').failedItems, ['LINT', 'IFACE']);
  assert.equal(submitVerdict({ verdict: 'PASS', failedItems: [], items: {} }, 'dash').verdict, 'PASS');
});
