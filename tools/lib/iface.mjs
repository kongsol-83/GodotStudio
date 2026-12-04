import { readFileSync } from 'node:fs';

import { IFACE_FIELDS, readContract } from './contract.mjs';
import { loadTables } from './datatable.mjs';
import { gdFiles, splitLine } from './lint.mjs';

const REQUIRED_FIELDS = ['signals', 'probes'];

export function declaredInterface(contract) {
  const meta = contract?.meta ?? {};
  return Object.fromEntries(IFACE_FIELDS.map((f) => [f, Array.isArray(meta[f]) ? meta[f] : []]));
}

export function interfaceDeclared(contract) {
  return REQUIRED_FIELDS.every((f) => Array.isArray(contract?.meta?.[f]));
}

export function codeLiterals(files) {
  const out = new Set();
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) for (const s of splitLine(line).strings) out.add(s);
  }
  return out;
}

export function interfaceIssues(unit, contract, { literals, tables }) {
  const d = declaredInterface(contract);
  const hasRow = (table, id) => Boolean(tables[table]?.rows?.some((r) => r.id === id));
  const issues = [];
  const add = (kind, name, message) => issues.push({ unit, kind, name, message });
  for (const n of d.signals) {
    if (!literals.has(n)) add('signal', n, `계약 ${unit} 의 신호 ${n} 이 게임 코드에 문자열로 없습니다. 계약의 이름 그대로 Bus.emit_event(&"${n}", payload) 로 내세요. 이름은 계약이 아니라 코드를 맞춥니다`);
  }
  for (const n of d.probes) {
    if (!literals.has(n)) add('probe', n, `계약 ${unit} 의 probe ${n} 이 게임 코드에 문자열로 없습니다. StudioProbe.expose("${n}", getter) 로 여세요`);
  }
  for (const n of d.scenes) {
    if (!hasRow('scenes', n)) add('scene', n, `계약 ${unit} 의 씬 ID ${n} 이 data/scenes.csv 에 없습니다. 씬을 만들고 id 와 path 행을 더하세요`);
  }
  for (const n of d.inputs) {
    if (!hasRow('input', n)) add('input', n, `계약 ${unit} 의 입력 액션 ${n} 이 data/input.csv 에 없습니다. 행을 더하세요`);
  }
  return issues;
}

export function interfaceCheck(p, units = []) {
  const watched = units.filter((u) => ['passed', 'building'].includes(u.status));
  const result = { issues: [], pending: [] };
  if (!watched.length) return result;
  const context = { literals: codeLiterals(gdFiles(p.game)), tables: loadTables(p.data).tables };
  for (const u of watched) {
    const contract = readContract(p.units, u.id);
    if (!contract) continue;
    result[u.status === 'passed' ? 'issues' : 'pending'].push(...interfaceIssues(u.id, contract, context));
  }
  return result;
}
