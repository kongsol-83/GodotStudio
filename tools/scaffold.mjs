#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, log, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { writeKeepImports } from './lib/datatable.mjs';
import { fromRoot, rel } from './lib/env.mjs';
import { godot, godotAiAddon, isInstalled, logErrors } from './lib/godot.mjs';
import { projectPaths } from './lib/project.mjs';
import { emptySpend, saveSpend } from './lib/spend.mjs';

const TEMPLATE = fromRoot('templates', 'godot-2d');

function fill(file, vars) {
  let text = readFileSync(file, 'utf8');
  for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{{${k}}}`, v);
  writeFileSync(file, text);
}

function overlay(src, dest) {
  for (const name of readdirSync(src)) {
    const from = path.join(src, name);
    const to = path.join(dest, name);
    if (statSync(from).isDirectory()) {
      mkdirSync(to, { recursive: true });
      overlay(from, to);
    } else cpSync(from, to);
  }
}

const PLAY_CMD = (slug) => `@echo off\r\ncd /d "%~dp0..\\.."\r\nnode tools\\godot.mjs run ${slug}\r\n`;

const STARTER_PLAN = (name) => `# ${name} — Build Plan

## Milestones
- [ ] **M0 Toy**: 핵심 동사 1개가 손맛 있게 동작하는 최소 플레이 빌드
- [ ] **M1 Vertical Slice**: 시작 → 플레이 → 승패 → 재시작 전체 루프 + HUD + 기본 사운드/연출
- [ ] **M2 Content & Polish**: 콘텐츠 확장, 아트 스타일 통일, UI 가독성·시각 캡처 점검
- [ ] **M3 Release**: Windows 빌드, 패키지 크기 점검, 외부 데이터 핫리로드 확인

## Active Slice
- 목표:
- 완료 기준 (테스트 + 시각 확인):
`;

async function create([slug], flags) {
  const config = loadConfig();
  if (!isInstalled(config)) fail('Godot 가 없습니다. npm run setup');
  const p = projectPaths(slug);
  if (existsSync(p.root)) fail(`이미 있습니다: ${rel(p.root)}`);
  const name = typeof flags.name === 'string' ? flags.name : slug;
  mkdirSync(p.game, { recursive: true });
  overlay(TEMPLATE, p.game);
  cpSync(path.join(p.game, 'AGENTS.md'), path.join(p.root, 'AGENTS.md'));
  rmSync(path.join(p.game, 'AGENTS.md'));
  fill(path.join(p.game, 'project.godot'), { NAME: name });
  fill(path.join(p.root, 'AGENTS.md'), { NAME: name, SLUG: slug });
  cpSync(godotAiAddon(config), path.join(p.game, 'addons', 'godot_ai'), { recursive: true });
  writeKeepImports(p.data);
  for (const dir of [p.design, p.gdd, p.tests, p.notes, p.studio]) mkdirSync(dir, { recursive: true });
  writeFileSync(p.planDoc, STARTER_PLAN(name));
  saveSpend(p, emptySpend());
  writeFileSync(path.join(p.root, 'play.cmd'), PLAY_CMD(slug));
  log('임포트 중(처음 한 번)');
  const r = await godot(['--headless', '--path', p.game, '--import'], { timeoutMs: 600000 });
  const errors = logErrors(r.stdout + r.stderr);
  emit({ created: rel(p.root), name, importCode: r.code, importErrors: errors });
  return r.code === 0 && errors.length === 0 ? 0 : 1;
}

async function unit([slug, id]) {
  const p = projectPaths(slug);
  if (!/^[a-z][a-z0-9_]*$/.test(id ?? '')) fail('유닛 ID 는 소문자, 숫자, _ 만 씁니다');
  const dir = path.join(p.game, 'units', id);
  mkdirSync(dir, { recursive: true });
  emit({ unitDir: rel(dir) });
}

await main(
  { create, unit },
  `사용법:
  npm run scaffold -- <slug> [--name "이름"]    새 게임 프로젝트(templates/godot-2d)
  node tools/scaffold.mjs unit <slug> <id>     유닛 폴더`,
);
