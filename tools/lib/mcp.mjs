import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { fromRoot } from './env.mjs';
import { godotAiAddon } from './godot.mjs';

const PUBLIC_INDEX = 'https://pypi.org/simple';

export function readPluginCfg(file) {
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(\w+)="(.*)"$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function attachArgs(config, pluginCfg) {
  const args = [
    '--isolated', '--no-config', '--no-env-file', '--no-sources', '--no-build',
    '--index-strategy', 'first-index', '--keyring-provider', 'disabled',
    '--exclude-newer', pluginCfg.dependency_cutoff,
    '--exclude-newer-package', 'godot-ai=false',
    '--python', pluginCfg.python_request,
    '--index', PUBLIC_INDEX, '--default-index', PUBLIC_INDEX,
    '--find-links', `${PUBLIC_INDEX}/godot-ai/`,
    '--link-mode', 'copy',
    '--from', `godot-ai==${pluginCfg.version}`, 'godot-ai',
    'attach', '--port', String(config.godotAi.httpPort), '--ws-port', String(config.godotAi.wsPort),
  ];
  if (!config.godotAi.telemetry) args.push('--disable-telemetry');
  return args;
}

export function steamMcpPaths(config = loadConfig()) {
  const { package: name, version } = config.steamMcp;
  const parts = ['.cache', 'mcp', name, version];
  return {
    dir: fromRoot(...parts),
    entry: fromRoot(...parts, 'package', 'dist', 'index.js'),
    workspaceEntry: ['${workspaceFolder}', ...parts, 'package', 'dist', 'index.js'].join('/'),
  };
}

export function writeMcpConfig(config = loadConfig()) {
  const cfgFile = path.join(godotAiAddon(config), 'plugin.cfg');
  if (!existsSync(cfgFile)) throw new Error('godot-ai 애드온이 캐시에 없습니다. npm run setup');
  const pluginCfg = readPluginCfg(cfgFile);
  if (pluginCfg.version !== config.godotAi.version) {
    throw new Error(`애드온 버전 ${pluginCfg.version} 이 설정 ${config.godotAi.version} 과 다릅니다`);
  }
  const file = fromRoot('.cursor', 'mcp.json');
  const existing = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  existing.mcpServers ??= {};
  existing.mcpServers['godot-ai'] = {
    command: '${workspaceFolder}/.cache/uv/uvx.exe',
    args: attachArgs(config, pluginCfg),
    env: config.godotAi.telemetry ? {} : { GODOT_AI_DISABLE_TELEMETRY: 'true' },
  };
  if (config.steamMcp && existsSync(steamMcpPaths(config).entry)) {
    existing.mcpServers.steam = {
      command: 'node',
      args: [steamMcpPaths(config).workspaceEntry],
      env: { LOG_LEVEL: 'warn' },
    };
  } else delete existing.mcpServers.steam;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(existing, null, 2) + '\n');
  return file;
}
