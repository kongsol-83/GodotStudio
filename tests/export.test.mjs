import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stripStudioOnly } from '../tools/lib/export-strip.mjs';

test('출시 사본에서 게임 헬퍼와 스튜디오 전용 플러그인을 뺀다', () => {
  const src = '[autoload]\n\nStudioData="*res://core/studio_data.gd"\n_mcp_game_helper="*res://addons/godot_ai/runtime/game_helper.gd"\n\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/godot_ai/plugin.cfg", "res://addons/other/plugin.cfg")\n';
  const out = stripStudioOnly(src);
  assert.doesNotMatch(out, /_mcp_game_helper/);
  assert.doesNotMatch(out, /godot_ai/);
  assert.match(out, /StudioData=/);
  assert.match(out, /enabled=PackedStringArray\("res:\/\/addons\/other\/plugin\.cfg"\)/);
});
