import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

import { fail } from './cli.mjs';
import { fromRoot } from './env.mjs';

export const PROJECTS = fromRoot('projects');
const SLUG = /^[a-z][a-z0-9-]{1,40}$/;

export function projectPaths(slug) {
  if (!SLUG.test(slug ?? '')) fail(`슬러그가 올바르지 않습니다: ${slug ?? '(없음)'}. 소문자, 숫자, - 만 씁니다`);
  const root = path.join(PROJECTS, slug);
  const studio = path.join(root, '.studio');
  return {
    slug,
    root,
    game: path.join(root, 'game'),
    data: path.join(root, 'game', 'data'),
    gdd: path.join(root, 'design', 'gdd'),
    units: path.join(root, 'design', 'units'),
    research: path.join(root, 'design', 'research'),
    notes: path.join(root, 'cd-notes'),
    studio,
    ledger: path.join(studio, 'ledger.json'),
    check: path.join(studio, 'check.json'),
    evidence: path.join(studio, 'evidence'),
    checkpoints: path.join(studio, 'checkpoints.git'),
    reports: path.join(studio, 'reports'),
    editorState: path.join(studio, 'editor.json'),
    tuningLog: path.join(studio, 'tuning-log.csv'),
  };
}

export function requireProject(slug) {
  const p = projectPaths(slug);
  if (!existsSync(path.join(p.game, 'project.godot'))) fail(`프로젝트가 없습니다: projects/${slug}. npm run scaffold -- ${slug}`);
  return p;
}

export function listProjects() {
  if (!existsSync(PROJECTS)) return [];
  return readdirSync(PROJECTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(PROJECTS, d.name, 'game', 'project.godot')))
    .map((d) => d.name);
}

export function sweepScratch(dir = fromRoot('scratch')) {
  if (!existsSync(dir)) return [];
  const removed = [];
  for (const name of readdirSync(dir)) {
    try {
      rmSync(path.join(dir, name), { recursive: true, force: true });
      removed.push(name);
    } catch {}
  }
  return removed;
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}
