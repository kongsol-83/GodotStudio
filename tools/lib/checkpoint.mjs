import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { run } from './proc.mjs';

const EXCLUDE = ['.godot/', '.studio/', 'game/addons/', 'cd-notes/', '*.import.tmp', 'game/.godot/'];
const IDENTITY = ['-c', 'user.name=GodoStudio', '-c', 'user.email=studio@localhost', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false'];

function gitArgs(p, args) {
  return [...IDENTITY, `--git-dir=${p.checkpoints}`, `--work-tree=${p.root}`, ...args];
}

export async function git(p, args) {
  const r = await run('git', gitArgs(p, args), { cwd: p.root });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

export async function ensureRepo(p) {
  if (existsSync(path.join(p.checkpoints, 'HEAD'))) return;
  mkdirSync(p.checkpoints, { recursive: true });
  const r = await run('git', ['init', '--bare', '--quiet', p.checkpoints]);
  if (r.code !== 0) throw new Error(r.stderr);
  mkdirSync(path.join(p.checkpoints, 'info'), { recursive: true });
  writeFileSync(path.join(p.checkpoints, 'info', 'exclude'), EXCLUDE.join('\n') + '\n');
  await git(p, ['config', 'core.bare', 'false']);
}

export async function createCheckpoint(p, label) {
  await ensureRepo(p);
  await git(p, ['add', '-A', '.']);
  await git(p, ['commit', '--quiet', '--allow-empty', '-m', label]);
  return git(p, ['rev-parse', '--short', 'HEAD']);
}

export async function listCheckpoints(p, limit = 30) {
  if (!existsSync(path.join(p.checkpoints, 'HEAD'))) return [];
  const out = await git(p, ['log', `-${limit}`, '--format=%h%x09%cI%x09%s']).catch(() => '');
  return out ? out.split('\n').map((l) => {
    const [ref, time, label] = l.split('\t');
    return { ref, time, label };
  }) : [];
}

export async function changedSince(p, ref = 'HEAD') {
  await ensureRepo(p);
  await git(p, ['add', '-A', '.']);
  const out = await git(p, ['diff', '--cached', '--name-status', ref]).catch(() => '');
  await git(p, ['reset', '--quiet']).catch(() => '');
  return out ? out.split('\n') : [];
}

export async function restoreCheckpoint(p, ref) {
  await ensureRepo(p);
  await git(p, ['reset', '--hard', '--quiet', ref]);
  await git(p, ['clean', '-fd', '--quiet']);
  return git(p, ['rev-parse', '--short', 'HEAD']);
}
