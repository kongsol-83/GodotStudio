#!/usr/bin/env node
import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, parseArgs } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { rel } from './lib/env.mjs';
import { godot, logErrors } from './lib/godot.mjs';
import { requireProject } from './lib/project.mjs';

const VALID_MODES = new Set([
  'sidebar_compact_crow',
  'sidebar_wide_panorama',
  'haggle',
  'tray',
  'ending',
  'onboarding',
  'stage_incident',
  'ux_overhaul',
  'merchant_shop',
  'zone_poles',
  'street_cat_life',
  'real_weather',
]);

const { positional, flags } = parseArgs();
const [slug] = positional;
if (!slug) {
  console.error([
    '사용법: npm run capture -- <slug> [옵션]',
    '  기본 프레임 캡처: [--scene <씬 ID>] [--frames 60,180] [--seed N] [--clean]',
    '  5모드 실기 GPU 캡처: --mode <sidebar_compact_crow|sidebar_wide_panorama|haggle|tray|ending> [--clean]',
    '    sidebar_compact_crow : [--width 180] [--height 540] [--time 22:30] [--form evo_01_crow]',
    '    sidebar_wide_panorama: [--width 360|540|900|1620] [--zones all|1..8] [--scroll 0|mid|max|<px>] [--time 22:30] [--form ...]',
    '    haggle               : [--buyer cat|broker|collector|watchmaker|captain] [--mood idle|tail|ears|sour|settle]',
    '    tray                 : [--mbti intj|enfp|...] [--stage 1|2|3] [--form evo_01_crow|t3_cyberpunk|...]',
    '    ending               : [--ending kept|sold] [--buyer cat|...] [--form t3_cyberpunk|...] [--act 1|2|3|all]',
  ].join('\n'));
  process.exit(2);
}

const p = requireProject(slug);
const config = loadConfig();
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = flags.out ? path.resolve(String(flags.out)) : path.join(p.studio, 'captures', stamp);
mkdirSync(out, { recursive: true });

const mode = flags.mode ? String(flags.mode).trim().toLowerCase() : '';
if (mode && !VALID_MODES.has(mode)) {
  fail(`알 수 없는 --mode: ${mode} (${[...VALID_MODES].join(' | ')})`);
}

const frames = String(flags.frames ?? '60');
if (!mode && !/^\d+(,\d+)*$/.test(frames)) fail('--frames 는 60,180 처럼 숫자를 쉼표로');

const maxFrame = mode
  ? config.launch.fixedFps * 20
  : Math.max(...frames.split(',').map(Number)) + config.launch.fixedFps * 10;

const userArgs = [
  `--capture=${out.split(path.sep).join('/')}`,
  `--seed=${flags.seed ?? 1}`,
  `--capture_frames=${frames}`,
];
if (flags.scene) userArgs.push(`--capture_scene=${flags.scene}`);
if (flags.clean !== undefined && flags.clean !== false && String(flags.clean).toLowerCase() !== '0' && String(flags.clean).toLowerCase() !== 'false') {
  userArgs.push('--capture_clean=1');
}
if (mode) userArgs.push(`--capture_mode=${mode}`);

const PASSTHROUGH = [
  ['width', 'capture_width'],
  ['height', 'capture_height'],
  ['zones', 'capture_zones'],
  ['scroll', 'capture_scroll'],
  ['buyer', 'capture_buyer'],
  ['mood', 'capture_mood'],
  ['mbti', 'capture_mbti'],
  ['stage', 'capture_stage'],
  ['form', 'capture_form'],
  ['ending', 'capture_ending'],
  ['act', 'capture_act'],
  ['time', 'capture_time'],
];
for (const [cliKey, godotKey] of PASSTHROUGH) {
  if (flags[cliKey] !== undefined && flags[cliKey] !== false && flags[cliKey] !== true) {
    userArgs.push(`--${godotKey}=${flags[cliKey]}`);
  }
}

const args = [
  '--path', p.game,
  '--fixed-fps', String(config.launch.fixedFps),
  '--position', config.launch.windowPosition,
  '--quit-after', String(maxFrame),
  '--',
  ...userArgs,
];

const r = await godot(args, { timeoutMs: 180000 });
const shots = readdirSync(out)
  .filter((f) => f.endsWith('.png'))
  .sort()
  .map((f) => rel(path.join(out, f)));
emit({ ok: r.code === 0 && shots.length > 0, mode: mode || 'frames', shots, errors: logErrors(r.stdout + r.stderr) });
process.exit(r.code === 0 && shots.length ? 0 : 1);
