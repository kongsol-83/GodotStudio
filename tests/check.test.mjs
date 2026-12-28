import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  computeImportHash,
  needsImport,
  parseTestOutput,
  parseUnifiedRunnerOutput,
  recordImportSuccess,
} from '../tools/lib/check.mjs';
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

test('parseUnifiedRunnerOutput 은 STUDIO_PARSE_DONE 실패 카운트, 공백 경로, 엔진 전용 실패 시 TESTS 오귀속 방지를 검증한다', () => {
  const okOut = [
    'STUDIO_PARSE_DONE 42 0',
    'STUDIO_BOOT_DONE 6 1',
    'STUDIO_TEST_PASS res://tests/test_a.gd::test_ok',
    'STUDIO_TEST_SUMMARY {"files":1,"passed":1,"failed":0,"duration_ms":350,"results":[]}',
  ].join('\n');
  const ok = parseUnifiedRunnerOutput(okOut, 0, { parseRequested: true, bootRequested: true });
  assert.equal(ok.parse.length, 0);
  assert.equal(ok.boot.code, 0);
  assert.equal(ok.tests.verdict, 'PASS');
  assert.equal(ok.tests.durationMs, 350);

  // 공백 경로 보존 + STUDIO_PARSE_DONE 실패 카운트 단독 감지
  const spaceFail = 'STUDIO_PARSE_FAIL res://units/a b.gd\nSTUDIO_PARSE_DONE 42 1\nSTUDIO_BOOT_DONE 6 1\nSTUDIO_TEST_SUMMARY {"files":1,"passed":1,"failed":0,"results":[]}\n';
  const sf = parseUnifiedRunnerOutput(spaceFail, 1, { parseRequested: true, bootRequested: true });
  assert.equal(sf.parse.length, 1);
  assert.equal(sf.parse[0].script, 'res://units/a b.gd');

  const countOnlyFail = 'STUDIO_PARSE_DONE 42 1\nSTUDIO_BOOT_DONE 6 1\nSTUDIO_TEST_SUMMARY {"files":1,"passed":1,"failed":0,"results":[]}\n';
  const cf = parseUnifiedRunnerOutput(countOnlyFail, 1, { parseRequested: true, bootRequested: true });
  assert.ok(cf.parse.length > 0, 'STUDIO_PARSE_DONE non-zero failed count triggers parse failure');

  // 부팅 전용 실패(테스트 5/5 통과, errors=[]) 시 TESTS 를 오귀속 FAIL 하지 않는다
  const bootOnlyFail = 'STUDIO_PARSE_DONE 42 0\nSTUDIO_BOOT_DONE 0 0\nSTUDIO_TEST_SUMMARY {"files":1,"passed":5,"failed":0,"results":[]}\n';
  const bf = parseUnifiedRunnerOutput(bootOnlyFail, 1, { parseRequested: true, bootRequested: true });
  assert.notEqual(bf.boot.code, 0);
  assert.equal(bf.tests.verdict, 'PASS');
});

