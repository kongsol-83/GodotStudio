import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { BOM, parseCsv, stringifyCsv } from './csv.mjs';

export const VALUE_HEADER = ['key', 'value', 'type', 'min', 'max', 'step', 'desc'];
export const SCHEMA_HEADER = ['column', 'type', 'min', 'max', 'ref', 'required', 'desc'];
export const TYPES = new Set(['int', 'float', 'bool', 'string', 'color', 'path', 'id']);
export const KEEP_IMPORT = '[remap]\n\nimporter="keep"\n';

const ENUM_WHITELISTS = {
  'upgrades.effect': new Set(['exp_mult', 'eye', 'helper', 'pole_extend', 'pouch', 'shelf', 'speed']),
  'acts.mood': new Set(['bored', 'happy', 'idle', 'react', 'sleepy']),
  'acts.look': new Set([
    'back_turn', 'bounce', 'dawdle', 'doze', 'flutter', 'hop', 'lookout',
    'nap_deep', 'one_eye', 'peck', 'preen', 'rummage', 'stomp', 'strut', 'yawn',
  ]),
  'odd_events.effect_a': new Set([
    'bond_big', 'bond_small', 'cat_embarrassed_deal', 'coin_big', 'coin_med', 'coin_small',
    'down_reverse_buy', 'free_bluff_charm', 'glitch_coin_jackpot', 'heat_cool',
    'patience_charm', 'purse_overcharge', 'rare_gift', 'regard_burst', 'speed_burst',
    'surge_accel', 'vip_accel', 'xp_boost',
  ]),
  'odd_events.effect_b': new Set([
    'bond_big', 'bond_small', 'cat_embarrassed_deal', 'coin_big', 'coin_med', 'coin_small',
    'down_reverse_buy', 'free_bluff_charm', 'glitch_coin_jackpot', 'heat_cool',
    'patience_charm', 'purse_overcharge', 'rare_gift', 'regard_burst', 'speed_burst',
    'surge_accel', 'vip_accel', 'xp_boost',
  ]),
  'odd_events.effect_idle': new Set(['bond_small', 'coin_small', 'regard_burst']),
  'world_infra.fx_kind': new Set([
    'bio_spore', 'chime_pulse', 'festoon', 'lamp', 'neon_scroll',
    'radar_sweep', 'radio_wave', 'signal_steam',
  ]),
};

const COLOR = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const NAMED_COLOR = /^[a-z_]+$/i;

export function parseValue(raw, meta = {}) {
  const type = meta.type || 'string';
  const s = String(raw ?? '').trim();
  let value = s;
  if (type === 'int') {
    if (!/^[+-]?\d+$/.test(s)) return { ok: false, error: `정수가 아닙니다(${s})` };
    value = Number(s);
  } else if (type === 'float') {
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return { ok: false, error: `숫자가 아닙니다(${s})` };
    value = Number(s);
  } else if (type === 'bool') {
    if (!['true', 'false', '1', '0'].includes(s.toLowerCase())) return { ok: false, error: `true/false 가 아닙니다(${s})` };
    value = ['true', '1'].includes(s.toLowerCase());
  } else if (type === 'color') {
    if (!COLOR.test(s) && !NAMED_COLOR.test(s)) return { ok: false, error: `색 형식이 아닙니다(${s})` };
  }
  if (type === 'int' || type === 'float') {
    if (meta.min !== undefined && meta.min !== '' && value < Number(meta.min)) return { ok: false, error: `${s} 이 최소 ${meta.min} 보다 작습니다` };
    if (meta.max !== undefined && meta.max !== '' && value > Number(meta.max)) return { ok: false, error: `${s} 이 최대 ${meta.max} 보다 큽니다` };
  }
  return { ok: true, value };
}

export function listCsv(dataDir) {
  if (!existsSync(dataDir)) return [];
  return readdirSync(dataDir).filter((f) => f.endsWith('.csv')).sort();
}

function readRows(file) {
  return parseCsv(readFileSync(file, 'utf8'));
}

