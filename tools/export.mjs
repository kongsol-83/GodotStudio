#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
debug/export_console_wrapper=2
binary_format/embed_pck=false
texture_format/s3tc_bptc=true
texture_format/etc2_astc=false
binary_format/architecture="x86_64"
application/modify_resources=false
`;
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
  cpSync(p.game, staging, {
    recursive: true,
    filter: (src) => !EXCLUDED_DIRS.some((d) => path.relative(p.game, src) === d || path.relative(p.game, src).startsWith(d + path.sep)),
  });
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
  cpSync(path.join(staging, 'data'), path.join(out, 'data'), { recursive: true, filter: (s) => !s.endsWith('.import') });
  emit({ exe: rel(exe), release, files: readdirSync(out), errors });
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
  const evidenceRoot = path.join(p.evidence, '_release');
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
  const leaks = ['addons/godot_ai', '_mcp_game_helper'].filter((s) => pckText.includes(s));
  items.STUDIO_ONLY_EXCLUDED = { verdict: pckText && !leaks.length ? 'PASS' : 'FAIL', leaks, pck: existsSync(pck) };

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
  build <slug> [--release] 스튜디오 전용 애드온과 게임 헬퍼를 뺀 사본으로 Windows 빌드. 데이터는 실행 파일 옆 data/ 에 둔다
  check <slug>            출시 검사: 부팅, 용량 예산, 스튜디오 전용 파일 제외, 외부 데이터 폴더 반영`,
);
