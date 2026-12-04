import { existsSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { CACHE } from './env.mjs';
import { run } from './proc.mjs';

export function godotTag(config = loadConfig()) {
  return `${config.godot.version}-${config.godot.flavor}`;
}

export function godotPaths(config = loadConfig()) {
  const tag = godotTag(config);
  const dir = path.join(CACHE, 'godot', tag);
  const base = `Godot_v${tag}_${config.godot.platform}`;
  return {
    dir,
    zipName: `${base}.exe.zip`,
    editor: path.join(dir, `${base}.exe`),
    console: path.join(dir, `${base}_console.exe`),
    templates: path.join(dir, 'editor_data', 'export_templates', tag.replace('-', '.')),
    api: path.join(CACHE, 'godot-api', tag),
  };
}

export function uvPaths() {
  const dir = path.join(CACHE, 'uv');
  return { dir, uv: path.join(dir, 'uv.exe'), uvx: path.join(dir, 'uvx.exe') };
}

export function addonCache(name, version) {
  return path.join(CACHE, 'addons', name, version);
}

export function godotAiAddon(config = loadConfig()) {
  return path.join(addonCache('godot_ai', config.godotAi.version), 'addons', 'godot_ai');
}

export function isInstalled(config = loadConfig()) {
  return existsSync(godotPaths(config).console);
}

export function editorEnv(config = loadConfig()) {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  env[pathKey] = `${uvPaths().dir}${path.delimiter}${env[pathKey] ?? ''}`;
  if (!config.godotAi.telemetry) {
    env.GODOT_AI_DISABLE_TELEMETRY = 'true';
    env.DISABLE_TELEMETRY = 'true';
  }
  return env;
}

export async function godot(args, { cwd, timeoutMs = 0, onLine, env } = {}) {
  const { console: exe } = godotPaths();
  if (!existsSync(exe)) throw new Error('Godot 가 설치되지 않았습니다. npm run setup');
  return run(exe, args, { cwd, timeoutMs, onLine, env: env ?? editorEnv() });
}

const ERROR_LINE = /^(SCRIPT ERROR|ERROR|Parse Error|USER SCRIPT ERROR|USER ERROR)\b|^\s*(SCRIPT ERROR|ERROR):/;
const IGNORED = [/Condition "!FileAccess::exists/i, /remote port number must be between/i, /Remote Debugger: Unable to connect/i];

export function logErrors(text) {
  return text
    .split(/\r?\n/)
    .filter((l) => ERROR_LINE.test(l) && !IGNORED.some((r) => r.test(l)));
}
