const EDIT_TOOLS = new Set(['Write', 'StrReplace', 'Edit', 'MultiEdit', 'Delete', 'EditNotebook']);
const ENGINE_FILE = /\.(tscn|scn|tres|res)$/i;
const STUDIO_OWNED = {
  'ledger.json': '원장은 node tools/ledger.mjs 만 씁니다.',
  'check.json': '정적 검사 결과는 npm run check 만 씁니다. 유닛 통과가 이 파일로 정해집니다. 떨어진 항목을 고친 뒤 검사를 다시 돌리세요.',
};

function normalize(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1');
}

export function targetPath(toolInput) {
  return normalize(toolInput?.file_path ?? toolInput?.path ?? toolInput?.target_file ?? '');
}

/** @returns {{permission: 'allow'|'deny', reason?: string}} */
export function decideEdit(toolName, toolInput) {
  if (!EDIT_TOOLS.has(toolName)) return { permission: 'allow' };
  const p = targetPath(toolInput);
  const game = p.match(/(?:^|\/)projects\/[^/]+\/game\/(.+)$/i);
  if (game) {
    const inner = game[1];
    if (/^addons\//i.test(inner)) return { permission: 'allow' };
    if (/^project\.godot$/i.test(inner) || ENGINE_FILE.test(inner)) {
      return {
        permission: 'deny',
        reason: `${inner} 은 에디터가 들고 있는 파일입니다. 파일 도구로 쓰면 에디터의 메모리 상태와 어긋납니다. godot-ai MCP 로 고치세요(에디터가 꺼진 스캐폴드 단계는 tools/scaffold.mjs 가 씁니다).`,
      };
    }
  }
  const studio = p.match(/(?:^|\/)projects\/[^/]+\/\.studio\/([^/]+)$/i);
  const owner = studio && STUDIO_OWNED[studio[1].toLowerCase()];
  if (owner) return { permission: 'deny', reason: owner };
  return { permission: 'allow' };
}
