import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { criteriaFingerprint, listContracts, MOVED_FROM, readContract, stripMarkers } from './contract.mjs';

export const STATUSES = ['planned', 'building', 'passed', 'blocked', 'cut'];
export const TRANSITIONS = {
  planned: ['building', 'cut'],
  building: ['building', 'passed', 'blocked', 'cut'],
  blocked: ['building', 'cut'],
  passed: [],
  cut: [],
};
export const STREAK = 2;

export class LedgerError extends Error {}

export function emptyLedger(slug) {
  return { version: 1, slug, lock: null, run: null, units: [], spend: { cap: null, currency: 'USD', total: 0, entries: [] }, milestones: {} };
}

export function loadLedger(p) {
  return existsSync(p.ledger) ? JSON.parse(readFileSync(p.ledger, 'utf8')) : emptyLedger(p.slug);
}

export function saveLedger(p, ledger) {
  mkdirSync(path.dirname(p.ledger), { recursive: true });
  const tmp = `${p.ledger}.tmp`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2) + '\n');
  renameSync(tmp, p.ledger);
}

export function getUnit(ledger, id) {
  const u = ledger.units.find((x) => x.id === id);
  if (!u) throw new LedgerError(`원장에 유닛이 없습니다: ${id}`);
  return u;
}

export function transition(unit, to, note = '') {
  if (!TRANSITIONS[unit.status]?.includes(to)) {
    throw new LedgerError(`${unit.id}: ${unit.status} -> ${to} 전이는 허용되지 않습니다`);
  }
  unit.history.push({ at: new Date().toISOString(), from: unit.status, to, note });
  unit.status = to;
}

export function newUnit(contract) {
  return {
    id: contract.meta.id,
    kind: contract.meta.kind ?? 'feature',
    cause: contract.meta.cause ?? null,
    milestone: contract.meta.milestone,
    deps: contract.meta.deps ?? [],
    gdd: contract.meta.gdd ?? null,
    needs: contract.meta.needs ?? [],
    owner: null,
    status: 'planned',
    attempts: 0,
    approaches: [],
    attemptLog: [],
    needsApproachSwitch: false,
    history: [],
  };
}

export function syncUnits(ledger, unitsDir) {
  const added = [];
  for (const id of listContracts(unitsDir)) {
    const c = readContract(unitsDir, id);
    const existing = ledger.units.find((u) => u.id === id);
    if (!existing) {
      ledger.units.push(newUnit(c));
      added.push(id);
    } else {
      existing.kind = c.meta.kind ?? existing.kind;
      existing.cause = c.meta.cause ?? existing.cause ?? null;
      existing.deps = c.meta.deps ?? existing.deps;
      existing.needs = c.meta.needs ?? existing.needs;
      existing.milestone = c.meta.milestone ?? existing.milestone;
      existing.gdd = c.meta.gdd ?? existing.gdd;
    }
  }
  return added;
}

export function lockedCriteria(ledger, unitsDir, milestone) {
  const out = {};
  for (const id of listContracts(unitsDir)) {
    const c = readContract(unitsDir, id);
    if (c.meta.milestone === milestone) out[id] = criteriaFingerprint(c);
  }
  return out;
}

export function criteriaViolations(ledger, unitsDir) {
  if (!ledger.lock?.criteria) return [];
  const all = [];
  for (const id of listContracts(unitsDir)) {
    const c = readContract(unitsDir, id);
    for (const cr of c.criteria) all.push({ unit: id, id: cr.id, text: cr.text, from: cr.text.match(MOVED_FROM)?.[1] ?? null });
  }
  const problems = [];
  for (const [unit, criteria] of Object.entries(ledger.lock.criteria)) {
    for (const [cid, text] of Object.entries(criteria)) {
      const same = all.find((x) => x.unit === unit && x.id === cid && stripMarkers(x.text) === stripMarkers(text));
      const moved = all.find((x) => x.from === `${unit}.${cid}` && stripMarkers(x.text) === stripMarkers(text));
      if (!same && !moved) problems.push(`${unit}.${cid} 가 빠지거나 문장이 바뀌었습니다. 잠긴 문장: ${text}`);
    }
  }
  return problems;
}

export function depsPassed(ledger, unit) {
  return unit.deps.every((d) => ledger.units.find((u) => u.id === d)?.status === 'passed');
}

export function needRoles(unit, roster = []) {
  return (unit.needs ?? []).map((need) => roster.find((r) => r.specialty === need)?.role ?? null);
}

export function unitRoles(unit, roster = []) {
  return [...new Set([unit.owner, ...needRoles(unit, roster)].filter(Boolean))];
}

