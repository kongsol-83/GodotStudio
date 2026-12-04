#!/usr/bin/env node
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

import { newestSourceMtime } from './lib/check.mjs';
import { emit, fail, main } from './lib/cli.mjs';
import { loadConfig, roleFor } from './lib/config.mjs';
import { createCheckpoint } from './lib/checkpoint.mjs';
import { readContract } from './lib/contract.mjs';
import { coreHash, designIssues, gddHash, openFor } from './lib/design.mjs';
import { fromRoot, rel } from './lib/env.mjs';
import { archiveHandoff } from './lib/handoff.mjs';
import { interfaceDeclared } from './lib/iface.mjs';
import {
  criteriaViolations,
  depsPassed,
  getUnit,
  LedgerError,
  loadLedger,
  lockedCriteria,
  nextAction,
  parseLadder,
  parseSpendCap,
  planPending,
  recordAttempt,
  registerApproach,
  saveLedger,
  STREAK,
  submitVerdict,
  syncUnits,
  transition,
  unusedRoles,
} from './lib/ledger.mjs';
import { listProjects, projectPaths, requireProject, sweepScratch } from './lib/project.mjs';
import { unitResearch, withResearch } from './lib/research.mjs';

function wrap(fn) {
  return async (args, flags) => {
    try {
      return await fn(args, flags);
    } catch (e) {
      if (e instanceof LedgerError) fail(e.message);
      throw e;
    }
  };
}

function open(slug) {
  const p = requireProject(slug);
  return { p, ledger: loadLedger(p) };
}

function lockState(p, ledger) {
  if (!ledger.lock) return { ok: false, why: '설계가 잠기지 않았습니다. /gds-kickoff 로 잠그세요' };
  const now = gddHash(p);
  if (now !== ledger.lock.gddHash) return { ok: false, why: 'GDD 가 잠근 뒤 바뀌어 잠금이 풀렸습니다. 변경분 인터뷰(/gds-kickoff)를 거쳐 다시 잠그세요' };
  return { ok: true, milestone: ledger.lock.milestone };
}

function roleExists(role) {
  const config = loadConfig();
  return config.roster.some((r) => r.role === role) || existsSync(fromRoot('.cursor', 'agents', `${role}.md`));
}

function ladderOf(p) {
  const scope = path.join(p.gdd, 'scope.md');
  return existsSync(scope) ? parseLadder(readFileSync(scope, 'utf8')) : [];
}

function upNext(p, ledger) {
  return withResearch(p, ledger, nextAction(ledger, loadConfig().roster, ladderOf(p)));
}

function sweep(p) {
  const busy = listProjects().filter((slug) => slug !== p.slug && loadLedger(projectPaths(slug)).run?.active);
  if (busy.length) return { removed: 0, skipped: `다른 프로젝트(${busy.join(', ')})의 실행이 scratch/ 를 쓰고 있어 비우지 않았습니다` };
  return { removed: sweepScratch().length };
}

function requireDeclared(p, units) {
  const missing = units.filter((u) => !['passed', 'cut'].includes(u.status) && !interfaceDeclared(readContract(p.units, u.id))).map((u) => u.id);
  if (!missing.length) return;
  fail(`계약 frontmatter 에 signals 와 probes 목록이 없습니다: ${missing.join(', ')}\n  이 유닛이 내는 신호와 여는 probe 를 signals: [a, b], probes: [x.y] 로 적으세요(없으면 []). 씬 ID 와 입력 액션이 있으면 scenes, inputs 도 적습니다. gds-tech-director 가 채웁니다`);
}

function requireCore(p, ledger) {
  if (!ledger.lock?.coreHash || coreHash(p) === ledger.lock.coreHash) return;
  fail('design/gdd/core.md 가 CD 가 확정한 뒤 바뀌었습니다. core.md 는 실행 구간이 고치지 않습니다. 되돌리고, 넣으려던 내용은 decisions.md 에 [CD 영역] 으로 남기세요. CD 가 바꾼 것이면 /gds-kickoff 의 변경분 인터뷰로 다시 잠그세요');
}

function requireResearch(p, u) {
  const { missing } = unitResearch(p, u);
  if (!missing.length) return;
  fail(`${u.id}: 조사 브리프가 없거나 형식이 맞지 않습니다. gds-researcher 에게 맡긴 뒤 다시 시작하세요:\n${missing.map((m) => `  ${m.file}: ${m.problems.length ? m.problems.join(' / ') : `없음. 알아낼 것: ${m.question}`}`).join('\n')}`);
}

