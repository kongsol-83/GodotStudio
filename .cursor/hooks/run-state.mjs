import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { briefProblems, parseBrief } from '../../tools/lib/research.mjs';

export { archiveHandoff } from '../../tools/lib/handoff.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CONTINUE_ACTIONS = new Set(['build', 'research', 'switch-approach', 'plan', 'stop']);
export const NO_PROGRESS_LIMIT = 5;

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function activeRuns(root = ROOT) {
  const dir = path.join(root, 'projects');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((slug) => ({ slug, ledger: readJson(path.join(dir, slug, '.studio', 'ledger.json')) }))
    .filter(({ ledger }) => ledger?.run?.active)
    .map(({ slug, ledger }) => ({ slug, run: ledger.run, ledger }));
}

export function ledgerCli(args) {
  const r = spawnSync('node', ['tools/ledger.mjs', ...args], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  try {
    return { code: r.status, out: JSON.parse(r.stdout) };
  } catch {
    return { code: r.status, out: null, err: r.stderr };
  }
}

export function boundRun(conversationId, root = ROOT) {
  return activeRuns(root).find(({ run }) => run.conversationId && run.conversationId === conversationId) ?? null;
}

export function subagentRun(payload, root = ROOT) {
  const runs = activeRuns(root);
  const ids = [payload.parent_conversation_id, payload.conversation_id].filter(Boolean);
  return runs.find(({ run }) => ids.includes(run.conversationId)) ?? (runs.length === 1 ? runs[0] : null);
}

export function roster(root = ROOT) {
  return readJson(path.join(root, 'studio.config.json'))?.roster ?? [];
}

export function followupFor(slug, next) {
  const files = [`projects/${slug}/.studio/handoff.md`];
  let detail = next.action;
  if (next.unit) {
    files.unshift(`projects/${slug}/design/units/${next.unit}.md`);
    const facts = [`상태 ${next.status}`, `시도 ${next.attempts}`];
    if (next.lastFailed?.length) facts.push(`최근 실패 ${next.lastFailed.join(', ')}`);
    detail = `${next.action} ${next.unit} (${facts.join(', ')})`;
    files.push(...(next.research ?? []));
    if (next.action === 'research') {
      const missing = (next.missing ?? []).map((m) => `${m.file}${m.problems?.length ? ` (형식 문제: ${m.problems.join(' / ')})` : ''} — ${m.question}`);
      detail += `. 준비되지 않은 조사 브리프 ${missing.join('; ')}. 브리프마다 gds-researcher 에게 맡기세요. 브리프가 형식 검사를 통과하면 원장이 ${next.then ?? 'build'} 를 냅니다`;
    } else if (next.action === 'switch-approach') {
      files.push(`projects/${slug}/.studio/check.json`);
      detail += `. 반복해서 떨어진 항목 ${(next.repeatedItems ?? []).join(', ') || '-'}, 지난 접근 ${(next.approaches ?? []).join(' → ') || '-'}. gds-tech-director 에게 이 기록과 조사 브리프를 넘겨 새 접근을 받으세요`;
    } else if (next.roles?.length) {
      detail += `. 맡길 역할(순서대로) ${next.roles.map((role, i) => role ?? `${next.needs?.[i]}(맡을 역할 없음)`).join(' → ')}`;
    }
  } else if (next.action === 'stop') {
    detail = `stop (${next.why}; blocked ${JSON.stringify(next.blocked ?? [])}). run-stop 을 돌리고 통과한 유닛 수, blocked 와 이유, [CD 영역] 결정을 알린 뒤 끝내세요`;
  } else if (next.action === 'plan') {
    files.unshift(`projects/${slug}/design/gdd/scope.md`, `projects/${slug}/.studio/open-questions.md`);
    detail = `plan ${next.milestone} (${next.from} 의 유닛이 모두 통과). gds-game-director 에게 ${next.milestone} 의 GDD 장과 유닛 계약을, 이어서 gds-tech-director 에게 인터페이스와 데이터 표를 맡기고 npm run ledger -- advance ${slug} 로 넘기세요. CD 확인을 기다리지 않습니다`;
  }
  return `GodoStudio /gds-run ${slug} 계속. 원장의 다음 할 일: ${detail}. 읽을 것: ${files.join(', ')}. CD 에게 묻지 말고 gds-run 스킬의 표에서 이 action 의 행대로 진행하세요. 절차가 기억나지 않으면 .cursor/skills/gds-run/SKILL.md 를 다시 읽으세요. 다음 할 일은 매번 npm run ledger -- next ${slug} 로 다시 확인하세요.`;
}

export function signature(next) {
  return [next.action, next.milestone ?? '', next.unit ?? '', next.status ?? '', next.attempts ?? ''].join('|');
}

export function expectsHandoff(ledger, payload, list = roster()) {
  const building = (ledger?.units ?? []).filter((u) => u.milestone === ledger.run?.milestone && u.status === 'building');
  const roleOf = (need) => list.find((r) => r.specialty === need)?.role;
  const makers = new Set(building.flatMap((u) => [u.owner, ...(u.needs ?? []).map(roleOf)]).filter(Boolean));
  const type = String(payload.subagent_type ?? '');
  if (makers.has(type)) return true;
  return !type.startsWith('gds-') && [...makers].some((role) => String(payload.task ?? '').includes(`${role}.md`));
}

export function handoffRequest(slug) {
  return `인계가 빠졌습니다. projects/${slug}/.studio/handoff.md 를 .cursor/skills/gds-run/maker.md 의 인계 형식으로 다시 쓰세요. 첫 줄 형식을 지키세요. 다른 작업은 하지 마세요.`;
}

const BRIEF_PATH = /(?:^|[\\/])projects[\\/]([a-z][a-z0-9-]*)[\\/]design[\\/]research[\\/]([a-z][a-z0-9-]*)\.md$/i;
const BRIEF_IN_TASK = /projects[\\/]([a-z][a-z0-9-]*)[\\/]design[\\/]research[\\/]([a-z][a-z0-9-]*)\.md/gi;
export const RESEARCH_REWRITES = 2;

export function isResearcher(payload) {
  const type = String(payload.subagent_type ?? '');
  return type === 'gds-researcher' || (!type.startsWith('gds-') && String(payload.task ?? '').includes('gds-researcher.md'));
}

export function researchBriefs(payload, root = ROOT) {
  const startedAt = Date.now() - Number(payload.duration_ms ?? 0);
  const found = new Map();
  const add = (slug, id) => found.set(`${slug}/${id}`, { slug, id });
  for (const f of payload.modified_files ?? []) {
    const m = String(f).match(BRIEF_PATH);
    if (m) add(m[1], m[2]);
  }
  for (const m of String(payload.task ?? '').matchAll(BRIEF_IN_TASK)) add(m[1], m[2]);
  const projects = path.join(root, 'projects');
  for (const slug of !found.size && existsSync(projects) ? readdirSync(projects) : []) {
    const dir = path.join(projects, slug, 'design', 'research');
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
      if (statSync(path.join(dir, name)).mtimeMs >= startedAt) add(slug, name.slice(0, -3));
    }
  }
  return [...found.values()].map(({ slug, id }) => {
    const file = path.join(projects, slug, 'design', 'research', `${id}.md`);
    const base = { slug, id, file: `projects/${slug}/design/research/${id}.md` };
    if (!existsSync(file)) return { ...base, absent: true, problems: [] };
    const brief = parseBrief(readFileSync(file, 'utf8'));
    return { ...base, absent: false, problems: briefProblems(brief, { id }) };
  });
}

