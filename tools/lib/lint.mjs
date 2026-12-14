import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['.godot', 'addons', 'core', 'tests', '.import']);
const ALLOWED_NUMBERS = new Set(['0', '1', '2', '3', '-1', '0.0', '1.0', '2.0', '0.5', '-1.0']);
const UI_PROPS = /\.(text|tooltip_text|placeholder_text|title)\s*=\s*"[^"]/;
const HANGUL = /[\u3131-\uD79D]/;
const SCENE_NUMBER_PROPS = /^(wait_time|mass|gravity_scale|linear_damp|angular_damp|speed_scale|amount|lifetime|initial_velocity_min|initial_velocity_max|explosiveness)\s*=/;
const SCENE_UI_TOKENS = /^theme_override_(colors|font_sizes|constants|fonts)\//;

function walk(dir, exts, out = [], root = dir) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (SKIP_DIRS.has(name) && path.dirname(full) === root) continue;
      if (name === '.godot') continue;
      walk(full, exts, out, root);
    } else if (exts.some((e) => name.endsWith(e))) out.push(full);
  }
  return out;
}

export function gdFiles(gameDir) {
  return walk(gameDir, ['.gd']);
}

export function sceneFiles(gameDir) {
  return walk(gameDir, ['.tscn', '.tres']);
}

export function splitLine(line) {
  let code = '';
  const strings = [];
  let comment = '';
  let quote = null;
  let current = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') {
        current += ch + (line[i + 1] ?? '');
        i++;
        continue;
      }
      if (ch === quote) {
        strings.push(current);
        code += '""';
        quote = null;
        current = '';
      } else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#') {
      comment = line.slice(i + 1);
      break;
    }
    code += ch;
  }
  return { code, strings, comment };
}

function allowed(comment, rule) {
  const m = comment.match(/studio:allow\s+([\w,-]+)\s+\S/);
  return Boolean(m && m[1].split(',').includes(rule));
}

export function lintGd(text, file = '') {
  const issues = [];
  const add = (line, rule, message) => issues.push({ file, line, rule, message });
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const n = idx + 1;
    const { code, strings, comment } = splitLine(raw);
    const trimmed = code.trim();
    if (trimmed === '' || /^(extends|class_name)\b/.test(trimmed)) return;
    const check = (rule, cond, message) => {
      if (cond && !allowed(comment, rule)) add(n, rule, message);
    };
    for (const s of strings) {
      check('res-path', /^(res|user):\/\//.test(s), `경로 리터럴 "${s}". 에셋과 씬은 ID 로 부르세요(StudioData.asset/scene)`);
      check('abs-path', /^[A-Za-z]:[\\/]/.test(s) || /^\/(Users|home|root|mnt)\//.test(s), `절대 경로 "${s}"`);
      check('ui-text', HANGUL.test(s), `화면 문자열로 보이는 리터럴 "${s}". strings.csv 에 두고 StudioData.text("id") 로 부르세요`);
    }
    check('node-path', /\$"?\.\.\//.test(raw) || /get_node(_or_null)?\(\s*"\.\.\//.test(raw), `../ 노드 경로. %고유이름, @export, 그룹, 신호로 이으세요`);
    check('node-path', /\$[A-Za-z_]\w*\/\w+\/\w+/.test(code), `깊은 노드 경로. %고유이름을 쓰세요`);
    check('ui-text', UI_PROPS.test(raw) && !/StudioData\.text/.test(raw), `화면 문자열 대입. StudioData.text("id") 를 쓰세요`);
    check('export-number', /@export(_range\([^)]*\))?\s+var\s+\w+\s*(:\s*(float|int)\b|:?=\s*-?\d)/.test(code), `숫자 @export. 수치는 데이터 표에 두고 @export var <이름>_key: String 으로 키를 받으세요`);
    if (!/^@export_enum|^@warning_ignore/.test(trimmed)) {
      const numbers = code.match(/(?<![\w.])-?\d+(\.\d+)?([eE]-?\d+)?(?![\w.])/g) ?? [];
      for (const num of numbers) {
        check('magic-number', !ALLOWED_NUMBERS.has(num), `숫자 리터럴 ${num}. 데이터 표의 키로 빼세요(구조적 숫자라면 # studio:allow magic-number <이유>)`);
      }
    }
  });
  return issues;
}

export function lintScene(text, file = '') {
  const issues = [];
  const add = (line, rule, message) => issues.push({ file, line, rule, message });
  text.split(/\r?\n/).forEach((line, idx) => {
    const n = idx + 1;
    const m = line.match(/^text\s*=\s*"(.*)"\s*$/);
    if (m && m[1] !== '') add(n, 'ui-text', `씬에 박힌 문구 "${m[1]}". 스크립트에서 StudioData.text("id") 로 넣으세요`);
    if (SCENE_UI_TOKENS.test(line)) add(n, 'ui-token', `씬에 박힌 UI 값 ${line.split('=')[0].trim()}. ui.csv 의 키로 스크립트에서 넣으세요`);
    if (/^(color|modulate|self_modulate)\s*=\s*Color\(/.test(line) && !/Color\(1, 1, 1, 1\)/.test(line)) {
      add(n, 'ui-token', `씬에 박힌 색 ${line.trim()}. ui.csv 의 색 키를 쓰세요`);
    }
    if (SCENE_NUMBER_PROPS.test(line)) add(n, 'scene-number', `씬에 박힌 게임플레이 수치 ${line.trim()}. 데이터 표에서 읽으세요`);
    if (/^metadata\/\w+\s*=\s*-?\d/.test(line)) add(n, 'scene-number', `씬 메타데이터의 수치 ${line.trim()}`);
  });
  return issues;
}

export function lintProject(gameDir) {
  const rel = (f) => path.relative(gameDir, f).split(path.sep).join('/');
  const issues = [];
  for (const f of gdFiles(gameDir)) issues.push(...lintGd(readFileSync(f, 'utf8'), rel(f)));
  for (const f of sceneFiles(gameDir)) issues.push(...lintScene(readFileSync(f, 'utf8'), rel(f)));
  return issues;
}

export function checkSceneRefs(gameDir) {
  const rel = (f) => path.relative(gameDir, f).split(path.sep).join('/');
  const issues = [];
  const files = walk(gameDir, ['.tscn', '.tres'], [], gameDir);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    text.split(/\r?\n/).forEach((line, idx) => {
      const m = line.match(/\bpath="(res:\/\/[^"]+)"/);
      if (!m) return;
      const resPath = m[1];
      const disk = path.join(gameDir, resPath.slice('res://'.length));
      if (!existsSync(disk)) {
        issues.push({
          file: rel(f),
          line: idx + 1,
          rule: 'broken-res-ref',
          message: `존재하지 않는 리소스 참조 ${resPath}`,
        });
      }
    });
  }
  return issues;
}
