import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EDIT_TOOLS = new Set(['Write', 'StrReplace', 'Edit', 'MultiEdit', 'Delete', 'EditNotebook']);
const ENGINE_FILE = /\.(tscn|scn|tres|res)$/i;
const STUDIO_OWNED = {
  'spend.json': '유료 지출 상한과 기록은 npm run spend / npm run art 만 씁니다.',
};

function normalize(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\/([a-z]:)/i, '$1');
}

export function targetPath(toolInput) {
  return normalize(toolInput?.file_path ?? toolInput?.path ?? toolInput?.target_file ?? '');
}

function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}

export function isEditorRunning(slug, root = ROOT) {
  const file = path.join(root, 'projects', slug, '.studio', 'editor.json');
  if (!existsSync(file)) return false;
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'));
    return pidAlive(state?.pid);
  } catch {
    return false;
  }
}

/**
 * 에디터가 떠 있는 프로젝트의 씬/리소스/project.godot 직접 쓰기와 spend.json 직접 수정을 막는다.
 * 에디터가 꺼져 있으면 씬/리소스 텍스트 편집을 허용한다.
 * @returns {{permission: 'allow'|'deny', reason?: string}}
 */
export function decideEdit(toolName, toolInput, { root = ROOT, editorRunning } = {}) {
  if (!EDIT_TOOLS.has(toolName)) return { permission: 'allow' };
  const p = targetPath(toolInput);
  const game = p.match(/(?:^|\/)projects\/([^/]+)\/game\/(.+)$/i);
  if (game) {
    const [, slug, inner] = game;
    if (/^addons\//i.test(inner)) return { permission: 'allow' };
    if (/^project\.godot$/i.test(inner) || ENGINE_FILE.test(inner)) {
      const running = editorRunning !== undefined ? Boolean(editorRunning) : isEditorRunning(slug, root);
      if (running) {
        return {
          permission: 'deny',
          reason: `${inner} 은 현재 실행 중인 Godot 에디터가 들고 있는 파일입니다. 파일 도구로 덮으면 에디터 메모리와 충돌합니다. godot-ai MCP 로 수정하거나 에디터를 닫고 수정하세요.`,
        };
      }
    }
  }
  const studio = p.match(/(?:^|\/)projects\/[^/]+\/\.studio\/([^/]+)$/i);
  const owner = studio && STUDIO_OWNED[studio[1].toLowerCase()];
  if (owner) return { permission: 'deny', reason: owner };
  return { permission: 'allow' };
}
