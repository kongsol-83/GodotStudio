#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, isMain, log, main } from './lib/cli.mjs';
import { stringifyCsv } from './lib/csv.mjs';
import { codeRefs, loadTables, setValue, validateData, VALUE_HEADER, writeKeepImports } from './lib/datatable.mjs';
import { gdFiles } from './lib/lint.mjs';
import { requireProject } from './lib/project.mjs';

export function validateProject(p) {
  return validateData(p.game, { refs: codeRefs(p.game, gdFiles(p.game)) });
}

async function validate([slug]) {
  const p = requireProject(slug);
  const { issues, tables, values } = validateProject(p);
  for (const i of issues) log(`${i.file}:${i.line} ${i.message}`);
  emit({ ok: issues.length === 0, tables: Object.keys(tables).length, values: values.size, issues });
  return issues.length ? 1 : 0;
}

async function get([slug, key]) {
  const p = requireProject(slug);
  const { values } = loadTables(p.data);
  const v = values.get(key);
  if (!v) fail(`키가 없습니다: ${key}`);
  emit(v);
}

async function list([slug, table]) {
  const p = requireProject(slug);
  const { tables, values } = loadTables(p.data);
  if (!table) return emit(Object.fromEntries(Object.entries(tables).map(([n, t]) => [n, t.kind === 'values' ? t.keys : t.rows.map((r) => r.id)])));
  const t = tables[table];
  if (!t) fail(`표가 없습니다: ${table}`);
  emit(t.kind === 'values' ? t.keys.map((k) => values.get(k)) : t.rows);
}

export function affectedUnits(p, keys) {
  if (!existsSync(p.units)) return [];
  const out = [];
  for (const f of readdirSync(p.units).filter((x) => x.endsWith('.md'))) {
    const text = readFileSync(path.join(p.units, f), 'utf8');
    if (keys.some((k) => text.includes(k))) out.push(f.slice(0, -3));
  }
  return out;
}

async function set([slug, key, value], flags) {
  if (value === undefined) fail('사용법: npm run data -- set <slug> <key> <value>   # 으로 시작하는 값은 "#ff0000" 처럼 큰따옴표로 감싸세요. 감싸지 않으면 PowerShell 이 주석으로 읽어 값이 빠집니다');
  const p = requireProject(slug);
  const r = setValue(p.data, key, value, { source: flags.source ?? 'tune', logFile: p.tuningLog });
  if (!r.ok) fail(r.error);
  const { issues } = validateProject(p);
  emit({ ...r, affectedUnits: affectedUnits(p, [key]), issues });
  return issues.length ? 1 : 0;
}

async function newTable([slug, name], flags) {
  const p = requireProject(slug);
  if (!/^[a-z][a-z0-9_]*$/.test(name ?? '')) fail('표 이름은 소문자, 숫자, _ 만 씁니다');
  const file = path.join(p.data, `${name}.csv`);
  if (existsSync(file)) fail(`이미 있습니다: data/${name}.csv`);
  if ((flags.kind ?? 'values') === 'values') {
    writeFileSync(file, stringifyCsv([VALUE_HEADER]));
  } else {
    const cols = String(flags.columns ?? 'id').split(',').map((c) => c.trim()).filter(Boolean);
    if (cols[0] !== 'id') cols.unshift('id');
    writeFileSync(file, stringifyCsv([cols]));
    writeFileSync(
      path.join(p.data, `${name}.schema.csv`),
      stringifyCsv([['column', 'type', 'min', 'max', 'ref', 'required', 'desc'], ...cols.map((c) => [c, 'string', '', '', '', c === 'id' ? 'true' : 'false', ''])]),
    );
  }
  emit({ created: path.relative(p.root, file), imports: writeKeepImports(p.data) });
}

async function fixImports([slug]) {
  const p = requireProject(slug);
  emit({ written: writeKeepImports(p.data) });
}

if (isMain(import.meta.url)) {
  await main(
    { validate, get, list, set, 'new-table': newTable, 'fix-imports': fixImports, affected: async ([slug, ...keys]) => emit(affectedUnits(requireProject(slug), keys)) },
    `사용법: npm run data -- <명령> <slug> ...
  validate <slug>                   스키마, 범위, 참조, keep 임포트, 코드가 부르는 키 검사
  list <slug> [표]                  표 목록 또는 표 내용
  get <slug> <key>                  값 하나
  set <slug> <key> <value>          값 변경(튠 레인). 검증하고 튜닝 이력에 남긴다
  affected <slug> <key...>          키를 조정값으로 선언한 유닛
  new-table <slug> <이름> [--kind values|rows] [--columns a,b]
  fix-imports <slug>                모든 CSV 에 keep 임포트 설정`,
  );
}
