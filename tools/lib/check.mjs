import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { codeRefs, validateData } from './datatable.mjs';
import { editorEnv, godot, logErrors } from './godot.mjs';
import { checkSceneRefs, gdFiles, lintProject } from './lint.mjs';

const IMPORT_STAMP_VERSION = 2;
const IMPORT_BINARY_RE = /\.(png|webp|svg|jpg|jpeg|bmp|tga|exr|hdr|wav|ogg|mp3|ttf|otf|fnt|woff|woff2|glb|gltf|obj|fbx|scn|res|dll|so|dylib)$/i;
const IMPORT_TEXT_RE = /\.(gdextension|uid|import|cfg|tscn|tres|gdshader|gdshaderinc)$/i;

export function listTestFiles(testsDir) {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/^test_.*\.gd$/i.test(name)) out.push(full);
    }
  };
  walk(testsDir);
  return out.sort();
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function gdHeaderSignature(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const sig = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (t.startsWith('func ') || t.startsWith('static func ')) break;
    if (
      t.startsWith('@tool') ||
      t.startsWith('@icon') ||
      t.startsWith('@abstract') ||
      t.startsWith('class_name ') ||
      t.startsWith('extends ')
    ) {
      sig.push(t);
    }
  }
  return sig.join('|');
}

function scanImportInputs(gameDir) {
  const entries = [];
  let hasGdExtension = false;
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      if (name === '.godot') continue;
      const full = path.join(dir, name);
      const st = statSync(full, { bigint: true });
      if (st.isDirectory()) {
        walk(full);
        continue;
      }
      const relPath = path.relative(gameDir, full).split(path.sep).join('/');
      if (name.toLowerCase().endsWith('.gdextension')) hasGdExtension = true;
      if (name === 'project.godot' || name === 'plugin.cfg' || IMPORT_TEXT_RE.test(name)) {
        entries.push(`X:${relPath}:${sha256File(full)}`);
      } else if (IMPORT_BINARY_RE.test(name)) {
        entries.push(`B:${relPath}:${st.size}:${st.mtimeNs}`);
      } else if (name.endsWith('.gd')) {
        entries.push(`G:${relPath}:${gdHeaderSignature(full)}`);
      }
    }
  };
  walk(gameDir);
  const hash = createHash('sha256').update(entries.join('\n')).digest('hex');
  return { hash, hasGdExtension };
}

export function computeImportHash(gameDir) {
  return scanImportInputs(gameDir).hash;
}

export function needsImport(p, { forceImport = false } = {}) {
  const stampPath = path.join(p.studio, 'import.stamp.json');
  const { hash, hasGdExtension } = scanImportInputs(p.game);
  if (forceImport) return { needed: true, hash, stampPath };
  const classCache = path.join(p.game, '.godot', 'global_script_class_cache.cfg');
  const importedDir = path.join(p.game, '.godot', 'imported');
  const uidCache = path.join(p.game, '.godot', 'uid_cache.bin');
  const extList = path.join(p.game, '.godot', 'extension_list.cfg');
  if (
    !existsSync(classCache) ||
    !existsSync(importedDir) ||
    !existsSync(uidCache) ||
    (hasGdExtension && !existsSync(extList)) ||
    !existsSync(stampPath)
  ) {
    return { needed: true, hash, stampPath };
  }
  try {
    const prev = JSON.parse(readFileSync(stampPath, 'utf8'));
    if (prev.version === IMPORT_STAMP_VERSION && prev.hash === hash) {
      return { needed: false, hash, stampPath };
    }
  } catch {}
  return { needed: true, hash, stampPath };
}

export function saveImportStamp(stampPath, hash) {
  mkdirSync(path.dirname(stampPath), { recursive: true });
  writeFileSync(stampPath, JSON.stringify({ version: IMPORT_STAMP_VERSION, hash, time: new Date().toISOString() }, null, 2) + '\n');
}

export function recordImportSuccess(p) {
  const stampPath = path.join(p.studio, 'import.stamp.json');
  const postHash = computeImportHash(p.game);
  saveImportStamp(stampPath, postHash);
  return postHash;
}

