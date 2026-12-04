export function stripStudioOnly(projectGodot) {
  return projectGodot
    .split(/\r?\n/)
    .filter((l) => !/^_mcp_game_helper=/.test(l))
    .join('\n')
    .replace(/^enabled=PackedStringArray\(([^)]*)\)$/m, (_, inner) => {
      const kept = inner.split(',').map((s) => s.trim()).filter((s) => s && !s.includes('godot_ai'));
      return `enabled=PackedStringArray(${kept.join(', ')})`;
    });
}
