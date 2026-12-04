import assert from 'node:assert/strict';
import { test } from 'node:test';

import { lintGd, lintScene, splitLine } from '../tools/lib/lint.mjs';

const rules = (text) => lintGd(text).map((i) => i.rule);

test('splitLine 은 문자열과 주석을 코드에서 떼어 낸다', () => {
  const r = splitLine('var a := "x # y" # 주석 300');
  assert.deepEqual(r.strings, ['x # y']);
  assert.equal(r.comment.trim(), '주석 300');
  assert.ok(!r.code.includes('300'));
});

test('매직 넘버를 잡고 구조적 숫자는 넘긴다', () => {
  assert.deepEqual(rules('\tposition.x += 300 * delta'), ['magic-number']);
  assert.deepEqual(rules('\tvar half := size / 2.0'), []);
  assert.deepEqual(rules('\tfor i in range(0, 1):'), []);
});

test('studio:allow 는 이유가 있어야 통과한다', () => {
  assert.deepEqual(rules('\tvar layer := 7 # studio:allow magic-number 물리 레이어 비트'), []);
  assert.deepEqual(rules('\tvar layer := 7 # studio:allow magic-number'), ['magic-number']);
});

test('경로, 화면 문구, 숫자 export, 깊은 노드 경로를 잡는다', () => {
  assert.ok(rules('\tvar t = load("res://a.png")').includes('res-path'));
  assert.ok(rules('\tvar f = "C:/Users/x/a.png"').includes('abs-path'));
  assert.ok(rules('\tlabel.text = "점수"').includes('ui-text'));
  assert.ok(rules('\tlabel.text = "Score"').includes('ui-text'));
  assert.deepEqual(rules('\tlabel.text = StudioData.text("hud.score")'), []);
  assert.ok(rules('@export var speed: float').includes('export-number'));
  assert.deepEqual(rules('@export var speed_key: String'), []);
  assert.ok(rules('\tvar n = $"../Player"').includes('node-path'));
  assert.ok(rules('\tvar n = $A/B/C').includes('node-path'));
  assert.deepEqual(rules('\tvar n = %Player'), []);
});

test('씬의 문구, UI 값, 게임플레이 수치를 잡는다', () => {
  const issues = lintScene(['[node name="L" type="Label" parent="."]', 'text = "게임 오버"', 'theme_override_font_sizes/font_size = 48', '[node name="T" type="Timer" parent="."]', 'wait_time = 0.8', 'position = Vector2(10, 20)'].join('\n'));
  assert.deepEqual(issues.map((i) => i.rule), ['ui-text', 'ui-token', 'scene-number']);
});
