#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { emit, fail, log, main } from './lib/cli.mjs';
import { loadConfig, saveConfig } from './lib/config.mjs';
import { CACHE, rel } from './lib/env.mjs';
import {
  addonCache,
  editorEnv,
  godot,
  godotAiAddon,
  godotPaths,
  godotTag,
  uvPaths,
} from './lib/godot.mjs';
import { steamMcpPaths, writeMcpConfig } from './lib/mcp.mjs';
import { openGodotAi, scriptGuard, sessionIdFor, toolText, waitForEditor } from './lib/mcpclient.mjs';
import { download, fileHash, getJson, getText } from './lib/net.mjs';
import { launchDetached, run } from './lib/proc.mjs';
import { requireProject } from './lib/project.mjs';

const GH = 'https://api.github.com/repos';

async function extract(zip, dest) {
  mkdirSync(dest, { recursive: true });
  const r = await run('tar', ['-xf', zip, '-C', dest]);
  if (r.code !== 0) throw new Error(`압축 해제 실패: ${zip}\n${r.stderr}`);
}

async function installGodot(config) {
  const p = godotPaths(config);
  if (existsSync(p.console)) return log(`Godot ${godotTag(config)} 설치됨`);
  const tag = godotTag(config);
  const base = `https://github.com/godotengine/godot/releases/download/${tag}`;
  const sums = await getText(`${base}/SHA512-SUMS.txt`);
  const expected = sums.split(/\r?\n/).find((l) => l.endsWith(p.zipName))?.split(/\s+/)[0];
  if (!expected) throw new Error(`SHA512-SUMS 에 ${p.zipName} 이 없습니다`);
  const zip = path.join(CACHE, 'downloads', p.zipName);
  if (!existsSync(zip) || fileHash(zip, 'sha512') !== expected) {
    log(`Godot ${tag} 내려받는 중`);
    await download(`${base}/${p.zipName}`, zip);
  }
  if (fileHash(zip, 'sha512') !== expected) throw new Error('Godot 압축 파일의 SHA512 가 맞지 않습니다');
  await extract(zip, p.dir);
  writeFileSync(path.join(p.dir, '_sc_'), '');
  log(`Godot ${tag} -> ${rel(p.dir)}`);
}

async function installUv(config) {
  const p = uvPaths();
  const versionFile = path.join(p.dir, 'VERSION');
  if (existsSync(p.uvx) && existsSync(versionFile) && readFileSync(versionFile, 'utf8').trim() === config.uv.version) {
    return log(`uv ${config.uv.version} 설치됨`);
  }
  const name = 'uv-x86_64-pc-windows-msvc.zip';
  const base = `https://github.com/astral-sh/uv/releases/download/${config.uv.version}`;
  const expected = (await getText(`${base}/${name}.sha256`)).trim().split(/\s+/)[0];
  const zip = path.join(CACHE, 'downloads', `uv-${config.uv.version}.zip`);
  await download(`${base}/${name}`, zip);
  if (fileHash(zip, 'sha256') !== expected) throw new Error('uv 압축 파일의 SHA256 이 맞지 않습니다');
  rmSync(p.dir, { recursive: true, force: true });
  await extract(zip, p.dir);
  writeFileSync(versionFile, config.uv.version + '\n');
  log(`uv ${config.uv.version} -> ${rel(p.dir)}`);
}

async function installGodotAi(config) {
  const dest = godotAiAddon(config);
  if (existsSync(path.join(dest, 'plugin.cfg'))) return log(`godot-ai ${config.godotAi.version} 캐시됨`);
  const base = `https://github.com/hi-godot/godot-ai/releases/download/v${config.godotAi.version}`;
  const manifest = await getJson(`${base}/godot-ai-v4-plugin.manifest.json`);
  const zip = path.join(CACHE, 'downloads', `godot-ai-${config.godotAi.version}.zip`);
  await download(`${base}/${manifest.asset.name}`, zip);
  if (fileHash(zip, 'sha256') !== manifest.asset.sha256) throw new Error('godot-ai 압축 파일의 SHA256 이 매니페스트와 다릅니다');
  const root = addonCache('godot_ai', config.godotAi.version);
  rmSync(root, { recursive: true, force: true });
  await extract(zip, root);
  for (const item of manifest.inventory) {
    const file = path.join(root, item.path);
    if (!existsSync(file) || fileHash(file, 'sha256') !== item.sha256) throw new Error(`godot-ai 파일 검증 실패: ${item.path}`);
  }
  log(`godot-ai ${config.godotAi.version} -> ${rel(root)} (파일 ${manifest.inventory.length}개 검증)`);
}