async function init([slug]) {
  const p = requireProject(slug);
  if (existsSync(p.ledger)) return emit({ exists: rel(p.ledger) });
  const ledger = loadLedger(p);
  syncUnits(ledger, p.units);
  saveLedger(p, ledger);
  emit({ created: rel(p.ledger), units: ledger.units.map((u) => u.id) });
}

async function sync([slug]) {
  const { p, ledger } = open(slug);
  const added = syncUnits(ledger, p.units);
  saveLedger(p, ledger);
  emit({ added });
}

async function status([slug]) {
  const { p, ledger } = open(slug);
  const counts = {};
  for (const u of ledger.units) counts[u.status] = (counts[u.status] ?? 0) + 1;
  emit({
    lock: ledger.lock ? { milestone: ledger.lock.milestone, at: ledger.lock.at, valid: lockState(p, ledger).ok } : null,
    run: ledger.run,
    counts,
    units: ledger.units.map((u) => ({ id: u.id, milestone: u.milestone, status: u.status, owner: u.owner, attempts: u.attempts, needsApproachSwitch: u.needsApproachSwitch })),
    next: upNext(p, ledger),
    spend: { total: ledger.spend.total, cap: ledger.spend.cap },
    unusedRoles: unusedRoles(loadConfig().roster, ledger.units),
    milestones: ledger.milestones,
  });
}

async function lock([slug], flags) {
  const { p, ledger } = open(slug);
  const ms = String(flags.milestone ?? '');
  if (!/^M\d+$/.test(ms)) fail('--milestone M0 형식으로 잠글 마일스톤을 주세요');
  if (!flags.confirmed) fail('CD 의 확정이 필요합니다. 킥오프에서 CD 가 "이대로" 를 고른 뒤 --confirmed 로 잠그세요');
  const pending = openFor(p, ms);
  if (pending.length) fail(`${ms} 를 막는 미결 질문이 ${pending.length}개 남았습니다:\n${pending.map((q) => `  ${q.line}: ${q.text}`).join('\n')}`);
  const { issues } = designIssues(p, { milestone: ms });
  if (issues.length) fail(`설계 검사를 통과하지 못했습니다:\n${issues.map((i) => `  ${i.file}: ${i.message}`).join('\n')}`);
  syncUnits(ledger, p.units);
  const units = ledger.units.filter((u) => u.milestone === ms);
  if (!units.length) fail(`${ms} 유닛 계약이 없습니다(design/units/*.md)`);
  requireDeclared(p, units);
  const scope = path.join(p.gdd, 'scope.md');
  ledger.spend.cap = existsSync(scope) ? parseSpendCap(readFileSync(scope, 'utf8')) ?? 0 : 0;
  ledger.lock = {
    at: new Date().toISOString(),
    milestone: ms,
    gddHash: gddHash(p),
    coreHash: coreHash(p),
    openQuestions: 0,
    confirmed: true,
    criteria: { ...(ledger.lock?.criteria ?? {}), ...lockedCriteria(ledger, p.units, ms) },
  };
  saveLedger(p, ledger);
  emit({ locked: ms, units: units.map((u) => u.id), spendCap: ledger.spend.cap });
}

async function runStart([slug]) {
  const { p, ledger } = open(slug);
  const st = lockState(p, ledger);
  // 계획 단계는 디렉터가 GDD 를 고친 뒤 advance 가 다시 잠근다. 그 사이에 끊긴 실행은 해시가 달라도 이어받는다
  const resumePlan = !st.ok && Boolean(ledger.lock) && planPending(ledger, ladderOf(p));
  if (!st.ok && !resumePlan) fail(st.why);
  const v = criteriaViolations(ledger, p.units);
  if (v.length) fail(`잠긴 완료 조건이 바뀌었습니다:\n  ${v.join('\n  ')}`);
  if (st.ok && !ledger.lock.coreHash) ledger.lock.coreHash = coreHash(p);
  ledger.run = { active: true, milestone: resumePlan ? ledger.run?.milestone ?? ledger.lock.milestone : st.milestone, startedAt: new Date().toISOString() };
  const bindingFile = path.join(p.studio, 'run-binding.json');
  if (existsSync(bindingFile)) {
    const binding = JSON.parse(readFileSync(bindingFile, 'utf8'));
    if (Date.now() - Date.parse(binding.at) < 10 * 60 * 1000) ledger.run.conversationId = binding.conversationId;
    rmSync(bindingFile, { force: true });
  }
  saveLedger(p, ledger);
  emit({ run: ledger.run, next: upNext(p, ledger) });
}

