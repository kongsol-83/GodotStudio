import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide } from '../.cursor/hooks/allow.mjs';
import { decideEdit } from '../.cursor/hooks/guard.mjs';

test('셸 훅은 깨지는 node -e 를 막고 나머지 명령은 지나가게 둔다', () => {
  assert.equal(decide('npm run check -- my-game'), 'allow');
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
  assert.equal(d('Remove-Item -Recurse c:\\users\\me\\godostudio\\.agents'), 'ask');
  assert.equal(d('Remove-Item -Recurse c:\\users\\me\\godostudio\\.cursor'), 'ask');
  assert.equal(d('Remove-Item -Recurse C:\\Users\\me\\GodoStudio'), 'ask');
  assert.equal(d('Remove-Item -Recurse *'), 'ask');
  assert.equal(d('npm run check -- demo; Remove-Item -Recurse templates'), 'ask');
  assert.equal(d('Get-ChildItem projects | Remove-Item -Recurse'), 'ask');
});

test('에디터 실행 중에는 씬/리소스/project.godot 직접 쓰기를 막고, 꺼져 있으면 허용한다', () => {
  const running = (file_path, tool = 'Write') => decideEdit(tool, { file_path }, { editorRunning: true }).permission;
  const stopped = (file_path, tool = 'Write') => decideEdit(tool, { file_path }, { editorRunning: false }).permission;

  assert.equal(running('c:\\Users\\x\\GodoStudio\\projects\\demo\\game\\units\\a\\a.tscn'), 'deny');
  assert.equal(running('/c:/Users/x/GodoStudio/projects/demo/game/project.godot'), 'deny');
  assert.equal(running('projects/demo/game/theme.tres'), 'deny');
  assert.equal(running('projects/demo/game/units/a/a.gd'), 'allow');
  assert.equal(running('projects/demo/game/addons/x/y.tscn'), 'allow');

  assert.equal(stopped('projects/demo/game/units/a/a.tscn'), 'allow');
  assert.equal(stopped('projects/demo/game/project.godot'), 'allow');
  assert.equal(stopped('projects/demo/game/theme.tres'), 'allow');

  assert.equal(stopped('projects/demo/.studio/spend.json'), 'deny');
  assert.equal(stopped('projects/demo/.studio/spend.json', 'Delete'), 'deny');
  assert.equal(stopped('projects/demo/.studio/check.json'), 'allow');
  assert.equal(decideEdit('Read', { file_path: 'projects/demo/game/a.tscn' }, { editorRunning: true }).permission, 'allow');
});
