import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { listContracts, readContract } from './contract.mjs';
import { unusedRoles } from './ledger.mjs';

export const DECISION_SKILLS = ['gds-kickoff'];
export const EXECUTION_SKILLS = ['gds-run', 'gds-tune'];
const APPROVAL = /승인을\s*(받|요청)|확인을\s*받(으|아|고)|컨펌|물어보(세요|고)|에게\s*물어(보|봐)|허락을\s*(받|구)/;

export function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim();
  }
  return out;
}

function walk(dir, ext, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '.godot') continue;
      walk(full, ext, out);
    } else if (name.endsWith(ext)) out.push(full);
  }
  return out;
}

export function validateStudio(root, config) {
  const errors = [];
  const report = {};
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const skillsDir = path.join(root, '.cursor', 'skills');
  const agentsDir = path.join(root, '.cursor', 'agents');
  const texts = [];
  const skills = new Set(existsSync(skillsDir) ? readdirSync(skillsDir).filter((n) => n.startsWith('gds-')) : []);

  for (const name of skills) {
    const file = path.join(skillsDir, name, 'SKILL.md');
    if (!existsSync(file)) {
      errors.push(`${rel(path.join(skillsDir, name))}: SKILL.md 가 없습니다`);
      continue;
    }
    const text = readFileSync(file, 'utf8');
    texts.push({ file, text });
    const fm = frontmatter(text);
    if (!fm?.name || fm.name !== name) errors.push(`${rel(file)}: frontmatter name 이 폴더 이름(${name})과 다릅니다`);
    if (!fm?.description) errors.push(`${rel(file)}: description 이 없습니다`);
    if (DECISION_SKILLS.includes(name) && !text.includes('AskQuestion')) errors.push(`${rel(file)}: 결정 구간 스킬에 AskQuestion 절차가 없습니다`);
    if (EXECUTION_SKILLS.includes(name)) {
      if (text.includes('AskQuestion')) errors.push(`${rel(file)}: 실행 구간 스킬에 AskQuestion 이 있습니다`);
      const m = text.match(APPROVAL);
      if (m) errors.push(`${rel(file)}: 실행 구간 스킬에 승인 구문이 있습니다("${m[0]}")`);
    }
  }

  const agentFiles = existsSync(agentsDir) ? readdirSync(agentsDir).filter((f) => f.endsWith('.md')) : [];
  const agents = new Set();
  for (const f of agentFiles) {
    const file = path.join(agentsDir, f);
    const text = readFileSync(file, 'utf8');
    texts.push({ file, text });
    const fm = frontmatter(text);
    const stem = f.slice(0, -3);
    agents.add(stem);
    if (!fm?.name || fm.name !== stem) errors.push(`${rel(file)}: frontmatter name 이 파일 이름(${stem})과 다릅니다`);
    if (!fm?.description || fm.description.length < 20) errors.push(`${rel(file)}: description 이 비었거나 너무 짧습니다(언제 맡기는지 적으세요)`);
  }

  const specialties = new Map();
  for (const r of config.roster) {
    if (specialties.has(r.specialty)) errors.push(`roster: 전문성 ${r.specialty} 가 ${specialties.get(r.specialty)} 와 ${r.role} 두 역할에 걸려 있습니다`);
    specialties.set(r.specialty, r.role);
    if (!agents.has(r.role)) errors.push(`roster: ${r.role} 의 에이전트 파일(.cursor/agents/${r.role}.md)이 없습니다`);
    else if (!/^## 인계\s*$/m.test(readFileSync(path.join(agentsDir, `${r.role}.md`), 'utf8'))) errors.push(`.cursor/agents/${r.role}.md: "## 인계" 절이 없습니다. 실행 구간이 이 역할의 인계를 읽습니다(templates/role-card.md)`);
  }

  const projects = path.join(root, 'projects');
  const ledgerUnits = [];
  for (const slug of existsSync(projects) ? readdirSync(projects) : []) {
    const units = path.join(projects, slug, 'design', 'units');
    for (const id of listContracts(units)) {
      const c = readContract(units, id);
      for (const need of c.meta.needs ?? []) if (!specialties.has(need)) errors.push(`projects/${slug}/design/units/${id}.md: 필요 전문성 ${need} 가 roster 에 없습니다`);
    }
    const ledgerFile = path.join(projects, slug, '.studio', 'ledger.json');
    if (existsSync(ledgerFile)) ledgerUnits.push(...(JSON.parse(readFileSync(ledgerFile, 'utf8')).units ?? []));
  }
  report.unusedRoles = unusedRoles(config.roster, ledgerUnits);

  for (const { file, text } of texts) {
    for (const m of text.matchAll(/`((?:\.cursor|tools|templates)\/[^`\s<>*]+?)`/g)) {
      const target = m[1].replace(/[),.]$/, '');
      if (/\{|\[/.test(target)) continue;
      if (!existsSync(path.join(root, target))) errors.push(`${rel(file)}: 가리키는 파일이 없습니다(${target})`);
    }
    for (const name of new Set(text.match(/\bgds-[a-z][a-z0-9-]*[a-z0-9]/g) ?? [])) {
      if (!agents.has(name) && !skills.has(name)) errors.push(`${rel(file)}: ${name} 라는 역할이나 스킬이 없습니다`);
    }
  }

  const hooksFile = path.join(root, '.cursor', 'hooks.json');
  if (existsSync(hooksFile)) {
    for (const [event, list] of Object.entries(JSON.parse(readFileSync(hooksFile, 'utf8')).hooks ?? {})) {
      for (const h of list) {
        const script = String(h.command ?? '').match(/node (\S+\.mjs)/)?.[1];
        if (script && !existsSync(path.join(root, script))) errors.push(`.cursor/hooks.json ${event}: ${script} 가 없습니다`);
      }
    }
  }

  for (const f of [...walk(path.join(root, 'tools'), '.mjs'), ...walk(path.join(root, '.cursor', 'hooks'), '.mjs'), ...walk(path.join(root, 'tests'), '.mjs')]) {
    if (readFileSync(f).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) errors.push(`${rel(f)}: UTF-8 BOM 이 있습니다`);
  }

  const devDir = path.join(root, 'tools', 'dev');
  const slugs = existsSync(projects) ? readdirSync(projects) : [];
  report.devTools = [];
  for (const name of existsSync(devDir) ? readdirSync(devDir).filter((n) => n.endsWith('.mjs')).sort() : []) {
    const text = readFileSync(path.join(devDir, name), 'utf8');
    const usage = text.split(/\r?\n/).find((l) => l.startsWith('// 사용법:'));
    if (!usage?.includes(`tools/dev/${name}`)) errors.push(`tools/dev/${name}: "// 사용법: node tools/dev/${name} <인자>   <하는 일>" 줄이 없습니다. 다음에 쓰는 쪽이 이 줄로 찾습니다`);
    else report.devTools.push({ file: `tools/dev/${name}`, usage: usage.slice('// 사용법:'.length).trim() });
    const fixed = slugs.find((slug) => new RegExp(`projects[\\\\/]${slug}(?![\\w-])`).test(text));
    if (fixed) errors.push(`tools/dev/${name}: 프로젝트 ${fixed} 가 박혀 있습니다. 슬러그를 인자로 받으세요`);
  }

  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const [name, cmd] of Object.entries(pkg.scripts ?? {})) {
    const m = cmd.match(/node (tools\/[\w.-]+\.mjs)/);
    if (m && !existsSync(path.join(root, m[1]))) errors.push(`package.json scripts.${name}: ${m[1]} 가 없습니다`);
  }

  return { errors, report };
}
