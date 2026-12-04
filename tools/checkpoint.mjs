#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { emit, fail, log, main } from './lib/cli.mjs';
import { changedSince, createCheckpoint, listCheckpoints, restoreCheckpoint } from './lib/checkpoint.mjs';
import { loadConfig } from './lib/config.mjs';
import { editorEnv, godotPaths } from './lib/godot.mjs';
import { waitForEditor } from './lib/mcpclient.mjs';
import { launchDetached, run } from './lib/proc.mjs';
import { requireProject } from './lib/project.mjs';

async function editorPid(p) {
  if (!existsSync(p.editorState)) return null;
  const { pid } = JSON.parse(readFileSync(p.editorState, 'utf8'));
  const r = await run('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV']);
  return r.stdout.includes(`"${pid}"`) ? pid : null;
}

async function create([slug], flags) {
  const p = requireProject(slug);
  emit({ ref: await createCheckpoint(p, String(flags.label ?? 'manual')) });
}

async function list([slug]) {
  emit(await listCheckpoints(requireProject(slug)));
}

async function diff([slug, ref]) {
  emit(await changedSince(requireProject(slug), ref ?? 'HEAD'));
}

async function restore([slug, ref]) {
  if (!ref) fail('사용법: npm run checkpoint -- restore <slug> <ref>');
  const p = requireProject(slug);
  const pid = await editorPid(p);
  if (pid) {
    log(`에디터를 닫습니다 (pid ${pid})`);
    await run('taskkill', ['/PID', String(pid), '/T', '/F']);
  }
  const head = await restoreCheckpoint(p, ref);
  let editor = null;
  if (pid) {
    const newPid = launchDetached(godotPaths().editor, ['--editor', '--path', p.game], { cwd: p.game, env: editorEnv() });
    writeFileSync(p.editorState, JSON.stringify({ pid: newPid, startedAt: new Date().toISOString() }, null, 2) + '\n');
    editor = await waitForEditor({ timeoutMs: loadConfig().editor.connectTimeoutSec * 1000 }).then(() => ({ pid: newPid })).catch((e) => ({ pid: newPid, error: e.message }));
  }
  emit({ restored: head, editorRelaunched: editor });
}

await main(
  { create, list, diff, restore },
  `사용법: npm run checkpoint -- <명령> <slug>   스튜디오 전용 git(.studio/checkpoints.git). 게임 프로젝트의 git 과 무관하다
  create <slug> [--label]   지금 상태를 남긴다
  list <slug>               체크포인트 목록
  diff <slug> [ref]         ref 이후 바뀐 파일
  restore <slug> <ref>      에디터를 닫고 되돌린 뒤 다시 띄운다`,
);
