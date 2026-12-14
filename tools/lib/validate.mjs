import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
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

export function validateStudio(root, config = {}) {
  const errors = [];
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const budgets = {
    agentsMdMaxChars: config.budgets?.agentsMdMaxChars ?? 6000,
    skillMaxChars: config.budgets?.skillMaxChars ?? 7500,
    skillListingMaxChars: config.budgets?.skillListingMaxChars ?? 4500,
  };

  // 1. Always-on AGENTS.md budget guard
  const agentsMdFile = path.join(root, 'AGENTS.md');
  let agentsMdChars = 0;
  if (!existsSync(agentsMdFile)) {
    errors.push('AGENTS.md 가 없습니다');
  } else {
    agentsMdChars = readFileSync(agentsMdFile, 'utf8').length;
    if (agentsMdChars > budgets.agentsMdMaxChars) {
      errors.push(`AGENTS.md 크기 초과: ${agentsMdChars}자 (상한 ${budgets.agentsMdMaxChars}자)`);
    }
  }

  // 2. Prevent .cursor <-> .agents platform drift
  for (const forbidden of ['skills', 'rules', 'agents']) {
    const p = path.join(root, '.cursor', forbidden);
    if (existsSync(p) && readdirSync(p).length > 0) {
      errors.push(`.cursor/${forbidden}/ 에 파일이 있습니다. 단일 SSOT(.agents/skills/ 및 루트 AGENTS.md)를 사용하세요`);
    }
  }

  // 3. Independent .agents/skills validation (composable: removing any skill never breaks validation)
  const skillsDir = path.join(root, '.agents', 'skills');
  const skillEntries = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
    : [];
  const skillsReport = [];
  let skillListingChars = 0;

  for (const name of skillEntries) {
    const file = path.join(skillsDir, name, 'SKILL.md');
    if (!existsSync(file)) {
      errors.push(`${rel(path.join(skillsDir, name))}: SKILL.md 가 없습니다`);
      continue;
    }
    const text = readFileSync(file, 'utf8');
    const fm = frontmatter(text);
    if (!fm?.name || fm.name !== name) errors.push(`${rel(file)}: frontmatter name 이 폴더 이름(${name})과 다릅니다`);
    if (!fm?.description || fm.description.length < 15) errors.push(`${rel(file)}: description 이 비었거나 너무 짧습니다`);
    if (text.length > budgets.skillMaxChars) {
      errors.push(`${rel(file)}: 크기 초과 ${text.length}자 (상한 ${budgets.skillMaxChars}자)`);
    }
    const listingLen = (fm?.name?.length ?? 0) + (fm?.description?.length ?? 0);
    skillListingChars += listingLen;
    skillsReport.push({ name, chars: text.length, listingChars: listingLen });
  }

  if (skillListingChars > budgets.skillListingMaxChars) {
    errors.push(`.agents/skills 메타데이터 합계 초과: ${skillListingChars}자 (상한 ${budgets.skillListingMaxChars}자)`);
  }

  // 4. Hooks integrity
  const hooksFile = path.join(root, '.cursor', 'hooks.json');
  if (existsSync(hooksFile)) {
    for (const [event, list] of Object.entries(JSON.parse(readFileSync(hooksFile, 'utf8')).hooks ?? {})) {
      for (const h of list) {
        const script = String(h.command ?? '').match(/node (\S+\.mjs)/)?.[1];
        if (script && !existsSync(path.join(root, script))) {
          errors.push(`.cursor/hooks.json ${event}: ${script} 가 없습니다`);
        }
      }
    }
  }

  // 5. Template core runners integrity
  for (const req of ['templates/godot-2d/core/parse_all.gd', 'templates/godot-2d/core/test_runner.gd']) {
    if (!existsSync(path.join(root, req))) errors.push(`필수 템플릿 파일이 없습니다: ${req}`);
  }

  // 6. Zero UTF-8 BOM in .mjs files
  for (const f of [
    ...walk(path.join(root, 'tools'), '.mjs'),
    ...walk(path.join(root, '.cursor', 'hooks'), '.mjs'),
    ...walk(path.join(root, 'tests'), '.mjs'),
  ]) {
    if (readFileSync(f).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) {
      errors.push(`${rel(f)}: UTF-8 BOM 이 있습니다`);
    }
  }

  // 7. tools/dev hygiene (universal scripts only, no hardcoded project slugs)
  const devDir = path.join(root, 'tools', 'dev');
  const projectsDir = path.join(root, 'projects');
  const slugs = existsSync(projectsDir) ? readdirSync(projectsDir) : [];
  const devTools = [];
  for (const name of existsSync(devDir) ? readdirSync(devDir).filter((n) => n.endsWith('.mjs')).sort() : []) {
    const text = readFileSync(path.join(devDir, name), 'utf8');
    const usage = text.split(/\r?\n/).find((l) => l.startsWith('// 사용법:'));
    if (!usage?.includes(`tools/dev/${name}`)) {
      errors.push(`tools/dev/${name}: "// 사용법: node tools/dev/${name} ..." 줄이 없습니다`);
    } else {
      devTools.push(`tools/dev/${name}`);
    }
    const fixed = slugs.find((slug) => new RegExp(`projects[\\\\/]${slug}(?![\\w-])`).test(text));
    if (fixed) errors.push(`tools/dev/${name}: 프로젝트 ${fixed} 가 하드코딩되어 있습니다`);
  }

  // 8. package.json scripts exist
  const pkgFile = path.join(root, 'package.json');
  if (existsSync(pkgFile)) {
    const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
    for (const [name, cmd] of Object.entries(pkg.scripts ?? {})) {
      const m = String(cmd).match(/node (tools\/[\w.-]+\.mjs)/);
      if (m && !existsSync(path.join(root, m[1]))) errors.push(`package.json scripts.${name}: ${m[1]} 가 없습니다`);
    }
  }

  return {
    errors,
    report: {
      budgets: {
        agentsMd: { chars: agentsMdChars, max: budgets.agentsMdMaxChars },
        skillListing: { chars: skillListingChars, max: budgets.skillListingMaxChars },
        skillMax: budgets.skillMaxChars,
      },
      skills: skillsReport,
      devTools,
    },
  };
}
