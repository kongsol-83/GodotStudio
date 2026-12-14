import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { validateStudio } from '../tools/lib/validate.mjs';

const SKILL = (name, desc = '게임 개발 작업에서 필요할 때만 읽는 스킬입니다.', body = '내용') =>
  `---\nname: ${name}\ndescription: ${desc}\n---\n# ${name}\n${body}\n`;

function studio(files) {
  const root = mkdtempSync(path.join(tmpdir(), 'gds-validate-'));
  const all = {
    'package.json': '{"scripts":{}}',
    'AGENTS.md': '# Studio\n간결한 핵심 불변식.',
    'templates/godot-2d/core/parse_all.gd': '',
    'templates/godot-2d/core/test_runner.gd': '',
    '.cursor/hooks.json': JSON.stringify({ hooks: { preToolUse: [{ command: 'node .cursor/hooks/guard-scene-files.mjs' }] } }),
    '.cursor/hooks/guard-scene-files.mjs': '',
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

test('정상 구성은 통과하고 스킬 하나를 빼도 연쇄 오류가 나지 않는다', () => {
  const root = studio({
    '.agents/skills/studio-build/SKILL.md': SKILL('studio-build'),
    '.agents/skills/godot-core/SKILL.md': SKILL('godot-core'),
  });
  const { errors, report } = validateStudio(root, { budgets: { agentsMdMaxChars: 1000, skillMaxChars: 1000, skillListingMaxChars: 1000 } });
  assert.deepEqual(errors, []);
  assert.equal(report.skills.length, 2);
});

test('컨텍스트 예산 초과와 .cursor 드리프트를 잡는다', () => {
  const root = studio({
    'AGENTS.md': 'a'.repeat(500),
    '.agents/skills/too-big/SKILL.md': SKILL('too-big', '설명이 충분히 긴 스킬입니다.', 'b'.repeat(600)),
    '.cursor/rules/legacy.mdc': 'alwaysApply: true',
  });
  const { errors } = validateStudio(root, { budgets: { agentsMdMaxChars: 200, skillMaxChars: 300, skillListingMaxChars: 500 } });
  assert.ok(errors.some((e) => e.includes('AGENTS.md 크기 초과')));
  assert.ok(errors.some((e) => e.includes('too-big/SKILL.md: 크기 초과')));
  assert.ok(errors.some((e) => e.includes('.cursor/rules/')));
});

test('tools/dev 사용법 누락, 하드코딩 슬러그, 없는 훅/스크립트를 잡는다', () => {
  const root = studio({
    'projects/demo/game/project.godot': '',
    'tools/dev/good.mjs': '// 사용법: node tools/dev/good.mjs <slug>\nconsole.log(1);\n',
    'tools/dev/no-usage.mjs': 'console.log(1);\n',
    'tools/dev/fixed.mjs': "// 사용법: node tools/dev/fixed.mjs\nconst x = 'projects/demo/game';\n",
    '.cursor/hooks.json': JSON.stringify({ hooks: { preToolUse: [{ command: 'node .cursor/hooks/missing.mjs' }] } }),
  });
  const { errors, report } = validateStudio(root, {});
  assert.deepEqual(report.devTools, ['tools/dev/fixed.mjs', 'tools/dev/good.mjs']);
  assert.ok(errors.some((e) => e.includes('no-usage.mjs')));
  assert.ok(errors.some((e) => e.includes('fixed.mjs') && e.includes('demo')));
  assert.ok(errors.some((e) => e.includes('missing.mjs')));
});
