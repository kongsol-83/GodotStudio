import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { contractIssues, listContracts, readContract } from './contract.mjs';
import { loadTables } from './datatable.mjs';
import { listBriefs } from './research.mjs';

function walkMd(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkMd(full, out);
    else if (name.endsWith('.md')) out.push(full);
  }
  return out;
}

export function gddFiles(p) {
  return walkMd(p.gdd);
}

export function gddHash(p) {
  const h = createHash('sha256');
  for (const f of gddFiles(p)) {
    h.update(path.relative(p.gdd, f).split(path.sep).join('/'));
    h.update('\0');
    h.update(readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
    h.update('\0');
  }
  return 'sha256:' + h.digest('hex');
}

export function coreHash(p) {
  const file = path.join(p.gdd, 'core.md');
  if (!existsSync(file)) return null;
  return 'sha256:' + createHash('sha256').update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
}

export function openQuestionsFile(p) {
  return path.join(p.studio, 'open-questions.md');
}

export function parseOpenQuestions(p) {
  const file = openQuestionsFile(p);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((line, i) => {
      const m = line.match(/^\s*-\s*\[( |x|X)\]\s*(?:\((M\d+)\))?\s*(.+)$/);
      return m ? { line: i + 1, open: m[1] === ' ', milestone: m[2] ?? null, text: m[3].trim() } : null;
    })
    .filter(Boolean);
}

export function openFor(p, milestone) {
  return parseOpenQuestions(p).filter((q) => q.open && (q.milestone === null || q.milestone === milestone));
}

const KEY_IN_TICKS = /`([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+)`/g;

export function designIssues(p, { milestone } = {}) {
  const issues = [];
  const add = (file, message) => issues.push({ file: path.relative(p.root, file).split(path.sep).join('/'), message });
  const config = loadConfig();
  const roster = new Set(config.roster.map((r) => r.specialty));
  const { values } = existsSync(p.data) ? loadTables(p.data) : { values: new Map() };
  const valueKeys = new Set(values.keys());
  const prefixes = new Set([...valueKeys].map((k) => k.split('.')[0]));
  if (!existsSync(path.join(p.gdd, 'core.md'))) add(p.gdd, 'GDD 에 core.md 가 없습니다');
  for (const f of gddFiles(p)) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(KEY_IN_TICKS)) {
      const key = m[1];
      if (key.endsWith('.md') || key.endsWith('.csv')) continue;
      if (prefixes.has(key.split('.')[0]) && !valueKeys.has(key)) add(f, `GDD 가 가리키는 데이터 키 ${key} 가 표에 없습니다`);
    }
  }
  const ids = listContracts(p.units);
  const contracts = Object.fromEntries(ids.map((id) => [id, readContract(p.units, id)]));
  for (const [id, c] of Object.entries(contracts)) {
    if (milestone && c.meta.milestone !== milestone) continue;
    for (const msg of contractIssues(c, { valueKeys })) add(c.file, msg);
    if (c.meta.id && c.meta.id !== id) add(c.file, `파일 이름(${id})과 id(${c.meta.id})가 다릅니다`);
    if (c.meta.gdd && !existsSync(path.join(p.gdd, `${c.meta.gdd}.md`))) add(c.file, `gdd: ${c.meta.gdd} 장이 없습니다(design/gdd/${c.meta.gdd}.md)`);
    for (const need of c.meta.needs ?? []) if (!roster.has(need)) add(c.file, `필요 전문성 ${need} 를 맡을 역할이 명단(studio.config.json roster)에 없습니다. 역할을 만들고 명단에 더하세요`);
    for (const dep of c.meta.deps ?? []) if (!contracts[dep]) add(c.file, `deps 의 ${dep} 계약이 없습니다`);
  }
  for (const c of Object.values(contracts)) {
    for (const cr of c.criteria) {
      const by = cr.supersededBy?.split('.')[0];
      if (by && !contracts[by]) add(c.file, `${cr.id} 의 (대체: ${cr.supersededBy}) 가 가리키는 계약 ${by} 가 없습니다`);
    }
  }
  for (const b of listBriefs(p)) for (const msg of b.problems) add(b.file, msg);
  const visiting = new Set();
  const done = new Set();
  const cycle = (id, trail) => {
    if (done.has(id) || !contracts[id]) return;
    if (visiting.has(id)) {
      add(contracts[id].file, `deps 순환: ${[...trail, id].join(' -> ')}`);
      return;
    }
    visiting.add(id);
    for (const d of contracts[id].meta.deps ?? []) cycle(d, [...trail, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const id of ids) cycle(id, []);
  return { issues, contracts };
}
