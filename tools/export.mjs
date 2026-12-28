#!/usr/bin/env node
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { nextAttempt } from './lib/check.mjs';
import { emit, fail, log, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { loadTables, setValue, swappedValue } from './lib/datatable.mjs';
import { CACHE, rel } from './lib/env.mjs';
import { godot, godotPaths, godotTag, logErrors } from './lib/godot.mjs';
import { stripStudioOnly } from './lib/export-strip.mjs';
import { download, fileHash, getText } from './lib/net.mjs';
import { run } from './lib/proc.mjs';
import { requireProject } from './lib/project.mjs';

const PRESET = 'Windows Desktop';
const EXCLUDED_DIRS = ['.godot', path.join('addons', 'godot_ai')];

async function templates() {
  const config = loadConfig();
  const gp = godotPaths(config);
  if (existsSync(path.join(gp.templates, 'windows_release_x86_64.exe'))) return log(`내보내기 템플릿 있음: ${rel(gp.templates)}`);
  const tag = godotTag(config);
  const name = `Godot_v${tag}_export_templates.tpz`;
  const base = `https://github.com/godotengine/godot/releases/download/${tag}`;
  const expected = (await getText(`${base}/SHA512-SUMS.txt`)).split(/\r?\n/).find((l) => l.endsWith(name))?.split(/\s+/)[0];
  if (!expected) fail(`SHA512-SUMS 에 ${name} 이 없습니다`);
  const tpz = path.join(CACHE, 'downloads', name);
  if (!existsSync(tpz) || fileHash(tpz, 'sha512') !== expected) {
    log(`내보내기 템플릿 내려받는 중(약 1.3GB): ${name}`);
    await download(`${base}/${name}`, tpz);
  }
  if (fileHash(tpz, 'sha512') !== expected) fail('내보내기 템플릿의 SHA512 가 맞지 않습니다');
  const tmp = path.join(CACHE, 'downloads', 'templates-extract');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const r = await run('tar', ['-xf', tpz, '-C', tmp, 'templates/version.txt', 'templates/windows_release_x86_64.exe', 'templates/windows_debug_x86_64.exe', 'templates/windows_release_x86_64_console.exe', 'templates/windows_debug_x86_64_console.exe']);
  if (r.code !== 0) fail(`템플릿 압축 해제 실패\n${r.stderr}`);
  mkdirSync(gp.templates, { recursive: true });
  cpSync(path.join(tmp, 'templates'), gp.templates, { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  log(`내보내기 템플릿 -> ${rel(gp.templates)} (Windows 만)`);
}

function presetCfg(release) {
  return `[preset.0]

name="${PRESET}"
platform="Windows Desktop"
runnable=true
dedicated_server=false
custom_features="${release ? 'studio_release' : ''}"
export_filter="all_resources"
include_filter="data/*.csv"
exclude_filter=""
export_path=""
encryption_include_filters=""
encryption_exclude_filters=""
encrypt_pck=false
encrypt_directory=false

[preset.0.options]

custom_template/debug=""
custom_template/release=""
debug/export_console_wrapper=${release ? 0 : 2}
binary_format/embed_pck=false
texture_format/s3tc_bptc=true
texture_format/etc2_astc=false
binary_format/architecture="x86_64"
application/modify_resources=false
`;
}

function collectLicenseFiles(dataDir, gameDir = '') {
  const rows = loadTables(dataDir).tables.assets?.rows ?? [];
  const seen = new Set();
  const byName = new Map();
  const list = [];
  for (const row of rows) {
    const raw = (row.license_file ?? '').trim();
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    if (!raw.startsWith('res://')) fail(`license_file 은 res:// 로 시작해야 합니다: ${raw}`);
    const relPath = raw.slice('res://'.length);
    const name = path.basename(relPath);
    if (byName.has(name) && byName.get(name) !== raw) fail(`license_file 파일 이름이 겹칩니다: ${name} (${byName.get(name)}, ${raw})`);
    byName.set(name, raw);
    list.push({ raw, relPath, name });
  }
  const steamLic = gameDir ? path.join(gameDir, 'addons', 'godotsteam', 'license.md') : '';
  if (steamLic && existsSync(steamLic) && !byName.has('GodotSteam-MIT.txt')) {
    byName.set('GodotSteam-MIT.txt', 'res://addons/godotsteam/license.md');
    list.push({ raw: 'res://addons/godotsteam/license.md', relPath: 'addons/godotsteam/license.md', name: 'GodotSteam-MIT.txt' });
  }
  return list;
}

// projects/<slug>/studio-only.txt: 한 줄에 game/ 기준 경로 하나. # 은 주석. !이름 은 출시 검사가 꾸러미에서 찾지 않을 이름(흔한 낱말)
function studioOnly(p) {
  const file = path.join(p.root, 'studio-only.txt');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\ufeff/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) : [];
  const paths = lines.filter((l) => !l.startsWith('!')).map((l) => l.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''));
  const skipNames = new Set(lines.filter((l) => l.startsWith('!')).map((l) => l.slice(1).trim()));
  return { paths, skipNames };
}

function isStudioOnly(relPath, paths) {
  const r = relPath.split(path.sep).join('/');
  return paths.some((entry) => r === entry || r.startsWith(entry + '/') || r === entry + '.uid' || r === entry + '.import');
}

function studioOnlyNames(p, { paths, skipNames }) {
  const names = new Set();
  const add = (full) => {
    const base = path.basename(full);
    if (base.endsWith('.uid') || base.endsWith('.import')) return;
    const name = base.replace(/\.[^.]+$/, '');
    if (name && !skipNames.has(name)) names.add(name);
  };
  const walk = (full) => {
    if (!existsSync(full)) return;
    if (!statSync(full).isDirectory()) return add(full);
    for (const f of readdirSync(full)) walk(path.join(full, f));
  };
  for (const entry of paths) walk(path.join(p.game, ...entry.split('/')));
  return [...names];
}

function outDirFor(p) {
  return path.join(p.root, 'build', 'windows');
}

async function build([slug], flags) {
  const p = requireProject(slug);
  const config = loadConfig();
  if (!existsSync(path.join(godotPaths(config).templates, 'windows_release_x86_64.exe'))) fail('내보내기 템플릿이 없습니다. npm run export -- templates');
  const release = Boolean(flags.release);
  const staging = path.join(p.studio, 'export', 'staging');
  rmSync(staging, { recursive: true, force: true });
  const only = studioOnly(p);
  cpSync(p.game, staging, {
    recursive: true,
    filter: (src) =>
      !EXCLUDED_DIRS.some((d) => path.relative(p.game, src) === d || path.relative(p.game, src).startsWith(d + path.sep)) &&
      !isStudioOnly(path.relative(p.game, src), only.paths),
  });
  // 스튜디오 전용 스크립트만 읽는 데이터 행(이름이 그 스크립트의 맨이름을 담은 행)도 사본에서 뺀다
  const onlyNames = studioOnlyNames(p, only);
  const stagedData = path.join(staging, 'data');
  let droppedRows = 0;
  if (onlyNames.length && existsSync(stagedData)) {
    for (const f of readdirSync(stagedData).filter((n) => n.endsWith('.csv'))) {
      const file = path.join(stagedData, f);
      const lines = readFileSync(file, 'utf8').split('\n');
      const kept = lines.filter((line, i) => i === 0 || !onlyNames.some((name) => line.includes(name)));
      if (kept.length !== lines.length) {
        droppedRows += lines.length - kept.length;
        writeFileSync(file, kept.join('\n'));
      }
    }
  }
  if (droppedRows) log(`스튜디오 전용 데이터 행 ${droppedRows}개를 사본에서 뺐습니다`);
  writeFileSync(path.join(staging, 'project.godot'), stripStudioOnly(readFileSync(path.join(staging, 'project.godot'), 'utf8')));
  writeFileSync(path.join(staging, 'export_presets.cfg'), presetCfg(release));
  const out = outDirFor(p);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  log('임포트 중');
  const imp = await godot(['--headless', '--path', staging, '--import'], { timeoutMs: 600000 });
  const exe = path.join(out, `${slug}.exe`);
  log(`내보내는 중 (${release ? 'release, studio_release' : 'release'})`);
  const r = await godot(['--headless', '--path', staging, '--export-release', PRESET, exe], { timeoutMs: 600000 });
  const errors = logErrors(imp.stdout + imp.stderr + r.stdout + r.stderr);
  if (r.code !== 0 || !existsSync(exe)) fail(`내보내기 실패\n${errors.join('\n')}\n${r.stderr.slice(-2000)}`);
  cpSync(path.join(staging, 'data'), path.join(out, 'data'), { recursive: true, filter: (s) => !s.endsWith('.import') && !s.endsWith('.translation') });
  const licenseList = collectLicenseFiles(path.join(staging, 'data'), staging);
  const licenses = [];
  if (licenseList.length) {
    const licOut = path.join(out, 'licenses');
    mkdirSync(licOut, { recursive: true });
    for (const item of licenseList) {
      const src = path.join(staging, ...item.relPath.split('/'));
      if (!existsSync(src)) fail(`license_file 이 가리키는 파일이 없습니다: ${item.raw}`);
      copyFileSync(src, path.join(licOut, item.name));
      licenses.push(item.name);
    }
  }
  emit({ exe: rel(exe), release, files: readdirSync(out), licenses, errors });
}

function dirSizeMB(dir) {
  let total = 0;
  for (const f of readdirSync(dir)) {
    const full = path.join(dir, f);
    const st = statSync(full);
    total += st.isDirectory() ? dirSizeMB(full) * 1024 * 1024 : st.size;
  }
  return total / 1024 / 1024;
}

async function check([slug]) {
  const p = requireProject(slug);
  const config = loadConfig();
  const out = outDirFor(p);
  const exe = path.join(out, `${slug}.exe`);
  const consoleExe = path.join(out, `${slug}.console.exe`);
  if (!existsSync(exe)) fail('빌드가 없습니다. npm run export -- build <slug>');
  const runner = existsSync(consoleExe) ? consoleExe : exe;
  const evidenceRoot = path.join(p.evidence ?? path.join(p.studio, 'evidence'), '_release');
  const attempt = nextAttempt(evidenceRoot);
  const dir = path.join(evidenceRoot, String(attempt));
  mkdirSync(dir, { recursive: true });
  const items = {};

  const boot = await run(runner, ['--headless', '--quit-after', String(config.launch.bootFrames)], { timeoutMs: 120000 });
  const bootErrors = logErrors(boot.stdout + boot.stderr);
  items.BOOT = { verdict: boot.code === 0 && !bootErrors.length ? 'PASS' : 'FAIL', code: boot.code, errors: bootErrors };

  const size = dirSizeMB(out);
  const budget = config.release?.budgetMB ?? 300;
  items.SIZE = { verdict: size <= budget ? 'PASS' : 'FAIL', mb: Math.round(size * 10) / 10, budgetMB: budget };

  const pck = path.join(out, `${slug}.pck`);
  const pckText = existsSync(pck) ? readFileSync(pck).toString('latin1') : '';
  const only = studioOnly(p);
  // 폴더 경로는 찾지 않는다. 남는 스크립트가 "있을 때만 붙인다"며 그 경로를 들고 있을 수 있다
  const wanted = ['addons/godot_ai', '_mcp_game_helper', ...studioOnlyNames(p, only)];
  const leaks = wanted.filter((s) => pckText.includes(s));
  items.STUDIO_ONLY_EXCLUDED = { verdict: pckText && !leaks.length ? 'PASS' : 'FAIL', leaks, searched: wanted.length, pck: existsSync(pck) };

  const dataDir = path.join(out, 'data');
  const { tables, values } = loadTables(dataDir);
  const key = [...values.values()].find((v) => ['int', 'float'].includes(v.type) && tables[v.table] && v.table !== 'studio')?.key;
  if (!key) items.EXTERNAL_DATA = { verdict: 'FAIL', why: '바꿔 볼 숫자 키가 없습니다' };
  else {
    const original = values.get(key).value;
    const changed = swappedValue(values.get(key));
    setValue(dataDir, key, changed);
    const dump = path.join(dir, 'dump.json');
    const r = await run(runner, ['--headless', '--', `--studio-dump=${dump.split(path.sep).join('/')}`], { timeoutMs: 60000 });
    setValue(dataDir, key, original);
    const seen = existsSync(dump) ? JSON.parse(readFileSync(dump, 'utf8')) : null;
    const ok = seen && Number(seen.data[key]) === Number(changed) && path.resolve(seen.data_dir) === path.resolve(dataDir);
    items.EXTERNAL_DATA = { verdict: ok ? 'PASS' : 'FAIL', key, changedTo: changed, seen: seen?.data?.[key] ?? null, dataDir: seen?.data_dir ?? null, code: r.code };
  }

  const licProblems = [];
  const licFiles = [];
  for (const item of collectLicenseFiles(dataDir, p.game)) {
    const orig = path.join(p.game, ...item.relPath.split('/'));
    const bundled = path.join(out, 'licenses', item.name);
    licFiles.push(item.name);
    if (!existsSync(orig)) licProblems.push(`원본 없음: ${item.raw}`);
    else if (!existsSync(bundled)) licProblems.push(`동봉 파일 없음: licenses/${item.name}`);
    else if (fileHash(orig, 'sha256') !== fileHash(bundled, 'sha256')) licProblems.push(`내용 다름: licenses/${item.name}`);
  }
  items.LICENSES = { verdict: !licProblems.length ? 'PASS' : 'FAIL', files: licFiles, problems: licProblems };

  const verdict = Object.values(items).every((i) => i.verdict === 'PASS') ? 'PASS' : 'FAIL';
  const result = { slug, attempt, time: new Date().toISOString(), build: rel(out), items, verdict };
  writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result, null, 2));
  for (const [id, v] of Object.entries(items)) log(`  ${v.verdict.padEnd(6)} ${id}`);
  emit({ verdict, evidence: rel(path.join(dir, 'result.json')), items });
  return verdict === 'PASS' ? 0 : 1;
}

await main(
  { templates, build, check },
  `사용법: npm run export -- <명령> [slug]
  templates               Godot 내보내기 템플릿(Windows)을 .cache 에 받는다
  build <slug> [--release] 스튜디오 전용 애드온과 게임 헬퍼를 뺀 사본으로 Windows 빌드. 데이터는 data/, 라이선스 전문은 licenses/ 에 둔다
  check <slug>            출시 검사: 부팅, 용량 예산, 스튜디오 전용 파일 제외, 외부 데이터 폴더 반영, 동봉 라이선스 전문`,
);
