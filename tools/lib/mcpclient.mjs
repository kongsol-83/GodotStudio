import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { loadConfig } from './config.mjs';
import { godotAiAddon, uvPaths } from './godot.mjs';
import { attachArgs, readPluginCfg } from './mcp.mjs';

export class McpSession {
  constructor(child) {
    this.child = child;
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = '';
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        const waiter = msg.id !== undefined && this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter(msg);
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => (this.stderr += c));
  }

  request(method, params = {}, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP ${method} 시간 초과(${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(`MCP ${method}: ${msg.error.message}`));
        else resolve(msg.result);
      });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  notify(method, params = {}) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  async callTool(name, args = {}, timeoutMs) {
    return this.request('tools/call', { name, arguments: args }, timeoutMs);
  }

  close() {
    this.child.stdin.end();
    if (process.platform === 'win32' && this.child.pid) {
      spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else this.child.kill();
  }
}

export const DISCONNECTED = /PLUGIN_DISCONNECTED|no_active_session/;

export async function waitForEditor({ timeoutMs = 180000, intervalMs = 5000 } = {}) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    let session;
    try {
      session = await openGodotAi({ timeoutMs: 60000 });
      const text = toolText(await session.callTool('editor_state', {}, 30000));
      if (!DISCONNECTED.test(text) && /"readiness":"ready"/.test(text)) {
        return { ms: Date.now() - started, state: JSON.parse(text) };
      }
      last = text.slice(0, 200);
    } catch (e) {
      last = e.message;
    } finally {
      session?.close();
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`에디터 연결 시간 초과: ${last}`);
}

export async function openGodotAi({ timeoutMs = 120000 } = {}) {
  const config = loadConfig();
  const { uvx } = uvPaths();
  if (!existsSync(uvx)) throw new Error('uv 가 없습니다. npm run setup');
  const pluginCfg = readPluginCfg(path.join(godotAiAddon(config), 'plugin.cfg'));
  const child = spawn(uvx, attachArgs(config, pluginCfg), {
    windowsHide: true,
    env: { ...process.env, GODOT_AI_DISABLE_TELEMETRY: config.godotAi.telemetry ? '' : 'true' },
  });
  const session = new McpSession(child);
  await session.request(
    'initialize',
    { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'godostudio', version: '0.1.0' } },
    timeoutMs,
  );
  session.notify('notifications/initialized');
  return session;
}

export function toolText(result) {
  return (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}