async function installSteamMcp(config) {
  if (!config.steamMcp) return;
  const { package: name, version, integrity } = config.steamMcp;
  const p = steamMcpPaths(config);
  if (existsSync(p.entry)) return log(`${name} ${version} 캐시됨`);
  const [algorithm, expected] = integrity.split(/-(.*)/);
  const tgz = path.join(CACHE, 'downloads', `${name}-${version}.tgz`);
  await download(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, tgz);
  if (Buffer.from(fileHash(tgz, algorithm), 'hex').toString('base64') !== expected) {
    throw new Error(`${name} 압축 파일의 ${algorithm} 이 studio.config.json 의 integrity 와 다릅니다`);
  }
  rmSync(p.dir, { recursive: true, force: true });
  await extract(tgz, p.dir);
  log(`${name} ${version} -> ${rel(p.dir)}`);
}

async function doctool(config) {
  const p = godotPaths(config);
  if (existsSync(path.join(p.api, 'classes'))) return log(`API 레퍼런스 ${rel(p.api)} 있음`);
  mkdirSync(p.api, { recursive: true });
  const r = await godot(['--headless', '--doctool', p.api, '--no-docbase'], { timeoutMs: 300000 });
  const classes = path.join(p.api, 'classes');
  if (!existsSync(classes) && existsSync(path.join(p.api, 'doc', 'classes'))) {
    cpSync(path.join(p.api, 'doc', 'classes'), classes, { recursive: true });
  }
  if (!existsSync(classes)) throw new Error(`doctool 결과가 없습니다\n${r.stdout}\n${r.stderr}`);
  log(`API 레퍼런스 -> ${rel(classes)} (${readdirSync(classes).length}개 클래스)`);
}

async function latest(_, flags) {
  const config = loadConfig();
  const releases = await getJson(`${GH}/godotengine/godot/releases?per_page=20`);
  const stable = releases
    .filter((r) => !r.prerelease && /^4\.\d+(\.\d+)?-stable$/.test(r.tag_name))
    .map((r) => r.tag_name.replace('-stable', ''))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  const godotAi = (await getJson(`${GH}/hi-godot/godot-ai/releases/latest`)).tag_name.replace(/^v/, '');
  const uv = (await getJson(`${GH}/astral-sh/uv/releases/latest`)).tag_name;
  const found = { godot: stable, godotAi, uv };
  const current = { godot: config.godot.version, godotAi: config.godotAi.version, uv: config.uv.version };
  emit({ current, latest: found });
  if (flags.pin) {
    config.godot.version = stable;
    config.godotAi.version = godotAi;
    config.uv.version = uv;
    saveConfig(config);
    log('studio.config.json 에 고정했습니다. npm run setup 으로 설치하세요.');
  }
}

async function install() {
  const config = loadConfig();
  await installGodot(config);
  await installUv(config);
  await installGodotAi(config);
  await installSteamMcp(config);
  log(`MCP 설정 -> ${rel(writeMcpConfig(config))}`);
  await doctool(config);
}

function readEditorState(p) {
  return existsSync(p.editorState) ? JSON.parse(readFileSync(p.editorState, 'utf8')) : null;
}

async function pidAlive(pid) {
  const r = await run('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV']);
  return r.stdout.includes(`"${pid}"`);
}

async function editor([slug], flags) {
  const p = requireProject(slug);
  let state = readEditorState(p);
  if (state && (await pidAlive(state.pid))) {
    log(`에디터가 이미 떠 있습니다 (pid ${state.pid})`);
  } else {
    const { editor: exe } = godotPaths();
    const pid = launchDetached(exe, ['--editor', '--path', p.game], { cwd: p.game, env: editorEnv() });
    state = { pid, startedAt: new Date().toISOString() };
    mkdirSync(p.studio, { recursive: true });
    writeFileSync(p.editorState, JSON.stringify(state, null, 2) + '\n');
  }
  if (flags.wait) {
    const config = loadConfig();
    const { ms, state: editorState } = await waitForEditor({ timeoutMs: config.editor.connectTimeoutSec * 1000 });
    state = { ...state, connectedMs: ms, project: editorState.project_name, scene: editorState.current_scene };
  }
  emit(state);
}