async function bind([slug], flags) {
  const { p, ledger } = open(slug);
  if (!ledger.run?.active) fail('활성 실행이 없습니다');
  if (ledger.run.conversationId && !flags.force) return emit({ bound: ledger.run.conversationId });
  if (!flags.conversation) fail('--conversation <id> 를 주세요');
  ledger.run.conversationId = String(flags.conversation);
  saveLedger(p, ledger);
  emit({ bound: ledger.run.conversationId });
}

async function runStop([slug], flags) {
  const { p, ledger } = open(slug);
  if (ledger.run) ledger.run = { ...ledger.run, active: false, stoppedAt: new Date().toISOString(), reason: flags.reason ?? null };
  saveLedger(p, ledger);
  const counts = {};
  for (const u of ledger.units) counts[u.status] = (counts[u.status] ?? 0) + 1;
  emit({ run: ledger.run, counts, blocked: ledger.units.filter((u) => u.status === 'blocked').map((u) => u.id), scratch: sweep(p) });
}

async function next([slug]) {
  const { p, ledger } = open(slug);
  const up = upNext(p, ledger);
  if (ledger.run?.active && up.action !== 'plan') {
    const st = lockState(p, ledger);
    if (!st.ok) return emit({ action: 'stop', why: st.why });
  }
  emit(up);
}

function requireLockedCriteria(p, ledger) {
  const v = criteriaViolations(ledger, p.units);
  if (v.length) fail(`잠긴 완료 조건이 바뀌었습니다:\n  ${v.join('\n  ')}`);
}

function freshCheck(p) {
  if (!existsSync(p.check)) fail(`정적 검사 결과가 없습니다. npm run check -- ${p.slug} 를 먼저 돌리세요`);
  if (statSync(p.check).mtimeMs < newestSourceMtime(p.game)) fail(`정적 검사보다 새로운 소스 변경이 있습니다. npm run check -- ${p.slug} 를 다시 돌리세요`);
  return JSON.parse(readFileSync(p.check, 'utf8'));
}

async function start([slug, id], flags) {
  const { p, ledger } = open(slug);
  if (!ledger.run?.active) fail('활성 실행이 없습니다. node tools/ledger.mjs run-start <slug>');
  const u = getUnit(ledger, id);
  if (!['planned', 'building'].includes(u.status)) fail(`${id} 는 ${u.status} 상태라 제작을 시작할 수 없습니다`);
  if (u.status === 'planned' && !depsPassed(ledger, u)) fail(`${id} 의 deps 가 아직 통과하지 않았습니다: ${u.deps.join(', ')}`);
  const mine = designIssues(p).issues.filter((i) => i.file.endsWith(`units/${id}.md`));
  if (mine.length) fail(`계약 형식 문제:\n  ${mine.map((i) => i.message).join('\n  ')}`);
  requireLockedCriteria(p, ledger);
  requireResearch(p, u);
  const owner = flags.owner ?? u.owner ?? roleFor(loadConfig(), u.needs[0]);
  if (!owner) fail(`--owner <역할> 을 주세요. needs 의 첫 전문성 ${u.needs[0] ?? '(없음)'} 을 맡을 역할이 명단에 없습니다`);
  if (!roleExists(owner)) fail(`역할이 없습니다: ${owner}. 역할 카드(templates/role-card.md)로 .cursor/agents/${owner}.md 를 만들고 명단에 더하세요`);
  if (u.needsApproachSwitch && !flags.approach) fail(`${id}: 같은 항목(${(u.repeatedItems ?? []).join(', ')})이 ${STREAK}번 연속 실패했습니다. --approach "<새 접근>" 없이는 다음 시도를 받지 않습니다`);
  if (flags.approach) registerApproach(u, String(flags.approach));
  else if (!u.approaches.length) fail('첫 시도에는 --approach "<접근 한 줄>" 을 주세요');
  u.owner = owner;
  if (u.status === 'planned') transition(u, 'building', `제작 시작(${owner})`);
  saveLedger(p, ledger);
  emit({ unit: id, status: u.status, owner, approach: u.approaches.at(-1), attempts: u.attempts });
}

