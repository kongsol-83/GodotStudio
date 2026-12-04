import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { codeRefs, validateData } from './datatable.mjs';
import { godot, logErrors } from './godot.mjs';
import { interfaceCheck } from './iface.mjs';
import { gdFiles, lintProject } from './lint.mjs';

export async function staticCheck(p, { units = [] } = {}) {
  const lint = lintProject(p.game);
  const data = validateData(p.game, { refs: codeRefs(p.game, gdFiles(p.game)) }).issues;
  const iface = interfaceCheck(p, units);
  const imp = await godot(['--headless', '--path', p.game, '--import'], { timeoutMs: 600000 });
  const pr = await godot(['--headless', '--path', p.game, '-s', 'res://core/parse_all.gd'], { timeoutMs: 300000 });
  const prText = pr.stdout + pr.stderr;
  const parse = [
    ...prText.split(/\r?\n/).filter((l) => l.startsWith('STUDIO_PARSE_FAIL')).map((l) => ({ script: l.split(' ')[1] })),
    ...logErrors(prText).map((e) => ({ error: e })),
  ];
  if (pr.code !== 0 && parse.length === 0) parse.push({ error: `파싱 도구 종료 코드 ${pr.code}` });
  const boot = await godot(['--headless', '--path', p.game, '--quit-after', String(loadConfig().launch.bootFrames)], { timeoutMs: 120000 });
  const engine = {
    import: { code: imp.code, errors: logErrors(imp.stdout + imp.stderr) },
    parse,
    boot: { code: boot.code, timedOut: boot.timedOut, errors: logErrors(boot.stdout + boot.stderr) },
  };
  const engineOk = engine.import.code === 0 && !engine.import.errors.length && !parse.length && engine.boot.code === 0 && !engine.boot.errors.length;
  const items = {
    LINT: { verdict: lint.length ? 'FAIL' : 'PASS', count: lint.length, issues: lint.slice(0, 50) },
    DATA: { verdict: data.length ? 'FAIL' : 'PASS', count: data.length, issues: data.slice(0, 50) },
    IFACE: { verdict: iface.issues.length ? 'FAIL' : 'PASS', count: iface.issues.length, issues: iface.issues, pending: iface.pending },
    ENGINE: { verdict: engineOk ? 'PASS' : 'FAIL', ...engine },
  };
  const failedItems = Object.entries(items).filter(([, v]) => v.verdict === 'FAIL').map(([id]) => id);
  return { time: new Date().toISOString(), items, verdict: failedItems.length ? 'FAIL' : 'PASS', failedItems };
}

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
