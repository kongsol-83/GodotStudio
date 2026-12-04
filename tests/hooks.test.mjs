import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide } from '../.cursor/hooks/allow.mjs';
import { decideEdit } from '../.cursor/hooks/guard.mjs';

test('셸 훅은 깨지는 node -e 를 막고 나머지 명령은 지나가게 둔다', () => {
  assert.equal(decide('npm run check -- my-game'), 'allow');
  assert.equal(decide('npm run ledger -- block demo dash --reason "LINT 가 두 번 떨어졌다(접근: 직접 이동 → 물리)"'), 'allow');
  assert.equal(decide('Get-ChildItem -Force scratch | Select-Object Name, LastWriteTime'), 'allow');
  assert.equal(decide("node -e \"console.log('x')\""), 'allow');
  assert.equal(decide('node -e "console.log("x")"'), 'deny');
  assert.equal(decide('node -e "console.log(`$x`)"'), 'deny');
});

test('보호 폴더를 지우는 명령은 묻게 하고, 그 밖의 삭제는 지나가게 둔다', () => {
  const root = 'C:\\Users\\me\\GodoStudio';
  const d = (command) => decide(command, { root });
  assert.equal(d('Remove-Item -Recurse scratch/tmp'), 'allow');
  assert.equal(d('Remove-Item "$env:TEMP\\gds-commit-msg.txt"'), 'allow');
  assert.equal(d('Remove-Item C:\\Users\\me\\other\\projects -Recurse'), 'allow');
  assert.equal(d('Remove-Item -Recurse projects/demo'), 'ask');
  assert.equal(d('Remove-Item -Recurse -Force .\\projects\\demo'), 'ask');
  assert.equal(d('rm -r "tools/lib"'), 'ask');
  assert.equal(d('Remove-Item -Recurse scratch/../projects/demo'), 'ask');
  assert.equal(d('Remove-Item -Recurse c:\\users\\me\\godostudio\\.cursor'), 'ask');
  assert.equal(d('Remove-Item -Recurse C:\\Users\\me\\GodoStudio'), 'ask');
  assert.equal(d('Remove-Item -Recurse *'), 'ask');
  assert.equal(d('npm run check -- demo; Remove-Item -Recurse templates'), 'ask');
  assert.equal(d('Get-ChildItem projects | Remove-Item -Recurse'), 'ask');
});

test('씬, 리소스, project.godot, 원장, 정적 검사 결과 직접 쓰기를 막는다', () => {
  const w = (file_path, tool = 'Write') => decideEdit(tool, { file_path }).permission;
  assert.equal(w('c:\\Users\\x\\GodoStudio\\projects\\demo\\game\\units\\a\\a.tscn'), 'deny');
  assert.equal(w('/c:/Users/x/GodoStudio/projects/demo/game/project.godot'), 'deny');
  assert.equal(w('projects/demo/game/theme.tres'), 'deny');
  assert.equal(w('projects/demo/.studio/ledger.json'), 'deny');
  assert.equal(w('projects/demo/.studio/check.json'), 'deny');
  assert.equal(w('projects/demo/.studio/check.json', 'Delete'), 'deny');
  assert.equal(w('projects/demo/.studio/handoff.md'), 'allow');
  assert.equal(w('projects/demo/.studio/decisions.md'), 'allow');
  assert.equal(w('projects/demo/game/units/a/a.gd'), 'allow');
  assert.equal(w('projects/demo/game/data/a.csv'), 'allow');
  assert.equal(w('projects/demo/game/addons/x/y.tscn'), 'allow');
  assert.equal(w('templates/godot-2d/core/main.tscn'), 'allow');
  assert.equal(decideEdit('Read', { file_path: 'projects/demo/game/a.tscn' }).permission, 'allow');
});