export function parseTestOutput(text, code, { ignoreExitCode = false } = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  const summaryLine = lines.findLast((l) => l.startsWith('STUDIO_TEST_SUMMARY '));
  let summary = null;
  if (summaryLine) {
    try {
      summary = JSON.parse(summaryLine.slice('STUDIO_TEST_SUMMARY '.length));
    } catch {}
  }
  const errors = logErrors(text);
  if (!summary) {
    return {
      verdict: 'FAIL',
      files: 0,
      passed: 0,
      failed: 1,
      results: [],
      errors: errors.length ? errors : [`테스트 러너 요약이 없습니다 (종료 코드 ${code})`],
      code,
    };
  }
  const ok = (ignoreExitCode || code === 0) && summary.failed === 0 && errors.length === 0;
  return {
    verdict: ok ? 'PASS' : 'FAIL',
    files: summary.files ?? 0,
    passed: summary.passed ?? 0,
    failed: summary.failed ?? 0,
    ...(typeof summary.duration_ms === 'number' ? { durationMs: summary.duration_ms } : {}),
    results: summary.results ?? [],
    errors,
    code: ok ? 0 : code,
  };
}

export function parseUnifiedRunnerOutput(text, code, { parseRequested = false, bootRequested = false } = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  const errors = logErrors(text);
  const parseFails = lines
    .filter((l) => l.startsWith('STUDIO_PARSE_FAIL '))
    .map((l) => ({ script: l.slice('STUDIO_PARSE_FAIL '.length).trim() }));
  const parseDone = lines.findLast((l) => l.startsWith('STUDIO_PARSE_DONE '));
  const parseParts = parseDone ? parseDone.trim().split(/\s+/) : [];
  const parseDoneFailedCount = parseParts.length >= 3 ? Number(parseParts[2]) : NaN;
  const parse = [...parseFails, ...errors.map((e) => ({ error: e }))];
  if (parseRequested) {
    if (!parseDone && parse.length === 0) {
      parse.push({ error: `통합 파싱 완료 표식이 없습니다 (종료 코드 ${code})` });
    } else if (parseDone && (!Number.isInteger(parseDoneFailedCount) || parseDoneFailedCount !== 0) && parseFails.length === 0) {
      parse.push({ error: `통합 파싱 실패 ${parseParts[2] ?? '?'}건` });
    }
  }

  let bootOk = true;
  if (bootRequested) {
    const bootDone = lines.findLast((l) => l.startsWith('STUDIO_BOOT_DONE '));
    const parts = bootDone ? bootDone.trim().split(/\s+/) : [];
    bootOk = parts.length >= 3 && parts[2] === '1';
  }
  const boot = {
    code: bootOk && errors.length === 0 ? 0 : (code || 1),
    timedOut: false,
    errors: bootOk ? errors : [...errors, '통합 부팅 검사가 실패했습니다'],
  };
  const engineFailed = parse.length > 0 || !bootOk;
  const tests = parseTestOutput(text, code, { ignoreExitCode: engineFailed });
  return { parse, boot, tests };
}

function supportsUnifiedRunner(runnerPath) {
  if (!existsSync(runnerPath)) return false;
  try {
    const text = readFileSync(runnerPath, 'utf8');
    return text.includes('--parse') && text.includes('--boot-frames=');
  } catch {
    return false;
  }
}

function testEnv(strictL10n) {
  return strictL10n ? { ...editorEnv(), STUDIO_STRICT_L10N: '1' } : undefined;
}

export async function runHeadlessTests(p, { filter = '', strictL10n = false } = {}) {
  const runner = path.join(p.game, 'core', 'test_runner.gd');
  const testFiles = listTestFiles(p.tests);
  if (!existsSync(runner) || testFiles.length === 0) {
    return { verdict: 'SKIP', files: 0, passed: 0, failed: 0, results: [], errors: [], code: 0 };
  }
  const args = ['--headless', '--path', p.game, '-s', 'res://core/test_runner.gd'];
  if (filter) args.push('--', `--filter=${filter}`);
  const r = await godot(args, { timeoutMs: 180000, env: testEnv(strictL10n) });
  return parseTestOutput(r.stdout + '\n' + r.stderr, r.code);
}