export function loadTables(dataDir) {
  const tables = {};
  const values = new Map();
  for (const f of listCsv(dataDir)) {
    if (f.endsWith('.schema.csv')) continue;
    const name = f.slice(0, -4);
    const file = path.join(dataDir, f);
    const rows = readRows(file);
    const header = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
    if (header.slice(0, 3).join() === VALUE_HEADER.slice(0, 3).join()) {
      const keys = [];
      for (const r of rows.slice(1)) {
        const cells = Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]));
        if (!cells.key) continue;
        keys.push(cells.key);
        if (!values.has(cells.key)) values.set(cells.key, { ...cells, table: name, line: r.line });
        else values.get(cells.key).duplicate = { table: name, line: r.line };
      }
      tables[name] = { kind: 'values', file, header, keys };
    } else {
      const schemaFile = path.join(dataDir, `${name}.schema.csv`);
      const schema = {};
      let schemaHeader = null;
      if (existsSync(schemaFile)) {
        const sRows = readRows(schemaFile);
        schemaHeader = (sRows[0] ?? []).map((c) => c.trim().toLowerCase());
        const idx = Object.fromEntries(schemaHeader.map((h, i) => [h, i]));
        const cell = (r, key) => (idx[key] !== undefined ? (r[idx[key]] ?? '').trim() : '');
        for (const r of sRows.slice(1)) {
          const column = cell(r, 'column');
          if (column) {
            schema[column] = {
              type: cell(r, 'type') || 'string',
              min: cell(r, 'min'),
              max: cell(r, 'max'),
              ref: cell(r, 'ref'),
              required: cell(r, 'required') === 'true',
              desc: cell(r, 'desc'),
            };
          }
        }
      }
      const items = rows.slice(1).map((r) => Object.assign(Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()])), { _line: r.line }));
      tables[name] = { kind: 'rows', file, header, rows: items, schema, hasSchema: existsSync(schemaFile), schemaFile, schemaHeader };
    }
  }
  return { tables, values };
}

