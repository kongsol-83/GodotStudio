import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { parseCsv, stringifyCsv } from '../tools/lib/csv.mjs';
import { KEEP_IMPORT, loadTables, parseValue, setValue, swappedValue, validateData } from '../tools/lib/datatable.mjs';

function game(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gds-data-'));
  mkdirSync(path.join(dir, 'data'));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, 'data', name), text);
    if (name.endsWith('.csv')) writeFileSync(path.join(dir, 'data', `${name}.import`), KEEP_IMPORT);
  }
  return dir;
}

test('CSV 는 BOM, 따옴표, 쉼표를 왕복한다', () => {
  const rows = [['a', 'b,c', 'say "hi"'], ['1', '', '줄']];
  const text = stringifyCsv(rows);
  assert.ok(text.startsWith('\ufeff'));
  assert.deepEqual(parseCsv(text).map((r) => [...r]), rows);
});

test('parseValue 는 타입과 범위를 본다', () => {
  assert.equal(parseValue('3', { type: 'int', min: '0', max: '5' }).value, 3);
  assert.equal(parseValue('9', { type: 'int', min: '0', max: '5' }).ok, false);
  assert.equal(parseValue('2026-03-01', { type: 'float' }).ok, false);
  assert.equal(parseValue('#ff00aa', { type: 'color' }).ok, true);
  assert.equal(parseValue('yes', { type: 'bool' }).ok, false);
});

const VALUES = 'key,value,type,min,max,step,desc\nplayer.speed,360,float,50,1200,10,속도\nplayer.lives,3,int,1,9,1,목숨\n';

test('setValue 는 값을 바꾸고 범위 밖은 거부하며 이력을 남긴다', () => {
  const dir = game({ 'p.csv': VALUES });
  const log = path.join(dir, 'log.csv');
  assert.equal(setValue(path.join(dir, 'data'), 'player.speed', '9999', { logFile: log }).ok, false);
  const r = setValue(path.join(dir, 'data'), 'player.speed', '503', { logFile: log });
  assert.equal(r.ok, true);
  assert.equal(r.value, '500');
  assert.equal(loadTables(path.join(dir, 'data')).values.get('player.speed').value, '500');
  assert.match(readFileSync(log, 'utf8'), /player\.speed,360,500/);
});

test('swappedValue 는 범위 안에서 다른 값을 고른다', () => {
  const { values } = loadTables(path.join(game({ 'p.csv': VALUES }), 'data'));
  for (const key of ['player.speed', 'player.lives']) {
    const v = values.get(key);
    const next = Number(swappedValue(v));
    assert.notEqual(next, Number(v.value));
    assert.ok(next >= Number(v.min) && next <= Number(v.max));
  }
});

test('validateData 는 중복 키, keep 임포트 누락, 참조, 코드가 부르는 키를 잡는다', () => {
  const dir = game({
    'a.csv': VALUES,
    'b.csv': 'key,value,type,min,max,step,desc\nplayer.speed,1,float,0,2,1,중복\n',
    'enemies.csv': 'id,art\nbat,missing_art\n',
    'enemies.schema.csv': 'column,type,min,max,ref,required,desc\nid,string,,,,true,\nart,string,,,assets.id,true,\n',
    'assets.csv': 'id,path\nhero,res://hero.png\n',
    'assets.schema.csv': 'column,type,min,max,ref,required,desc\nid,string,,,,true,\npath,path,,,,true,\n',
  });
  writeFileSync(path.join(dir, 'data', 'loose.csv'), 'id\nx\n');
  const { issues } = validateData(dir, { refs: [{ kind: 'value', key: 'player.jump', file: 'x.gd', line: 3 }] });
  const text = issues.map((i) => i.message).join('\n');
  assert.match(text, /player\.speed 가 .*에도 있습니다/);
  assert.match(text, /loose\.csv\.import/);
  assert.match(text, /assets\.id 에 missing_art 가 없습니다/);
  assert.match(text, /파일이 없습니다\(res:\/\/hero\.png\)/);
  assert.match(text, /player\.jump 가 데이터에 없습니다/);
});