export async function verifyProject(p, { fast = false, testsOnly = false, filter = '', forceImport = false, strictL10n = false } = {}) {
  const items = {};

  if (!testsOnly) {
    const lint = lintProject(p.game);
    const data = validateData(p.game, { refs: codeRefs(p.game, gdFiles(p.game)) }).issues;
    const scenes = checkSceneRefs(p.game);
    items.LINT = { verdict: lint.length ? 'FAIL' : 'PASS', count: lint.length, issues: lint.slice(0, 50) };
    items.DATA = { verdict: data.length ? 'FAIL' : 'PASS', count: data.length, issues: data.slice(0, 50) };
    items.SCENES = { verdict: scenes.length ? 'FAIL' : 'PASS', count: scenes.length, issues: scenes.slice(0, 50) };
  }

  if (!fast) {
    const impCheck = needsImport(p, { forceImport });
    let imp = { code: 0, skipped: true, errors: [] };
    if (impCheck.needed) {
      const r = await godot(['--headless', '--path', p.game, '--import'], { timeoutMs: 600000 });
      const impErrors = logErrors(r.stdout + r.stderr);
      imp = { code: r.code, skipped: false, timedOut: r.timedOut, errors: impErrors };
      if (r.code === 0 && !r.timedOut && impErrors.length === 0) recordImportSuccess(p);
    }

    const runner = path.join(p.game, 'core', 'test_runner.gd');
    const hasTests = listTestFiles(p.tests).length > 0;
    const unified = !testsOnly && hasTests && supportsUnifiedRunner(runner);

    if (unified) {
      const cfg = loadConfig();
      const bootFrames = Math.max(1, Math.min(30, Number(cfg.launch?.unifiedBootFrames ?? 6)));
      const args = ['--headless', '--path', p.game, '-s', 'res://core/test_runner.gd', '--', '--parse', `--boot-frames=${bootFrames}`];
      if (filter) args.push(`--filter=${filter}`);
      const r = await godot(args, { timeoutMs: 180000, env: testEnv(strictL10n) });
      const merged = parseUnifiedRunnerOutput(r.stdout + '\n' + r.stderr, r.code, { parseRequested: true, bootRequested: true });
      const engine = {
        import: imp,
        parse: merged.parse,
        boot: { ...merged.boot, timedOut: r.timedOut },
      };
      const engineOk = imp.code === 0 && !imp.timedOut && !imp.errors.length && !merged.parse.length && engine.boot.code === 0 && !engine.boot.timedOut && !engine.boot.errors.length;
      items.ENGINE = { verdict: engineOk ? 'PASS' : 'FAIL', ...engine };
      items.TESTS = merged.tests;
    } else if (!testsOnly) {
      const pr = await godot(['--headless', '--path', p.game, '-s', 'res://core/parse_all.gd'], { timeoutMs: 300000 });
      const prText = pr.stdout + pr.stderr;
      const parse = [
        ...prText.split(/\r?\n/).filter((l) => l.startsWith('STUDIO_PARSE_FAIL')).map((l) => ({ script: l.slice('STUDIO_PARSE_FAIL '.length).trim() })),
        ...logErrors(prText).map((e) => ({ error: e })),
      ];
      if (pr.code !== 0 && parse.length === 0) parse.push({ error: `파싱 도구 종료 코드 ${pr.code}` });
      const boot = await godot(['--headless', '--path', p.game, '--quit-after', String(loadConfig().launch.bootFrames)], { timeoutMs: 120000 });
      const engine = {
        import: imp,
        parse,
        boot: { code: boot.code, timedOut: boot.timedOut, errors: logErrors(boot.stdout + boot.stderr) },
      };
      const engineOk = imp.code === 0 && !imp.timedOut && !imp.errors.length && !parse.length && engine.boot.code === 0 && !engine.boot.timedOut && !engine.boot.errors.length;
      items.ENGINE = { verdict: engineOk ? 'PASS' : 'FAIL', ...engine };
      items.TESTS = await runHeadlessTests(p, { filter, strictL10n });
    } else {
      if (imp.code !== 0 || imp.timedOut || imp.errors.length) {
        items.IMPORT = { verdict: 'FAIL', code: imp.code, errors: imp.errors };
      }
      items.TESTS = await runHeadlessTests(p, { filter, strictL10n });
    }
  }

  const failedItems = Object.entries(items).filter(([, v]) => v.verdict === 'FAIL').map(([id]) => id);
  return { time: new Date().toISOString(), items, verdict: failedItems.length ? 'FAIL' : 'PASS', failedItems };
}

export const staticCheck = verifyProject;

export function nextAttempt(dir) {
  if (!existsSync(dir)) return 1;
  const nums = readdirSync(dir).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return nums.length ? Math.max(...nums) + 1 : 1;
}

export function newestSourceMtime(gameDir) {
  let newest = 0;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === '.godot' || name === 'addons') continue;
      const full = path.join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(gd|tscn|tres|csv|godot)$/.test(name)) newest = Math.max(newest, st.mtimeMs);
    }
  };
  walk(gameDir);
  return newest;
}