export function researchEntries(payload, briefs, at = new Date().toISOString()) {
  const bySlug = new Map();
  for (const b of briefs) bySlug.set(b.slug, [...(bySlug.get(b.slug) ?? []), b]);
  return [...bySlug].map(([slug, list]) => ({
    slug,
    entry: {
      at,
      briefs: list.map((b) => b.id),
      durationMs: payload.duration_ms ?? null,
      problems: list.reduce((n, b) => n + b.problems.length + (b.absent ? 1 : 0), 0),
      loop: Number(payload.loop_count ?? 0),
    },
  }));
}

export function researchFollowup(payload, briefs) {
  if (payload.status !== 'completed' || Number(payload.loop_count ?? 0) >= RESEARCH_REWRITES) return null;
  const absent = briefs.filter((b) => b.absent);
  if (!briefs.length || absent.length) {
    if (!briefs.length && payload.duration_ms == null) return null;
    const where = absent.length ? absent.map((b) => b.file).join(', ') : 'projects/<slug>/design/research/<id>.md';
    return `조사 브리프가 없습니다. 메시지로만 돌려준 답은 다음 역할이 읽지 못합니다. 맡은 질문의 브리프를 ${where} 에 .cursor/skills/gds-research/SKILL.md 의 형식으로 쓰세요. 찾지 못했으면 "못 찾은 것" 에 찾아본 자리를 적으세요.`;
  }
  const bad = briefs.filter((b) => b.problems.length);
  if (!bad.length) return null;
  return `조사 브리프가 형식 검사에 떨어졌습니다. 아래만 고치세요. 조사를 더 하지 말고, 출처를 댈 수 없는 발견은 [추정] 으로 내리거나 지우세요.\n${bad.map((b) => `${b.file}: ${b.problems.join(' / ')}`).join('\n')}`;
}
