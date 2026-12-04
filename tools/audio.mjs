#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { registerAsset } from './lib/assets.mjs';
import { emit, fail, main } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { rel } from './lib/env.mjs';
import { requireProject } from './lib/project.mjs';

const EXT = new Set(['.wav', '.ogg', '.mp3']);

async function add([slug, id, file], flags) {
  const p = requireProject(slug);
  if (!/^[a-z][a-z0-9_]*$/.test(id ?? '')) fail('에셋 ID 는 소문자, 숫자, _ 만 씁니다');
  if (!file || !existsSync(file)) fail('소리 파일 경로를 주세요');
  const ext = path.extname(file).toLowerCase();
  if (!EXT.has(ext)) fail(`지원하는 형식: ${[...EXT].join(', ')}`);
  if (!flags.source || !flags.license) fail('--source "<출처>" --license "<라이선스>" 를 주세요');
  const dir = path.join(p.game, 'assets', 'audio');
  mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${id}${ext}`);
  copyFileSync(file, dest);
  registerAsset(p, { id, resPath: `res://assets/audio/${id}${ext}`, kind: 'audio', source: String(flags.source), license: String(flags.license) });
  emit({ asset: id, file: rel(dest), registered: 'data/assets.csv' });
}

async function gen() {
  const provider = loadConfig().paid.audio.provider;
  fail(`유료 오디오 생성기가 설정되지 않았습니다(studio.config.json paid.audio.provider=${provider}). 라이선스가 맞는 파일을 add 로 등록하세요`);
}

await main(
  { add, gen },
  `사용법: npm run audio -- <명령> <slug> ...
  add <slug> <id> <파일> --source "<출처>" --license "<라이선스>"   game/assets/audio 로 복사하고 assets.csv 에 등록
  gen                                                         유료 오디오 생성(설정된 생성기가 있을 때만)`,
);