test('computeImportHash / needsImport 는 addons/.gdextension, .uid, tests/ class_name, 24줄 이후 헤더, @icon/@abstract, 사후 스탬프를 모두 추적한다', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-imp-'));
  const game = path.join(root, 'game');
  const studio = path.join(root, '.studio');
  mkdirSync(path.join(game, 'units', 'hero'), { recursive: true });
  mkdirSync(path.join(game, 'tests'), { recursive: true });
  mkdirSync(path.join(game, 'addons', 'ext'), { recursive: true });
  mkdirSync(path.join(game, 'addons', 'plugin'), { recursive: true });
  mkdirSync(path.join(game, '.godot', 'imported'), { recursive: true });
  mkdirSync(studio, { recursive: true });

  const projPath = path.join(game, 'project.godot');
  writeFileSync(projPath, 'config_version=5\nval=100\n');
  writeFileSync(path.join(game, '.godot', 'global_script_class_cache.cfg'), 'list=[]\n');
  const uidCache = path.join(game, '.godot', 'uid_cache.bin');
  writeFileSync(uidCache, 'uid');
  const extList = path.join(game, '.godot', 'extension_list.cfg');
  writeFileSync(extList, 'res://addons/ext/sample.gdextension\n');

  const extPath = path.join(game, 'addons', 'ext', 'sample.gdextension');
  writeFileSync(extPath, '[configuration]\nentry_symbol="init"\n');
  const addonGd = path.join(game, 'addons', 'plugin', 'foo.gd');
  writeFileSync(addonGd, 'class_name FooPlugin\nextends Node\nfunc run(): pass\n');
  const heroPath = path.join(game, 'units', 'hero', 'hero.gd');
  writeFileSync(heroPath, 'class_name Hero\nextends Node\nfunc tick(): pass\n');
  const heroUid = path.join(game, 'units', 'hero', 'hero.gd.uid');
  writeFileSync(heroUid, 'uid://hero1\n');
  const testPath = path.join(game, 'tests', 'test_a.gd');
  writeFileSync(testPath, 'extends RefCounted\nfunc test_ok(t): pass\n');

  const p = { game, studio };
  assert.equal(needsImport(p).needed, true, '스탬프 없으면 임포트 필요');
  recordImportSuccess(p);
  assert.equal(needsImport(p).needed, false, '스탬프 일치 시 임포트 스킵');
  assert.equal(needsImport(p, { forceImport: true }).needed, true, 'forceImport 강제 임포트');

  // 1) 함수 본문만 수정 -> 스킵 유지
  writeFileSync(heroPath, 'class_name Hero\nextends Node\nfunc tick(): return 42\n');
  assert.equal(needsImport(p).needed, false, '본문 수정은 임포트 스킵 유지');

  // 2) addons/.gdextension 및 addons .gd class_name 변경 감지
  writeFileSync(extPath, '[configuration]\nentry_symbol="init_v2"\n');
  assert.equal(needsImport(p).needed, true, 'addons/.gdextension 변경 감지');
  recordImportSuccess(p);
  writeFileSync(addonGd, 'class_name FooPluginV2\nextends Node\nfunc run(): pass\n');
  assert.equal(needsImport(p).needed, true, 'addons .gd class_name 변경 감지');
  recordImportSuccess(p);

  // 3) .godot/extension_list.cfg 및 .godot/uid_cache.bin 누락 감지
  rmSync(extList);
  assert.equal(needsImport(p).needed, true, 'extension_list.cfg 누락 감지');
  writeFileSync(extList, 'res://addons/ext/sample.gdextension\n');
  rmSync(uidCache);
  assert.equal(needsImport(p).needed, true, 'uid_cache.bin 누락 감지');
  writeFileSync(uidCache, 'uid');
  assert.equal(needsImport(p).needed, false);

  // 4) .uid 내용 변경 감지
  writeFileSync(heroUid, 'uid://hero2\n');
  assert.equal(needsImport(p).needed, true, '.uid 변경 감지');
  recordImportSuccess(p);

  // 5) tests/ 내 class_name 추가 + 30줄 주석 뒤 class_name + @icon/@abstract 감지
  writeFileSync(testPath, 'class_name HelperA\nextends RefCounted\nfunc test_ok(t): pass\n');
  assert.equal(needsImport(p).needed, true, 'tests/ class_name 변경 감지');
  recordImportSuccess(p);
  const longComments = Array.from({ length: 30 }, (_, i) => `# comment ${i}`).join('\n');
  writeFileSync(heroPath, `${longComments}\n@icon("res://a.png")\n@abstract\nclass_name HeroDeep\nextends Node\nfunc tick(): pass\n`);
  assert.equal(needsImport(p).needed, true, '24줄 초과 헤더 및 @icon/@abstract 감지');
  recordImportSuccess(p);

  // 6) project.godot 동일 ms·동일 바이트 길이 수정(100 -> 200) 감지
  const fixedTime = new Date(1700000000000);
  utimesSync(projPath, fixedTime, fixedTime);
  recordImportSuccess(p);
  writeFileSync(projPath, 'config_version=5\nval=200\n');
  utimesSync(projPath, fixedTime, fixedTime);
  assert.equal(needsImport(p).needed, true, '동일 ms·동일 크기 project.godot 변경 감지');

  // 7) --import 중 생성된 .import 사이드카를 사후 해시에 기록해 다음 호출 스킵 보장
  writeFileSync(path.join(game, 'units', 'hero', 'sprite.png'), Buffer.from([137, 80, 78, 71]));
  assert.equal(needsImport(p).needed, true, '신규 에셋 감지');
  // Godot --import 가 사이드카를 생성한 상황을 모사 후 recordImportSuccess 호출
  writeFileSync(path.join(game, 'units', 'hero', 'sprite.png.import'), '[remap]\nimporter="texture"\n');
  recordImportSuccess(p);
  assert.equal(needsImport(p).needed, false, '사후 스탬프 저장 후 즉시 캐시 적중(이중 임포트 0건)');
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
