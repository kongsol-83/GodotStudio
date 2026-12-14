import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { codeRefs, validateData } from './datatable.mjs';
import { godot, logErrors } from './godot.mjs';
import { checkSceneRefs, gdFiles, lintProject } from './lint.mjs';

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

export function parseTestOutput(text, code) {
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
  const ok = code === 0 && summary.failed === 0 && errors.length === 0;
  return {
    verdict: ok ? 'PASS' : 'FAIL',
    files: summary.files ?? 0,
    passed: summary.passed ?? 0,
    failed: summary.failed ?? 0,
    results: summary.results ?? [],
    errors,
    code,
  };
}

export async function runHeadlessTests(p, { filter = '' } = {}) {
  const runner = path.join(p.game, 'core', 'test_runner.gd');
  const testFiles = listTestFiles(p.tests);
  if (!existsSync(runner) || testFiles.length === 0) {
    return { verdict: 'SKIP', files: 0, passed: 0, failed: 0, results: [], errors: [], code: 0 };
  }
  const args = ['--headless', '--path', p.game, '-s', 'res://core/test_runner.gd'];
  if (filter) args.push('--', `--filter=${filter}`);
  const r = await godot(args, { timeoutMs: 180000 });
  return parseTestOutput(r.stdout + '\n' + r.stderr, r.code);
}

export async function verifyProject(p, { fast = false, testsOnly = false, filter = '' } = {}) {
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
    const imp = await godot(['--headless', '--path', p.game, '--import'], { timeoutMs: 600000 });
    const impErrors = logErrors(imp.stdout + imp.stderr);

    if (!testsOnly) {
      const pr = await godot(['--headless', '--path', p.game, '-s', 'res://core/parse_all.gd'], { timeoutMs: 300000 });
      const prText = pr.stdout + pr.stderr;
      const parse = [
        ...prText.split(/\r?\n/).filter((l) => l.startsWith('STUDIO_PARSE_FAIL')).map((l) => ({ script: l.split(' ')[1] })),
        ...logErrors(prText).map((e) => ({ error: e })),
      ];
      if (pr.code !== 0 && parse.length === 0) parse.push({ error: `파싱 도구 종료 코드 ${pr.code}` });
      const boot = await godot(['--headless', '--path', p.game, '--quit-after', String(loadConfig().launch.bootFrames)], { timeoutMs: 120000 });
      const engine = {
        import: { code: imp.code, errors: impErrors },
        parse,
        boot: { code: boot.code, timedOut: boot.timedOut, errors: logErrors(boot.stdout + boot.stderr) },
      };
      const engineOk = engine.import.code === 0 && !engine.import.errors.length && !parse.length && engine.boot.code === 0 && !engine.boot.errors.length;
      items.ENGINE = { verdict: engineOk ? 'PASS' : 'FAIL', ...engine };
    } else if (imp.code !== 0 || impErrors.length) {
      items.IMPORT = { verdict: 'FAIL', code: imp.code, errors: impErrors };
    }

    items.TESTS = await runHeadlessTests(p, { filter });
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