export function validateData(gameDir, { refs = [] } = {}) {
  const dataDir = path.join(gameDir, 'data');
  const issues = [];
  const add = (file, line, message) => issues.push({ file: path.relative(gameDir, file).split(path.sep).join('/'), line, message });
  for (const f of listCsv(dataDir)) {
    const imp = path.join(dataDir, `${f}.import`);
    if (!existsSync(imp) || !/importer="keep"/.test(readFileSync(imp, 'utf8'))) {
      add(path.join(dataDir, f), 0, `${f}.import 에 importer="keep" 이 없습니다. Godot 가 번역 파일로 가져갑니다(npm run data -- <slug> fix-imports)`);
    }
  }
  const { tables, values } = loadTables(dataDir);
  for (const [key, v] of values) {
    const file = tables[v.table].file;
    if (v.duplicate) add(file, v.line, `키 ${key} 가 ${v.duplicate.table}.csv ${v.duplicate.line}행에도 있습니다`);
    if (!TYPES.has(v.type)) add(file, v.line, `${key}: 알 수 없는 타입 ${v.type}`);
    const r = parseValue(v.value, v);
    if (!r.ok) add(file, v.line, `${key}: ${r.error}`);
    if ((v.type === 'int' || v.type === 'float') && (v.min === '' || v.max === '')) add(file, v.line, `${key}: 숫자 값에는 min, max 를 적습니다(튜닝 패널 범위)`);
  }
  for (const [name, t] of Object.entries(tables)) {
    if (t.kind !== 'rows') continue;
    if (!t.header.includes('id')) {
      add(t.file, 1, `${name}.csv 의 첫 행에 id 열이 없습니다(값 표라면 ${VALUE_HEADER.join(',')})`);
      continue;
    }
    if (!t.hasSchema) add(t.file, 1, `${name}.schema.csv 가 없습니다`);
    else if (t.schemaHeader && SCHEMA_HEADER.some((h, i) => t.schemaHeader[i] !== h)) {
      add(t.schemaFile, 1, `${name}.schema.csv 헤더가 표준(${SCHEMA_HEADER.join(',')})과 다릅니다(${t.schemaHeader.join(',')})`);
    }
    const seen = new Set();
    for (const row of t.rows) {
      if (!row.id) {
        add(t.file, row._line, 'id 가 비어 있습니다');
        continue;
      }
      if (seen.has(row.id)) add(t.file, row._line, `id ${row.id} 가 중복입니다`);
      seen.add(row.id);
      for (const [col, meta] of Object.entries(t.schema)) {
        const raw = row[col] ?? '';
        if (meta.required && raw === '') {
          add(t.file, row._line, `${row.id}.${col} 가 비어 있습니다`);
          continue;
        }
        if (raw === '') continue;
        const r = parseValue(raw, meta);
        if (!r.ok) add(t.file, row._line, `${row.id}.${col}: ${r.error}`);
        if (meta.type === 'path') {
          if (!raw.startsWith('res://')) add(t.file, row._line, `${row.id}.${col}: res:// 경로가 아닙니다`);
          else if (!existsSync(path.join(gameDir, raw.slice(6)))) add(t.file, row._line, `${row.id}.${col}: 파일이 없습니다(${raw})`);
        }
        if (meta.ref) {
          const [refTable, refCol = 'id'] = meta.ref.split('.');
          const target = tables[refTable];
          const ok = target?.kind === 'rows' ? target.rows.some((x) => x[refCol] === raw) : target?.kind === 'values' ? values.has(raw) : false;
          if (!ok) add(t.file, row._line, `${row.id}.${col}: ${meta.ref} 에 ${raw} 가 없습니다`);
        }
        const enumKey = `${name}.${col}`;
        if (ENUM_WHITELISTS[enumKey] && !ENUM_WHITELISTS[enumKey].has(raw)) {
          add(t.file, row._line, `${row.id}.${col}: 허용되지 않은 enum 값(${raw})`);
        }
      }
      if (name === 'sounds' && row.variants) {
        for (const v of row.variants.split('|').map((s) => s.trim()).filter(Boolean)) {
          if (!tables.assets?.rows.some((x) => x.id === v)) {
            add(t.file, row._line, `${row.id}.variants: assets.id 에 ${v} 가 없습니다`);
          }
        }
      }
    }
  }
  const countFmtSpecs = (str) => {
    if (!str) return 0;
    const stripped = String(str).replace(/%%/g, '');
    const m = stripped.match(/%[+\-0 #]*(?:\d+)?(?:\.\d+)?[sdfox]/g);
    return m ? m.length : 0;
  };
  for (const ref of refs) {
    const ok =
      ref.kind === 'value' ? values.has(ref.key)
      : ref.kind === 'text' ? tables.strings?.rows.some((r) => r.id === ref.key)
      : ref.kind === 'asset' ? tables.assets?.rows.some((r) => r.id === ref.key)
      : ref.kind === 'scene' ? tables.scenes?.rows.some((r) => r.id === ref.key)
      : ref.kind === 'row' ? tables[ref.table]?.rows?.some((r) => r.id === ref.key)
      : true;
    if (!ok) {
      issues.push({ file: ref.file, line: ref.line, message: `코드가 부르는 ${ref.kind} ${ref.table ? ref.table + '/' : ''}${ref.key} 가 데이터에 없습니다` });
    } else if (ref.kind === 'text' && ref.argCount !== undefined) {
      const row = tables.strings?.rows.find((r) => r.id === ref.key);
      if (row) {
        const expected = countFmtSpecs(row.ko ?? row.text ?? '');
        if (expected !== ref.argCount) {
          issues.push({ file: ref.file, line: ref.line, message: `strings/${ref.key} 포맷 인자 불일치(기대 ${expected}개, 호출 ${ref.argCount}개)` });
        }
      }
    }
  }
  return { issues, tables, values };
}

const REF_PATTERNS = [
  { kind: 'value', re: /StudioData\.(?:value|num|integer|flag|color|get_string|meta)\(\s*"([^"]+)"/g },
  { kind: 'text', re: /(?:StudioData|PetName)\.text\(\s*"([^"]+)"(?:\s*,\s*\[([^\]]*)\])?/g },
  { kind: 'asset', re: /StudioData\.asset(?:_path)?\(\s*"([^"]+)"/g },
  { kind: 'scene', re: /StudioData\.(?:scene|preload_scene)\(\s*"([^"]+)"/g },
  { kind: 'row', re: /StudioData\.row\(\s*"([^"]+)"\s*,\s*"([^"]+)"/g },
];

function countTopLevelItems(raw) {
  const s = raw.trim();
  if (!s) return 0;
  let depth = 0;
  let inStr = null;
  let count = 1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") inStr = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth--;
    else if (ch === ',' && depth === 0) count++;
  }
  if (depth !== 0 || inStr) return undefined;
  return count;
}

export function codeRefs(gameDir, files) {
  const refs = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (line.trim().startsWith('#')) return;
      for (const { kind, re } of REF_PATTERNS) {
        for (const m of line.matchAll(re)) {
          const rel = path.relative(gameDir, file).split(path.sep).join('/');
          if (kind === 'row') refs.push({ kind, table: m[1], key: m[2], file: rel, line: i + 1 });
          else if (kind === 'text' && m[2] !== undefined) {
            const argCount = countTopLevelItems(m[2]);
            refs.push({ kind, key: m[1], file: rel, line: i + 1, ...(argCount !== undefined ? { argCount } : {}) });
          } else refs.push({ kind, key: m[1], file: rel, line: i + 1 });
        }
      }
    });
  }
  return refs;
}

