import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

// 에디터가 여럿 떠 있으면 서버의 활성 세션은 하나뿐이다. 호출마다 session_id 를 실어 그 게임의 에디터로만 보낸다
export async function sessionIdFor(session, slug) {
  const text = toolText(await session.callTool('session_manage', { op: 'list' }, 30000));
  let sessions = [];
  try {
    sessions = JSON.parse(text).sessions ?? [];
  } catch {
    sessions = [];
  }
  const want = `/projects/${slug}/game`.toLowerCase();
  const found = sessions.filter((s) => String(s.project_path ?? '').replace(/\\/g, '/').toLowerCase().replace(/\/$/, '').endsWith(want));
  if (found.length !== 1) {
    const seen = sessions.map((s) => s.project_path).join(', ') || '없음';
    throw new Error(`${slug} 의 에디터 세션을 찾지 못했습니다(연결된 에디터: ${seen}). node tools/godot.mjs editor ${slug}`);
  }
  return found[0].session_id;
}

// 에디터는 씬을 저장할 때 스크립트 편집기에 열린 스크립트도 같이 쓴다. 파일 도구로 고친 뒤 에디터가 다시 읽지 않은 스크립트는 옛 내용으로 덮인다.
// 스크립트를 고치는 도구가 아닌 호출 앞에서 .gd 를 읽어 두고, 호출 뒤에 달라진 것을 되돌린다
export function scriptGuard(slug, tool) {
  if (/^(script_|filesystem_)/.test(tool)) return () => [];
  const dir = path.resolve('projects', slug, 'game');
  const snap = new Map();
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'addons') continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.gd')) snap.set(full, readFileSync(full));
    }
  };
  if (existsSync(dir)) walk(dir);
  return () => {
    const restored = [];
    for (const [full, raw] of snap) {
      if (!existsSync(full) || readFileSync(full).equals(raw)) continue;
      writeFileSync(full, raw);
      restored.push(path.relative(dir, full).split(path.sep).join('/'));
    }
    if (restored.length > 0) console.error(`에디터가 ${tool} 중에 옛 내용으로 덮어쓴 스크립트를 되돌렸습니다: ${restored.join(', ')}`);
    return restored;
  };
}

export function toolText(result) {
  return (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}
