import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { validateStudio } from '../tools/lib/validate.mjs';

const CARD = (name, body) => `---\nname: ${name}\ndescription: 유닛의 needs 에 맞는 전문성이 있으면 이 역할에게 맡긴다.\n---\n# ${name}\n${body}\n`;
const SKILL = (name, body) => `---\nname: ${name}\ndescription: 시험용 스킬\n---\n# ${name}\n${body}\n`;

function studio(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-validate-'));
  const all = { 'package.json': '{"scripts":{}}', ...files };
  for (const [name, text] of Object.entries(all)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

const CONFIG = {
  roster: [
    { specialty: 'architecture', role: 'gds-tech-director', director: true },
    { specialty: 'gameplay', role: 'gds-gameplay-programmer' },
    { specialty: 'ui', role: 'gds-ui-programmer' },
  ],
};

const GOOD = {
  '.cursor/agents/gds-tech-director.md': CARD('gds-tech-director', '## 인계\n마지막 답으로 돌려준다.'),
  '.cursor/agents/gds-gameplay-programmer.md': CARD('gds-gameplay-programmer', 'gds-ui-programmer 가 붙을 신호를 연다.\n## 인계\n쓴다.'),
  '.cursor/agents/gds-ui-programmer.md': CARD('gds-ui-programmer', '## 인계\n쓴다.'),
  '.cursor/skills/gds-status/SKILL.md': SKILL('gds-status', '`.cursor/agents/gds-<역할>.md` 를 읽는다. gds-tech-director 에게 넘긴다.'),
  '.cursor/hooks.json': JSON.stringify({ hooks: { stop: [{ command: 'node .cursor/hooks/continue-run.mjs' }] } }),
  '.cursor/hooks/continue-run.mjs': '',
};

test('맞는 구성은 오류가 없고, 쓰이지 않은 역할은 needs 로 센다', () => {
  const root = studio({
    ...GOOD,
    'projects/demo/.studio/ledger.json': JSON.stringify({ units: [{ id: 'a', owner: null, needs: ['gameplay'] }] }),
  });
  const { errors, report } = validateStudio(root, CONFIG);
  assert.deepEqual(errors, []);
  assert.deepEqual(report.unusedRoles, ['gds-ui-programmer']);
});

test('다시 쓰는 스크립트는 사용법 줄로 목록에 오르고, 사용법이 없거나 프로젝트가 박혀 있으면 잡는다', () => {
  const root = studio({
    ...GOOD,
    'projects/demo/.studio/ledger.json': '{"units":[]}',
    'tools/dev/probe-keys.mjs': '// 사용법: node tools/dev/probe-keys.mjs <slug>   코드가 여는 probe 키 목록\nconst slug = process.argv[2];\n',
    'tools/dev/no-usage.mjs': 'console.log(1);\n',
    'tools/dev/fixed.mjs': "// 사용법: node tools/dev/fixed.mjs   demo 의 표를 센다\nconst dir = 'projects/demo/game/data';\n",
    'tools/dev/notes.txt': '스크립트가 아닌 파일은 보지 않는다',
  });
  const { errors, report } = validateStudio(root, CONFIG);
  assert.deepEqual(report.devTools.map((d) => d.file), ['tools/dev/fixed.mjs', 'tools/dev/probe-keys.mjs']);
  assert.equal(report.devTools[1].usage, 'node tools/dev/probe-keys.mjs <slug>   코드가 여는 probe 키 목록');
  assert.equal(errors.length, 2);
  assert.ok(errors.some((e) => e.includes('no-usage.mjs') && e.includes('사용법')));
  assert.ok(errors.some((e) => e.includes('fixed.mjs') && e.includes('슬러그를 인자로')));
});

test('없는 역할 이름, 없는 훅 스크립트, 인계 절이 없는 역할 카드를 잡는다', () => {
  const root = studio({
    ...GOOD,
    '.cursor/agents/gds-ui-programmer.md': CARD('gds-ui-programmer', '인계 절을 빼먹었다.'),
    '.cursor/skills/gds-status/SKILL.md': SKILL('gds-status', '검사가 끝나면 gds-qa-lead 에게 넘긴다.'),
    '.cursor/hooks.json': JSON.stringify({ hooks: { stop: [{ command: 'node .cursor/hooks/continue-run.mjs' }], subagentStop: [{ command: 'node .cursor/hooks/gone.mjs' }] } }),
  });
  const { errors } = validateStudio(root, CONFIG);
  assert.equal(errors.length, 3);
  assert.ok(errors.some((e) => e.includes('gds-ui-programmer.md') && e.includes('"## 인계"')));
  assert.ok(errors.some((e) => e.includes('gds-status/SKILL.md') && e.includes('gds-qa-lead')));
  assert.ok(errors.some((e) => e.includes('subagentStop') && e.includes('.cursor/hooks/gone.mjs')));
});
