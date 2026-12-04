#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { emit, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { parseCsv } from './lib/csv.mjs';
import { rel } from './lib/env.mjs';
import { loadLedger, unitRoles } from './lib/ledger.mjs';
import { requireProject } from './lib/project.mjs';
import { DEPTHS, listBriefs } from './lib/research.mjs';

const CD_ZONE = '[CD 영역]';

function readText(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function sinceTime(ledger) {
  const times = Object.values(ledger.milestones ?? {}).map((m) => Date.parse(m.at)).filter(Boolean);
  return times.length ? Math.max(...times) : 0;
}

async function notes([slug], flags) {
  const p = requireProject(slug);
  const ledger = loadLedger(p);
  const since = flags.all ? 0 : sinceTime(ledger);
  const entries = [];
  if (existsSync(p.notes)) {
    for (const d of readdirSync(p.notes).sort()) {
      const dir = path.join(p.notes, d);
      if (!statSync(dir).isDirectory() || statSync(dir).mtimeMs < since) continue;
      const state = existsSync(path.join(dir, 'state.json')) ? JSON.parse(readFileSync(path.join(dir, 'state.json'), 'utf8')) : {};
      entries.push({ id: d, memo: readText(path.join(dir, 'memo.md')).trim(), scene: state.scene ?? null, shot: existsSync(path.join(dir, 'shot.png')) ? rel(path.join(dir, 'shot.png')) : null, state: rel(path.join(dir, 'state.json')) });
    }
  }
  const tuning = existsSync(p.tuningLog)
    ? parseCsv(readFileSync(p.tuningLog, 'utf8')).slice(1).filter((r) => Date.parse(r[0] + 'Z') >= since || Date.parse(r[0]) >= since).map(([time, key, old, value, source]) => ({ time, key, old, value, source }))
    : [];
  const byKey = {};
  for (const t of tuning) {
    byKey[t.key] ??= { key: t.key, first: t.old, last: t.value, changes: 0 };
    byKey[t.key].last = t.value;
    byKey[t.key].changes += 1;
  }
  const decisions = readText(path.join(p.studio, 'decisions.md')).split(/\r?\n/).filter((l) => l.startsWith('- '));
  emit({
    since: since ? new Date(since).toISOString() : null,
    notes: entries,
    tuning: Object.values(byKey),
    research: listBriefs(p)
      .filter((b) => b.mtimeMs >= since)
      .map((b) => ({ id: b.id, kind: b.meta.kind ?? null, for: b.meta.for ?? null, question: b.meta.question ?? null, conclusion: b.conclusion, file: rel(b.file) })),
    cdZone: decisions.filter((l) => l.includes(CD_ZONE)),
    decisions: decisions.slice(-20),
  });
}

function jsonl(p, name) {
  return readText(path.join(p.studio, name))
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

async function gates([slug]) {
  const p = requireProject(slug);
  const ledger = loadLedger(p);
  const roster = loadConfig().roster;
  const caught = {};
  const roles = {};
  const calls = {};
  let attempts = 0;
  const fixByMilestone = {};
  for (const u of ledger.units) {
    if (u.status !== 'cut') {
      const m = (fixByMilestone[u.milestone] ??= { units: 0, fix: 0, defect: 0 });
      m.units += 1;
      if (u.kind === 'fix') m.fix += 1;
      if (u.kind === 'fix' && u.cause === 'defect') m.defect += 1;
    }
    for (const role of unitRoles(u, roster)) roles[role] = (roles[role] ?? 0) + 1;
    for (const a of u.attemptLog ?? []) {
      attempts += 1;
      for (const item of a.failedItems ?? []) caught[item] = (caught[item] ?? 0) + 1;
    }
  }
  const log = jsonl(p, 'runlog.jsonl');
  for (const e of log) if (e.subagent) calls[e.subagent] = (calls[e.subagent] ?? 0) + 1;
  const lessons = readText(path.join(p.studio, 'lessons.md')).split('\n').filter((l) => l.startsWith('- '));
  const briefs = listBriefs(p);
  const researchLog = jsonl(p, 'research-log.jsonl');
  const over = briefs.filter((b) => Number(b.meta.calls) > (DEPTHS[b.meta.depth]?.calls ?? Infinity));
  emit({
    attempts,
    caughtByGate: caught,
    fixByMilestone,
    unitsByRole: roles,
    callsByRole: calls,
    handoffMissing: log.filter((e) => e.handoffExpected && !e.handoffUpdated).length,
    research: {
      briefs: briefs.length,
      calls: briefs.reduce((n, b) => n + (Number(b.meta.calls) || 0), 0),
      overBudget: over.map((b) => `${b.id} (${b.meta.calls}/${DEPTHS[b.meta.depth].calls})`),
      minutes: Math.round(researchLog.reduce((n, e) => n + (e.durationMs ?? 0), 0) / 60000),
      rewritten: [...new Set(researchLog.filter((e) => e.problems > 0).flatMap((e) => e.briefs ?? []))],
    },
    dataFailures: lessons.filter((l) => l.includes('데이터화 실패')).length,
    lessons,
  });
}

await main(
  { notes, gates },
  `사용법: node tools/report.mjs <명령> <slug>
  notes <slug> [--all]          다음 마일스톤 계획과 변경분 인터뷰의 입력: 지난 마일스톤 뒤의 CD 메모, 튜닝 방향, 새 조사 브리프, 디렉터가 CD 영역에서 정한 결정(cdZone), 최근 가정
  gates <slug>                  정적 검사가 실제로 잡은 것, 마일스톤별 수정 유닛 수(fixByMilestone. defect 는 계약대로 돌지 않아 생긴 수정 유닛이고 정적 검사를 지나 새어 나간 결함의 수다), 역할별 유닛 수와 실제 호출 수, 인계 누락, 조사에 든 호출 수(브리프의 calls)와 시간, 데이터화 실패(하네스 다이어트 근거)`,
);