async function submit([slug, id]) {
  const { p, ledger } = open(slug);
  const u = getUnit(ledger, id);
  if (u.status !== 'building') fail(`${id} 는 ${u.status} 상태입니다. 제작 중일 때만 제출합니다`);
  const result = freshCheck(p);
  if (u.attemptLog.some((a) => a.checkedAt === result.time)) fail(`이 정적 검사 결과는 이미 제출했습니다. 고친 뒤 npm run check -- ${slug} 를 다시 돌리세요`);
  requireLockedCriteria(p, ledger);
  archiveHandoff(p.studio, { at: new Date().toISOString() });
  const { verdict, failedItems, pending } = submitVerdict(result, id);
  recordAttempt(u, { verdict, failedItems, checkedAt: result.time });
  if (verdict === 'PASS') {
    const ref = await createCheckpoint(p, `pass ${id} (attempt ${u.attempts})`);
    transition(u, 'passed', `시도 ${u.attempts} 정적 검사 통과, 체크포인트 ${ref}`);
    u.checkpoint = ref;
  } else u.history.push({ at: new Date().toISOString(), from: 'building', to: 'building', note: `시도 ${u.attempts} FAIL: ${failedItems.join(', ')}` });
  saveLedger(p, ledger);
  emit({ unit: id, status: u.status, attempt: u.attempts, verdict, failedItems, iface: pending.map((i) => i.message), checkpoint: u.checkpoint ?? null, needsApproachSwitch: u.needsApproachSwitch, repeatedItems: u.repeatedItems ?? [], next: upNext(p, ledger) });
}

async function block([slug, id], flags) {
  const { p, ledger } = open(slug);
  const u = getUnit(ledger, id);
  if (!flags.reason) fail('--reason "<원인과 시도한 접근>" 을 주세요');
  transition(u, 'blocked', String(flags.reason));
  saveLedger(p, ledger);
  emit({ unit: id, status: u.status, approaches: u.approaches, next: upNext(p, ledger) });
}

async function approach([slug, id], flags) {
  const { p, ledger } = open(slug);
  const u = getUnit(ledger, id);
  if (!flags.approach) fail('--approach "<새 접근>" 을 주세요');
  if (!['blocked', 'building', 'planned'].includes(u.status)) fail(`${id} 는 ${u.status} 상태입니다`);
  requireResearch(p, u);
  registerApproach(u, String(flags.approach));
  if (flags.owner) {
    if (!roleExists(String(flags.owner))) fail(`역할이 없습니다: ${flags.owner}`);
    u.owner = String(flags.owner);
  }
  if (u.status === 'blocked') transition(u, 'building', `접근 전환: ${flags.approach}`);
  saveLedger(p, ledger);
  emit({ unit: id, status: u.status, approaches: u.approaches, owner: u.owner });
}

async function cut([slug, id], flags) {
  const { p, ledger } = open(slug);
  const u = getUnit(ledger, id);
  if (!flags.reason) fail('--reason 을 주세요');
  if (ledger.lock?.criteria?.[id] && !flags['cd-decision']) fail('잠긴 완료 조건이 있는 유닛은 CD 결정 없이 자를 수 없습니다(--cd-decision "<변경분 인터뷰 기록>")');
  transition(u, 'cut', String(flags.reason));
  if (ledger.lock?.criteria?.[id]) delete ledger.lock.criteria[id];
  saveLedger(p, ledger);
  emit({ unit: id, status: 'cut' });
}

async function spend([slug], flags) {
  const { p, ledger } = open(slug);
  const amount = Number(flags.amount);
  if (!(amount >= 0)) fail('--amount <달러> 를 주세요');
  const cap = ledger.spend.cap ?? 0;
  if (ledger.spend.total + amount > cap + 1e-9) {
    emit({ allowed: false, total: ledger.spend.total, cap, amount, why: '유료 지출 상한에 닿습니다. 도형 대체로 계속하세요' });
    return 1;
  }
  if (flags.check) return emit({ allowed: true, total: ledger.spend.total, cap, amount });
  ledger.spend.total = Math.round((ledger.spend.total + amount) * 10000) / 10000;
  ledger.spend.entries.push({ at: new Date().toISOString(), amount, kind: flags.kind ?? 'other', note: flags.note ?? '' });
  saveLedger(p, ledger);
  emit({ allowed: true, total: ledger.spend.total, cap });
}

async function verify([slug]) {
  const { p, ledger } = open(slug);
  const problems = [...criteriaViolations(ledger, p.units)];
  const st = lockState(p, ledger);
  if (ledger.lock && !st.ok) problems.push(st.why);
  if (ledger.lock?.coreHash && coreHash(p) !== ledger.lock.coreHash) problems.push('design/gdd/core.md 가 CD 가 확정한 뒤 바뀌었습니다');
  emit({ ok: problems.length === 0, problems });
  return problems.length ? 1 : 0;
}

