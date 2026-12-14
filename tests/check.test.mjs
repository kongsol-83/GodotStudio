import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { parseTestOutput } from '../tools/lib/check.mjs';
import { checkSceneRefs, gdFiles } from '../tools/lib/lint.mjs';

test('parseTestOutput 은 통과/실패 요약과 엔진 오류를 구분한다', () => {
  const pass = parseTestOutput('STUDIO_TEST_PASS res://tests/test_a.gd::test_ok\nSTUDIO_TEST_SUMMARY {"files":1,"passed":1,"failed":0,"results":[]}\n', 0);
  assert.equal(pass.verdict, 'PASS');
  assert.equal(pass.passed, 1);

  const fail = parseTestOutput('STUDIO_TEST_FAIL res://tests/test_a.gd::test_bad :: boom\nSTUDIO_TEST_SUMMARY {"files":1,"passed":0,"failed":1,"results":[]}\n', 1);
  assert.equal(fail.verdict, 'FAIL');
  assert.equal(fail.failed, 1);

  const missing = parseTestOutput('unexpected crash', 1);
  assert.equal(missing.verdict, 'FAIL');
});

test('checkSceneRefs 는 깨진 res:// 참조를 잡고, lint 는 tests/ 폴더를 제외한다', () => {
  const game = mkdtempSync(path.join(tmpdir(), 'gds-scene-'));
  mkdirSync(path.join(game, 'units', 'hero'), { recursive: true });
  mkdirSync(path.join(game, 'tests'), { recursive: true });
  writeFileSync(path.join(game, 'units', 'hero', 'hero.gd'), 'extends Node\n');
  writeFileSync(path.join(game, 'tests', 'test_hero.gd'), 'extends RefCounted\nvar x := 999\n');
  writeFileSync(
    path.join(game, 'units', 'hero', 'hero.tscn'),
    '[gd_scene format=3]\n[ext_resource type="Script" path="res://units/hero/hero.gd" id="1"]\n[ext_resource type="Texture2D" path="res://assets/missing.png" id="2"]\n',
  );

  const refs = checkSceneRefs(game);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].rule, 'broken-res-ref');
  assert.ok(refs[0].message.includes('res://assets/missing.png'));

  const gds = gdFiles(game).map((f) => path.basename(f));
  assert.deepEqual(gds, ['hero.gd']);
});