export function unusedRoles(roster, units) {
  const used = new Set(units.flatMap((u) => unitRoles(u, roster)));
  return roster.filter((r) => !r.director && !used.has(r.role)).map((r) => r.role);
}

export function parseLadder(scopeText) {
  const lines = String(scopeText ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+마일스톤\s*사다리/.test(l));
  if (start < 0) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    const m = line.match(/^\|\s*(M\d+)\b/);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

export function nextAction(ledger, roster = [], ladder = []) {
  if (!ledger.run?.active) return { action: 'idle', why: '활성 실행이 없습니다' };
  const ms = ledger.run.milestone;
  const mine = ledger.units.filter((u) => u.milestone === ms);
  for (const status of ['building', 'planned']) {
    for (const u of mine.filter((x) => x.status === status)) {
      if (status === 'planned' && !depsPassed(ledger, u)) continue;
      const next = { unit: u.id, status: u.status, owner: u.owner, needs: u.needs, roles: needRoles(u, roster), attempts: u.attempts, lastFailed: u.attemptLog.at(-1)?.failedItems ?? [] };
      if (status === 'building' && u.needsApproachSwitch) return { action: 'switch-approach', ...next, repeatedItems: u.repeatedItems ?? [], approaches: u.approaches };
      return { action: 'build', ...next };
    }
  }
  if (mine.length && mine.every((u) => ['passed', 'cut'].includes(u.status))) {
    const i = ladder.indexOf(ms);
    if (i >= 0 && i < ladder.length - 1) return { action: 'plan', milestone: ladder[i + 1], from: ms };
    if (i < 0) return { action: 'stop', done: false, milestone: ms, why: `scope.md 의 ## 마일스톤 사다리 표에서 ${ms} 를 찾지 못해 다음 마일스톤을 정할 수 없습니다` };
    return { action: 'stop', done: true, milestone: ms, why: `마일스톤 사다리의 마지막(${ms})까지 통과했습니다` };
  }
  return {
    action: 'stop',
    done: false,
    why: '할 수 있는 유닛이 없습니다',
    blocked: mine.filter((u) => u.status === 'blocked').map((u) => u.id),
    waitingOnDeps: mine.filter((u) => u.status === 'planned').map((u) => ({ id: u.id, deps: u.deps })),
  };
}

export function planPending(ledger, ladder = []) {
  const milestone = ledger.run?.milestone ?? ledger.lock?.milestone;
  if (!milestone) return false;
  return nextAction({ ...ledger, run: { active: true, milestone } }, [], ladder).action === 'plan';
}

export function normalizeApproach(text) {
  return String(text ?? '').toLowerCase().replace(/[\s.,!?·]+/g, ' ').trim();
}

export function recordAttempt(unit, { approach, verdict, failedItems, checkedAt }) {
  unit.attempts += 1;
  unit.attemptLog.push({ n: unit.attempts, at: new Date().toISOString(), approach: approach ?? unit.approaches.at(-1) ?? null, verdict, failedItems, checkedAt });
  const last = unit.attemptLog.slice(-STREAK);
  if (verdict === 'FAIL' && last.length === STREAK && last.every((a) => a.verdict === 'FAIL' && a.approach === last[0].approach)) {
    const repeated = last[0].failedItems.filter((i) => last.every((a) => a.failedItems.includes(i)));
    unit.needsApproachSwitch = repeated.length > 0;
    unit.repeatedItems = repeated;
  } else if (verdict !== 'FAIL') {
    unit.needsApproachSwitch = false;
    unit.repeatedItems = [];
  }
}

export function submitVerdict(result, unitId) {
  const pending = (result.items?.IFACE?.pending ?? []).filter((i) => i.unit === unitId);
  const failedItems = pending.length && !result.failedItems.includes('IFACE') ? [...result.failedItems, 'IFACE'] : result.failedItems;
  return { verdict: failedItems.length ? 'FAIL' : 'PASS', failedItems, pending };
}

export function registerApproach(unit, approach) {
  const norm = normalizeApproach(approach);
  if (!norm) throw new LedgerError('접근을 한 문장으로 적으세요(--approach)');
  if (unit.approaches.some((a) => normalizeApproach(a) === norm)) {
    throw new LedgerError(`${unit.id}: 이미 시도한 접근입니다. 시도 기록에 없는 새 접근만 받습니다: ${approach}`);
  }
  unit.approaches.push(approach);
  unit.needsApproachSwitch = false;
}

export function parseSpendCap(scopeText) {
  const line = scopeText.split(/\r?\n/).find((l) => /유료\s*에셋\s*예산/.test(l));
  if (!line) return null;
  if (/없음|none/i.test(line)) return 0;
  const m = line.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}
