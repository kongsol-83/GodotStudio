#!/usr/bin/env node
import { readdirSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, parseArgs } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { rel } from './lib/env.mjs';
import { godot, logErrors } from './lib/godot.mjs';
import { requireProject } from './lib/project.mjs';

const { positional, flags } = parseArgs();
const [slug] = positional;
if (!slug) {
  console.error('사용법: npm run capture -- <slug> [--scene <씬 ID>] [--frames 60,180] [--seed N]   창을 화면 밖에 띄워 지정 프레임의 스크린샷을 남긴다');
  process.exit(2);
}
const p = requireProject(slug);
const config = loadConfig();
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = path.join(p.studio, 'captures', stamp);
const frames = String(flags.frames ?? '60');
if (!/^\d+(,\d+)*$/.test(frames)) fail('--frames 는 60,180 처럼 숫자를 쉼표로');
const args = [
  '--path', p.game, '--fixed-fps', String(config.launch.fixedFps), '--position', config.launch.windowPosition,
  '--quit-after', String(Math.max(...frames.split(',').map(Number)) + config.launch.fixedFps * 10),
  '--', `--capture=${out.split(path.sep).join('/')}`, `--seed=${flags.seed ?? 1}`, `--capture_frames=${frames}`,
];
if (flags.scene) args.push(`--capture_scene=${flags.scene}`);
const r = await godot(args, { timeoutMs: 180000 });
const shots = readdirSync(out).filter((f) => f.endsWith('.png')).map((f) => rel(path.join(out, f)));
emit({ ok: r.code === 0 && shots.length > 0, shots, errors: logErrors(r.stdout + r.stderr) });
process.exit(r.code === 0 && shots.length ? 0 : 1);