export function setValue(dataDir, key, rawValue, { source = 'tune', logFile } = {}) {
  const { tables, values } = loadTables(dataDir);
  const v = values.get(key);
  if (!v) return { ok: false, error: `키가 없습니다: ${key}` };
  let raw = String(rawValue).trim();
  if (v.type === 'float' && v.step) {
    const step = Number(v.step);
    const decimals = (v.step.split('.')[1] ?? '').length;
    raw = (Math.round(Number(raw) / step) * step).toFixed(decimals);
  }
  const r = parseValue(raw, v);
  if (!r.ok) return { ok: false, error: `${key}: ${r.error}` };
  const file = tables[v.table].file;
  const rows = readRows(file);
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const k = header.indexOf('key');
  const col = header.indexOf('value');
  const old = v.value;
  for (const row of rows.slice(1)) if ((row[k] ?? '').trim() === key) row[col] = raw;
  try {
    writeFileSync(file, stringifyCsv(rows));
  } catch (e) {
    return { ok: false, error: `${path.basename(file)} 에 쓸 수 없습니다(다른 프로그램이 열고 있을 수 있습니다): ${e.code ?? e.message}` };
  }
  if (logFile) appendTuningLog(logFile, key, old, raw, source);
  return { ok: true, key, old, value: raw, table: v.table };
}

export function appendTuningLog(logFile, key, old, value, source) {
  mkdirSync(path.dirname(logFile), { recursive: true });
  if (!existsSync(logFile)) writeFileSync(logFile, BOM + 'time,key,old,new,source\n');
  const time = new Date().toISOString().slice(0, 19);
  appendFileSync(logFile, stringifyCsv([[time, key, old, value, source]]).slice(1));
}

export function swappedValue(v) {
  const num = Number(v.value);
  const min = v.min === '' ? num - Math.abs(num || 1) : Number(v.min);
  const max = v.max === '' ? num + Math.abs(num || 1) : Number(v.max);
  const step = v.step ? Number(v.step) : v.type === 'int' ? 1 : 0;
  let next = num + (max - num) / 2;
  if (max - num < (num - min) / 2) next = num - (num - min) / 2;
  if (v.type === 'int') next = Math.round(next);
  if (step) next = Math.round(next / step) * step;
  if (next === num) next = v.type === 'int' ? num + (num < max ? 1 : -1) : num + (num < max ? step || (max - num) / 4 : -(step || (num - min) / 4));
  const decimals = v.type === 'float' ? Math.max((v.step?.split('.')[1] ?? '').length, 2) : 0;
  return v.type === 'int' ? String(next) : next.toFixed(decimals);
}

export function writeKeepImports(dataDir) {
  const written = [];
  for (const f of listCsv(dataDir)) {
    const imp = path.join(dataDir, `${f}.import`);
    if (existsSync(imp) && /importer="keep"/.test(readFileSync(imp, 'utf8'))) continue;
    writeFileSync(imp, KEEP_IMPORT);
    written.push(`${f}.import`);
  }
  return written;
}