async function advance([slug]) {
  const { p, ledger } = open(slug);
  if (!ledger.run?.active) fail(`활성 실행이 없습니다. npm run ledger -- run-start ${slug}`);
  const up = upNext(p, ledger);
  if (up.action !== 'plan') fail(`다음 마일스톤으로 넘길 때가 아닙니다(next: ${up.action}${up.why ? `, ${up.why}` : ''})`);
  const from = up.from;
  const to = up.milestone;
  const pending = openFor(p, to);
  if (pending.length) fail(`${to} 몫의 미결 질문이 ${pending.length}개 남았습니다. 디렉터가 답을 적고 decisions.md 에 남기세요:\n${pending.map((q) => `  ${q.line}: ${q.text}`).join('\n')}`);
  const { issues } = designIssues(p, { milestone: to });
  if (issues.length) fail(`설계 검사를 통과하지 못했습니다:\n${issues.map((i) => `  ${i.file}: ${i.message}`).join('\n')}`);
  syncUnits(ledger, p.units);
  const units = ledger.units.filter((u) => u.milestone === to);
  if (!units.length) fail(`${to} 유닛 계약이 없습니다(design/units/*.md 의 milestone: ${to})`);
  requireDeclared(p, units);
  requireCore(p, ledger);
  requireLockedCriteria(p, ledger);
  const ref = await createCheckpoint(p, `milestone ${from} done, advance to ${to}`);
  const at = new Date().toISOString();
  ledger.milestones[from] = { status: 'passed', at, checkpoint: ref };
  ledger.lock = {
    ...ledger.lock,
    at,
    milestone: to,
    gddHash: gddHash(p),
    criteria: { ...(ledger.lock?.criteria ?? {}), ...lockedCriteria(ledger, p.units, to) },
  };
  ledger.run.milestone = to;
  saveLedger(p, ledger);
  emit({ from, milestone: to, units: units.map((u) => u.id), checkpoint: ref, scratch: sweep(p), next: upNext(p, ledger) });
}

await main(
  Object.fromEntries(
    Object.entries({
      init, sync, status, lock, 'run-start': runStart, 'run-stop': runStop, bind, next, start, submit,
      block, approach, cut, spend, verify, advance,
    }).map(([k, f]) => [k, wrap(f)]),
  ),
  `사용법: npm run ledger -- <명령> <slug> [unit] [옵션]   원장(.studio/ledger.json)은 이 도구만 쓴다
  init | sync | status | next | verify
  lock --milestone M0 --confirmed      설계 잠금(미결 질문 0, 설계 검사 통과, CD 확정). 최초 킥오프와 CD 지시 뒤에만 쓴다
  next                                  다음 할 일. roles 는 needs 순서대로 맡길 역할(null 이면 맡을 역할이 없다)
                                        research 는 이 유닛이 읽을 조사 브리프, action 이 research 면 missing 이 아직 없는 브리프
                                        plan 은 마일스톤의 유닛이 다 통과했고 scope.md 의 사다리에 다음 마일스톤이 있다는 뜻
  run-start | run-stop [--reason]       실행 구간 시작과 끝(잠금과 GDD 해시를 본다). run-stop 과 advance 는 scratch/ 를 비운다
  start <unit> --approach "<접근>" [--owner <역할>]   owner 를 생략하면 needs 의 첫 전문성을 맡은 역할
                                        계약의 ## 조사 와 접근 전환이 요구하는 브리프가 없으면 받지 않는다
  submit <unit>                         정적 검사(npm run check) 결과를 시도로 기록. PASS 면 체크포인트를 남기고 통과
                                        검사의 IFACE.pending 에 이 유닛의 이름이 남아 있으면 IFACE 로 FAIL 이고 출력의 iface 가 없는 이름을 알린다
  block <unit> --reason | approach <unit> --approach "<새 접근>" [--owner]
  cut <unit> --reason
  spend --amount N [--kind image] [--note] [--check]
  advance                               plan 뒤에 다음 마일스톤의 계약을 확인하고 잠가 실행을 그 마일스톤으로 넘긴다(CD 확인 없음)
                                        계약에 signals, probes 목록이 없거나 core.md 가 CD 확정 뒤 바뀌었으면 받지 않는다`,
);