async function editorStop([slug]) {
  const p = requireProject(slug);
  const state = readEditorState(p);
  if (!state || !(await pidAlive(state.pid))) {
    rmSync(p.editorState, { force: true });
    return log('떠 있는 에디터가 없습니다');
  }
  await run('taskkill', ['/PID', String(state.pid), '/T', '/F']);
  rmSync(p.editorState, { force: true });
  log(`에디터를 닫았습니다 (pid ${state.pid})`);
}

async function editorStatus([slug]) {
  const p = requireProject(slug);
  const state = readEditorState(p);
  const alive = state ? await pidAlive(state.pid) : false;
  emit({ running: alive, ...(state ?? {}) });
  return alive ? 0 : 1;
}

async function mcpPing(_, flags) {
  const timeoutMs = Number(flags.timeout ?? 120) * 1000;
  const session = await openGodotAi({ timeoutMs });
  try {
    const tools = await session.request('tools/list', {}, timeoutMs);
    const names = tools.tools.map((t) => t.name);
    let editorState = null;
    if (names.includes('editor_state')) editorState = toolText(await session.callTool('editor_state', {}, timeoutMs));
    emit({ tools: names.length, names, editorState });
  } finally {
    session.close();
  }
}

async function mcpCall([name], flags) {
  if (!name) fail('사용법: node tools/godot.mjs mcp-call <도구> --args <json 파일> [--slug <slug>]');
  const args = flags.args ? JSON.parse(readFileSync(flags.args, 'utf8')) : {};
  const session = await openGodotAi();
  try {
    if (flags.slug) args.session_id = await sessionIdFor(session, String(flags.slug));
    const restore = flags.slug ? scriptGuard(String(flags.slug), name) : () => [];
    const result = await session.callTool(name, args, Number(flags.timeout ?? 120) * 1000);
    restore();
    emit(result);
    return result.isError ? 1 : 0;
  } finally {
    session.close();
  }
}

async function runGame([slug]) {
  const p = requireProject(slug);
  const args = process.argv.slice(process.argv.indexOf(slug) + 1);
  const r = await godot(['--path', p.game, ...args], { onLine: (l) => log(l) });
  return r.code;
}

async function paths() {
  const config = loadConfig();
  emit({ ...godotPaths(config), uv: uvPaths(), godotAi: godotAiAddon(config) });
}

await main(
  {
    latest,
    install,
    doctool: () => doctool(loadConfig()),
    'mcp-config': () => log(rel(writeMcpConfig())),
    paths,
    editor,
    'editor-stop': editorStop,
    'editor-status': editorStatus,
    'mcp-ping': mcpPing,
    'mcp-call': mcpCall,
    run: runGame,
  },
  `사용법: node tools/godot.mjs <명령>
  latest [--pin]        최신 안정판 조회, --pin 이면 studio.config.json 에 고정
  install               Godot, uv, godot-ai, Steam MCP 를 .cache 에 받고 MCP 설정과 API 레퍼런스를 만든다
  doctool               설치된 버전의 API 레퍼런스를 .cache/godot-api 에 뽑는다
  mcp-config            .cursor/mcp.json 의 godot-ai 와 steam 항목을 다시 쓴다
  paths                 설치 경로
  editor <slug>         에디터를 띄운다(uv 를 PATH 에 붙이고 텔레메트리를 끈다)
  editor-stop <slug>    에디터를 닫는다
  editor-status <slug>  에디터가 떠 있는지
  mcp-ping              godot-ai 에 붙어 도구 목록과 에디터 상태를 본다
  mcp-call <도구> --args <파일> [--slug <slug>]  godot-ai 도구 하나를 부른다. --slug 를 주면 그 게임의 에디터로만 보낸다(에디터가 여럿일 때)
  run <slug> [인자...]   게임을 실행한다`,
);
