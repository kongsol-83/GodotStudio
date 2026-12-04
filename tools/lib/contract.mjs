import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const KEY = /\b[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+\b/g;
export const BRIEF_ID = /^[a-z][a-z0-9-]{1,60}$/;
export const FIX_CAUSES = ['defect', 'change'];
export const IFACE_FIELDS = ['signals', 'probes', 'scenes', 'inputs'];
export const SUPERSEDED = /\(대체:\s*([\w.-]+)\)/;
export const MOVED_FROM = /\(from:\s*([\w.-]+)\)/;
const MARKERS = /\s*\((?:from|대체):\s*[\w.-]+\)\s*/g;

export function stripMarkers(text) {
  return String(text ?? '').replace(MARKERS, ' ').replace(/\s+/g, ' ').trim();
}

function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    const raw = kv[2].trim();
    meta[kv[1]] = raw.startsWith('[') ? raw.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean) : raw;
  }
  return { meta, body: text.slice(m[0].length) };
}

export function parseContract(text) {
  const { meta, body } = parseFrontmatter(text);
  const sections = {};
  let current = null;
  let title = '';
  for (const line of body.split(/\r?\n/)) {
    const h1 = line.match(/^#\s+(.+)/);
    const h2 = line.match(/^##\s+(.+)/);
    if (h1 && !title) title = h1[1].trim();
    else if (h2) {
      current = h2[1].trim();
      sections[current] = [];
    } else if (current) sections[current].push(line);
  }
  const criteria = [];
  for (const line of sections['완료 조건'] ?? []) {
    const m = line.match(/^\s*-\s*(C\d+)\s+(.+)$/);
    if (m) criteria.push({ id: m[1], text: m[2].trim(), supersededBy: m[2].match(SUPERSEDED)?.[1] ?? null });
  }
  const tunables = [...new Set(((sections['조정값'] ?? []).join(' ').match(KEY) ?? []).filter((k) => !k.endsWith('.csv')))];
  const interfaceText = (sections['인터페이스'] ?? []).join('\n').trim();
  const research = [];
  for (const line of sections['조사'] ?? []) {
    const m = line.match(/^\s*-\s*([^\s:]+)\s*:\s*(.*)$/);
    if (m) research.push({ id: m[1], question: m[2].trim() });
  }
  return { meta, title, sections, criteria, tunables, interface: interfaceText, research };
}

export function contractIssues(contract, { valueKeys } = {}) {
  const issues = [];
  if (!contract.meta.id) issues.push('frontmatter 에 id 가 없습니다');
  if (!contract.meta.milestone) issues.push('frontmatter 에 milestone 이 없습니다');
  if (!Array.isArray(contract.meta.needs) || contract.meta.needs.length === 0) issues.push('frontmatter 에 needs(필요 전문성)가 없습니다');
  if (!contract.interface) issues.push('## 인터페이스 가 비어 있습니다');
  if (contract.meta.cause && !FIX_CAUSES.includes(contract.meta.cause)) issues.push(`cause 는 ${FIX_CAUSES.join(' 또는 ')} 입니다(수정 유닛이 계약대로 돌지 않아 생겼으면 defect, CD 가 설계를 바꿔 생겼으면 change)`);
  for (const f of IFACE_FIELDS) {
    if (f in contract.meta && !Array.isArray(contract.meta[f])) issues.push(`frontmatter 의 ${f} 는 [a, b] 형식의 목록입니다(없으면 [])`);
  }
  if (contract.criteria.length === 0) issues.push('## 완료 조건 에 "- C1 ..." 형식의 항목이 없습니다');
  const ids = new Set();
  for (const c of contract.criteria) {
    if (ids.has(c.id)) issues.push(`${c.id} 가 중복입니다`);
    ids.add(c.id);
  }
  if (valueKeys) for (const k of contract.tunables) if (!valueKeys.has(k)) issues.push(`조정값 ${k} 가 데이터 표에 없습니다`);
  const asked = new Set();
  for (const r of contract.research) {
    if (!BRIEF_ID.test(r.id)) issues.push(`## 조사 의 ${r.id} 는 브리프 id 로 쓸 수 없습니다. 소문자, 숫자, - 만 씁니다`);
    if (!r.question) issues.push(`## 조사 의 ${r.id} 에 질문이 없습니다("- <id>: <알아낼 것>")`);
    if (asked.has(r.id)) issues.push(`## 조사 의 ${r.id} 가 중복입니다`);
    asked.add(r.id);
  }
  return issues;
}

export function readContract(unitsDir, id) {
  const file = path.join(unitsDir, `${id}.md`);
  if (!existsSync(file)) return null;
  return { file, ...parseContract(readFileSync(file, 'utf8')) };
}

export function listContracts(unitsDir) {
  if (!existsSync(unitsDir)) return [];
  return readdirSync(unitsDir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
}

export function criteriaFingerprint(contract) {
  return Object.fromEntries(contract.criteria.map((c) => [c.id, c.text]));
}
