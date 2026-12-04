#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parseArgs } from './lib/cli.mjs';
import { loadConfig } from './lib/config.mjs';
import { fromRoot, loadEnv, rel } from './lib/env.mjs';
import { godot, godotAiAddon, godotPaths, uvPaths } from './lib/godot.mjs';
import { steamMcpPaths } from './lib/mcp.mjs';
import { waitForEditor } from './lib/mcpclient.mjs';
import { run } from './lib/proc.mjs';

loadEnv();
const { flags } = parseArgs();
const config = loadConfig();
const checks = [];
const add = (level, name, detail, fix) => checks.push({ level, name, detail, fix });

const major = Number(process.versions.node.split('.')[0]);
add(major >= 24 ? 'ok' : 'fail', 'Node.js', process.version, major >= 24 ? undefined : 'Node 24 이상을 설치하세요');

const git = await run('git', ['--version']);
add(git.code === 0 ? 'ok' : 'fail', 'git', git.stdout.trim() || '미설치', git.code === 0 ? undefined : '체크포인트에 git 이 쓰입니다');

if (process.platform === 'win32') {
  const shellMajor = Number(process.env.PSModulePath?.match(/[\\/]powershell[\\/](\d+)[\\/]modules/i)?.[1]);
  if (shellMajor >= 7) add('ok', '셸', `PowerShell ${shellMajor}`);
  else add('warn', '셸', 'Windows PowerShell 5.1 로 보입니다. 인코딩 문제가 날 수 있습니다', 'PowerShell 7 을 설치하세요');
}

const gp = godotPaths(config);
if (existsSync(gp.console)) {
  const v = await godot(['--version'], { timeoutMs: 30000 });
  const out = v.stdout.trim();
  add(out.startsWith(config.godot.version) ? 'ok' : 'fail', 'Godot', `${out} (${rel(gp.dir)})`);
} else add('fail', 'Godot', `${config.godot.version} 미설치`, 'npm run setup');

const up = uvPaths();
if (existsSync(up.uvx)) {
  const v = await run(up.uv, ['--version']);
  add('ok', 'uv', `${v.stdout.trim()} (${rel(up.dir)})`);
} else add('fail', 'uv', '미설치', 'npm run setup');

add(existsSync(path.join(godotAiAddon(config), 'plugin.cfg')) ? 'ok' : 'fail', 'godot-ai 애드온', `${config.godotAi.version}, 텔레메트리 ${config.godotAi.telemetry ? '켜짐' : '꺼짐'}`, 'npm run setup');
const classes = path.join(gp.api, 'classes');
add(existsSync(classes) ? 'ok' : 'warn', 'API 레퍼런스', existsSync(classes) ? `${rel(classes)} (${readdirSync(classes).length}개)` : '없음', 'node tools/godot.mjs doctool');

const mcpFile = fromRoot('.cursor', 'mcp.json');
let mcpOk = false;
try {
  mcpOk = Boolean(JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers?.['godot-ai']);
} catch {}
add(mcpOk ? 'ok' : 'fail', 'MCP 설정', mcpOk ? '.cursor/mcp.json 에 godot-ai 있음' : '없음', 'node tools/godot.mjs mcp-config');
let allowlist = [];
try {
  allowlist = JSON.parse(readFileSync(fromRoot('.cursor', 'permissions.json'), 'utf8')).mcpAllowlist ?? [];
} catch {}
const allowOk = allowlist.includes('godot-ai:*');
add(allowOk ? 'ok' : 'warn', 'MCP 무승인', allowOk ? 'permissions.json 에 godot-ai:* 있음' : '없음. 무인 실행 중 승인을 기다립니다');

if (config.steamMcp) {
  const { package: name, version, tools } = config.steamMcp;
  let registered = false;
  try {
    registered = Boolean(JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers?.steam);
  } catch {}
  const missing = tools.filter((t) => !allowlist.includes(`steam:${t}`) && !allowlist.includes('steam:*'));
  if (!existsSync(steamMcpPaths(config).entry) || !registered) {
    add('warn', 'Steam MCP', `${name} ${version} 미설치. 레퍼런스 게임 조사가 스토어 페이지를 웹으로 읽습니다`, 'npm run setup');
  } else if (missing.length) {
    add('warn', 'Steam MCP', `permissions.json 에 없는 도구: ${missing.join(', ')}. 조사 중 승인을 기다립니다`);
  } else add('ok', 'Steam MCP', `${name} ${version}, 키 없이 쓰는 도구 ${tools.length}개 무승인`);
}

if (flags.mcp) {
  try {
    const { state } = await waitForEditor({ timeoutMs: 30000 });
    add('ok', '에디터 연결', `${state.project_name} · Godot ${state.godot_version} · ${state.readiness}`);
  } catch (e) {
    add('fail', '에디터 연결', e.message, 'node tools/godot.mjs editor <slug> 로 에디터를 띄운 뒤 다시 확인하세요');
  }
} else add('warn', '에디터 연결', '확인하지 않음', 'npm run doctor -- --mcp (에디터가 떠 있어야 합니다)');

const key = config.paid.image.envKey;
add(process.env[key]?.trim() ? 'ok' : 'warn', '이미지 API 키', process.env[key]?.trim() ? '설정됨' : `.env 의 ${key} 가 비어 있습니다. 유료 아트만 막히고 도형 폴백으로 계속합니다`);

const ICON = { ok: '  OK  ', warn: ' 주의 ', fail: ' 실패 ' };
console.log('');
for (const c of checks) {
  console.log(`[${ICON[c.level]}] ${c.name}\n         ${c.detail}`);
  if (c.fix && c.level !== 'ok') console.log(`         -> ${c.fix}`);
}
const failed = checks.filter((c) => c.level === 'fail').length;
const warned = checks.filter((c) => c.level === 'warn').length;
console.log(`\n${failed ? `실패 ${failed}건, 주의 ${warned}건` : warned ? `주의 ${warned}건` : '전부 정상입니다.'}\n`);
process.exit(failed ? 1 : 0);
