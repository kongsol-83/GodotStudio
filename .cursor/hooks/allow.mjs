import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const NODE_E = /^node -e "([^"$`\r\n]*)"$/;
const NODE_E_HEAD = /^node -e\b/;

export const NODE_E_HINT =
  'node -e 코드에 큰따옴표, $, 백틱, 줄바꿈이 있으면 PowerShell 이 코드를 망가뜨립니다. ' +
  'node -e "..." 안에는 작은따옴표만 쓰는 한 줄 코드를 넣거나, scratch/<이름>.mjs 를 편집 도구로 만들어 node scratch/<이름>.mjs 로 실행하세요.';

export const REMOVE_HINT =
  '실행 구간에서는 projects, tools, templates, .cursor, .cache, .git 아래와 저장소 루트를 셸로 지우지 않습니다. ' +
  '파일 하나면 편집 도구의 삭제를 쓰세요. 폴더를 지워야 하면 지우지 말고 이유를 decisions.md 에 남기세요.';

const RM_CMD = /^(Remove-Item|rm|del|ri|rmdir|rd|erase)$/i;
const RM_PROTECTED = new Set(['.git', '.cursor', '.cache', 'node_modules', 'tools', 'templates', 'projects', '.', '*']);

function slash(p) {
  return String(p).replace(/\\/g, '/').replace(/\/+$/, '');
}

function isProtected(arg, root) {
  let p = slash(arg.replace(/^["']|["']$/g, ''));
  if (p.includes('$')) return false;
  const base = slash(root).toLowerCase();
  if (/^[a-z]:\//i.test(p) || p.startsWith('/')) {
    const lower = p.toLowerCase();
    if (lower === base) return true;
    if (!lower.startsWith(base + '/')) return false;
    p = p.slice(base.length + 1);
  }
  const segments = p.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0 || segments.includes('..')) return true;
  return RM_PROTECTED.has(segments[0].toLowerCase());
}

function removesProtected(text, root) {
  const stages = text.split(/&&|\|\||[;|\r\n]/).map((s) => s.trim());
  return stages.some((stage, i) => {
    const tokens = stage.split(/\s+/);
    if (!RM_CMD.test(tokens[0])) return false;
    const paths = tokens.slice(1).filter((t) => !t.startsWith('-'));
    if (paths.length === 0) return i > 0;
    return paths.some((p) => isProtected(p, root));
  });
}

/**
 * 막는 것은 둘뿐이다. PowerShell 이 망가뜨리는 node -e 는 deny, 보호 폴더를 지우는 명령은 ask.
 * @returns {'allow'|'ask'|'deny'}
 */
export function decide(command, { root = ROOT } = {}) {
  const text = String(command ?? '').trim();
  if (NODE_E_HEAD.test(text)) return NODE_E.test(text) ? 'allow' : 'deny';
  if (removesProtected(text, root)) return 'ask';
  return 'allow';
}
