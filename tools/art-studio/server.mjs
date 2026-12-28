import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { detectAseprite, openInAseprite, revealInExplorer } from './aseprite-cli.mjs';
import {
  applyCompiledOutputs,
  compileAsepriteBuffer,
  ensureWorkAseprite,
  promoteStagedSlot,
  replaceSinglePng,
  revertSlotToOriginal,
  workAsepritePath,
} from './compiler.mjs';
import { loadContract } from './contract.mjs';
import { timingSafePasswordEqual } from './crypto.mjs';
import { exportArtKit, importArtKit } from './kit.mjs';
import { getLiveGameStatus, pingAssetReload, sendGameCommand } from './probe-bridge.mjs';
import {
  AUDIO_MIME,
  findAudioAsset,
  loadSoundCatalog,
  parseByteRange,
  soundAnalysis,
  soundLevels,
  soundSpectrogramPng,
} from './sounds.mjs';
import {
  atomicWriteFile,
  getSlotState,
  loadManifest,
  saveManifest,
  studioPaths,
  updateSlotState,
} from './state.mjs';
import { startWorkWatcher } from './watcher.mjs';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');

function readBody(req, maxBytes = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('업로드 크기 제한(64MB)을 초과했습니다'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  });
  res.end(body);
}

function sendBytes(res, status, contentType, buf, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': buf.length,
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(buf);
}

function buildStatePayload(project, contract, manifest) {
  const paths = studioPaths(project);
  const slots = contract.slots.map((slot) => {
    const st = getSlotState(manifest, slot.id);
    const workFile = workAsepritePath(project, slot);
    const hasOriginal = slot.assetIds.some((id) => existsSync(path.join(paths.originals, `${id}.png`)));
    const hasStaged = slot.assetIds.some((id) => existsSync(path.join(paths.staging, slot.id, `${id}.png`)));
    return {
      ...slot,
      state: st,
      hasWorkFile: existsSync(workFile),
      hasOriginal,
      hasStaged,
    };
  });

  const counts = { total: slots.length, draft: 0, todo: 0, wip: 0, review: 0, approved: 0, keep: 0, warned: 0, rejected: 0 };
  for (const s of slots) {
    counts[s.state.status] = (counts[s.state.status] ?? 0) + 1;
    if (s.state.lastReport && !s.state.lastReport.ok) counts.rejected++;
    else if (s.state.lastReport?.warnings?.length) counts.warned++;
  }

  return {
    slug: contract.slug,
    title: contract.title,
    totalAssets: contract.totalAssets,
    palette: contract.palette,
    categories: contract.categories,
    counts,
    slots,
    settings: manifest.settings,
    aseprite: detectAseprite(manifest.settings.asepritePath),
    game: getLiveGameStatus(project),
    simulator: contract.simulator,
    remotePresets: contract.remotePresets,
  };
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

export function createArtStudioServer(project, options = {}) {
  const {
    port = 4317,
    host = '127.0.0.1',
    enableWatcher = true,
    password = '',
  } = options;
  const requiredPassword = String(password ?? '').trim();
  const sessions = new Map();
  const SESSION_COOKIE = 'art_studio_session';
  const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

  const isAuthenticated = (req) => {
    if (!requiredPassword) return true;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return false;
    const exp = sessions.get(token);
    if (!exp || exp < Date.now()) {
      sessions.delete(token);
      return false;
    }
    sessions.set(token, Date.now() + SESSION_TTL_MS);
    return true;
  };

  let contract = loadContract(project);
  const sseClients = new Set();

  const broadcast = (event) => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  };

  const watcher = enableWatcher
    ? startWorkWatcher(project, () => contract, (ev) => broadcast(ev))
    : null;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method ?? 'GET';

      // Static UI files
      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        return sendBytes(res, 200, 'text/html; charset=utf-8', readFileSync(path.join(UI_DIR, 'index.html')));
      }
      if (method === 'GET' && pathname === '/studio.css') {
        return sendBytes(res, 200, 'text/css; charset=utf-8', readFileSync(path.join(UI_DIR, 'studio.css')));
      }
      if (method === 'GET' && pathname === '/studio.js') {
        return sendBytes(res, 200, 'application/javascript; charset=utf-8', readFileSync(path.join(UI_DIR, 'studio.js')));
      }
      if (method === 'GET' && pathname === '/browser-codec.js') {
        return sendBytes(res, 200, 'application/javascript; charset=utf-8', readFileSync(path.join(UI_DIR, 'browser-codec.js')));
      }
      if (method === 'GET' && pathname === '/stage-renderer.js') {
        return sendBytes(res, 200, 'application/javascript; charset=utf-8', readFileSync(path.join(UI_DIR, 'stage-renderer.js')));
      }
      if (method === 'GET' && pathname === '/sound-preview.js') {
        return sendBytes(res, 200, 'application/javascript; charset=utf-8', readFileSync(path.join(UI_DIR, 'sound-preview.js')));
      }

      // Auth endpoints (always accessible)
      if (method === 'GET' && pathname === '/api/auth/status') {
        return sendJson(res, 200, {
          required: Boolean(requiredPassword),
          authenticated: isAuthenticated(req),
          slug: project.slug,
          title: contract.title,
        });
      }
      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJson(req);
        if (!requiredPassword || timingSafePasswordEqual(requiredPassword, body.password ?? '')) {
          const token = crypto.randomBytes(32).toString('hex');
          sessions.set(token, Date.now() + SESSION_TTL_MS);
          const payload = Buffer.from(JSON.stringify({ ok: true }), 'utf8');
          res.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'content-length': payload.length,
            'cache-control': 'no-store',
            'set-cookie': `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400`,
          });
          res.end(payload);
          return;
        }
        return sendJson(res, 401, { ok: false, error: '비밀번호가 올바르지 않습니다' });
      }
      if (method === 'POST' && pathname === '/api/auth/logout') {
        const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        if (token) sessions.delete(token);
        const payload = Buffer.from(JSON.stringify({ ok: true }), 'utf8');
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'content-length': payload.length,
          'cache-control': 'no-store',
          'set-cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
        });
        res.end(payload);
        return;
      }

      // Guard all remaining /api/* endpoints when ART_STUDIO_PASSWORD is active
      if (pathname.startsWith('/api/') && !isAuthenticated(req)) {
        return sendJson(res, 401, { error: '접속 비밀번호 인증이 필요합니다', authRequired: true });
      }

      // SSE live updates
      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        res.write(`data: ${JSON.stringify({ type: 'hello', slug: project.slug })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      // State
      if (method === 'GET' && pathname === '/api/state') {
        if (url.searchParams.get('refresh') === '1') {
          contract = loadContract(project);
        }
        const manifest = loadManifest(project);
        return sendJson(res, 200, buildStatePayload(project, contract, manifest));
      }

      // Asset PNG serving (live / original / staged)
      const assetMatch = pathname.match(/^\/api\/asset\/([^/]+)$/);
      if (method === 'GET' && assetMatch) {
        const assetId = assetMatch[1];
        const variant = url.searchParams.get('variant') ?? 'live';
        const slotId = url.searchParams.get('slotId') ?? '';
        const asset = contract.assetsById.get(assetId);
        if (!asset) return sendJson(res, 404, { error: '에셋을 찾을 수 없습니다' });

        const paths = studioPaths(project);
        let file = asset.absPath;
        if (variant === 'original') {
          const orig = path.join(paths.originals, `${assetId}.png`);
          if (existsSync(orig)) file = orig;
        } else if (variant === 'staged' && slotId) {
          const staged = path.join(paths.staging, slotId, `${assetId}.png`);
          if (existsSync(staged)) file = staged;
        }
        if (!existsSync(file)) return sendJson(res, 404, { error: '이미지 파일이 없습니다' });
        return sendBytes(res, 200, 'image/png', readFileSync(file));
      }

      // Sound preview (sounds.csv + audio assets + math recipes)
      if (method === 'GET' && pathname === '/api/sounds') {
        const cat = loadSoundCatalog(project);
        return sendJson(res, 200, { categories: cat.categories, sounds: cat.sounds, tracks: cat.tracks });
      }
      if (method === 'GET' && pathname === '/api/sound-levels') {
        return sendJson(res, 200, soundLevels(project));
      }
      const soundInfoMatch = pathname.match(/^\/api\/sound\/([^/]+)\/(info|spectrogram\.png)$/);
      if (method === 'GET' && soundInfoMatch) {
        const assetId = soundInfoMatch[1];
        if (soundInfoMatch[2] === 'info') {
          const info = soundAnalysis(project, assetId);
          if (!info) return sendJson(res, 404, { error: '오디오 에셋을 찾을 수 없습니다' });
          return sendJson(res, 200, info);
        }
        const png = soundSpectrogramPng(project, assetId);
        if (!png) return sendJson(res, 404, { error: '스펙트로그램을 만들 수 없는 에셋입니다(WAV 만 지원)' });
        return sendBytes(res, 200, 'image/png', png);
      }
      const soundFileMatch = pathname.match(/^\/api\/sound-file\/([^/]+)$/);
      if (method === 'GET' && soundFileMatch) {
        const asset = findAudioAsset(project, soundFileMatch[1]);
        if (!asset) return sendJson(res, 404, { error: '오디오 파일이 없습니다' });
        const buf = readFileSync(asset.abs);
        const mime = AUDIO_MIME[path.extname(asset.abs).slice(1).toLowerCase()] ?? 'application/octet-stream';
        const range = parseByteRange(req.headers.range, buf.length);
        if (req.headers.range && !range) {
          res.writeHead(416, { 'content-range': `bytes */${buf.length}` });
          return res.end();
        }
        if (range) {
          return sendBytes(res, 206, mime, buf.subarray(range.start, range.end + 1), {
            'accept-ranges': 'bytes',
            'content-range': `bytes ${range.start}-${range.end}/${buf.length}`,
          });
        }
        return sendBytes(res, 200, mime, buf, { 'accept-ranges': 'bytes' });
      }

      // Remote screenshot
      if (method === 'GET' && pathname === '/api/remote/screenshot') {
        const shot = studioPaths(project).shotFile;
        if (!existsSync(shot)) return sendJson(res, 404, { error: '아직 캡처된 화면이 없습니다' });
        return sendBytes(res, 200, 'image/png', readFileSync(shot));
      }

      // Slot routes
      const slotMatch = pathname.match(/^\/api\/slot\/([^/]+)\/([a-z-]+)$/);
      if (slotMatch) {
        const slotId = slotMatch[1];
        const action = slotMatch[2];
        const slot = contract.slotsById.get(slotId);
        if (!slot) return sendJson(res, 404, { error: `슬롯을 찾을 수 없습니다: ${slotId}` });

        if (method === 'GET' && action === 'aseprite') {
          watcher?.suppress(slot.id, 1000);
          const file = ensureWorkAseprite(project, contract, slot);
          return sendBytes(res, 200, 'application/octet-stream', readFileSync(file), {
            'content-disposition': `attachment; filename="${slot.id}.aseprite"`,
          });
        }

        if (method === 'POST' && action === 'open-aseprite') {
          const manifest = loadManifest(project);
          watcher?.suppress(slot.id, 1000);
          const file = ensureWorkAseprite(project, contract, slot);
          const launched = openInAseprite(file, manifest.settings.asepritePath);
          const prev = getSlotState(manifest, slot.id);
          if (prev.status === 'draft' || prev.status === 'todo') {
            updateSlotState(manifest, slot, { status: 'wip' });
            saveManifest(project, manifest);
          }
          broadcast({ type: 'slot_updated', slotId: slot.id });
          return sendJson(res, 200, { ...launched, file, slotId: slot.id });
        }

        if (method === 'POST' && action === 'reveal') {
          watcher?.suppress(slot.id, 1000);
          const file = ensureWorkAseprite(project, contract, slot);
          return sendJson(res, 200, revealInExplorer(file));
        }

        if (method === 'POST' && action === 'rebuild-template') {
          watcher?.suppress(slot.id, 1000);
          const file = ensureWorkAseprite(project, contract, slot, { overwrite: true });
          return sendJson(res, 200, { ok: true, file });
        }

        if (method === 'POST' && action === 'compile') {
          const manifest = loadManifest(project);
          const fixAlpha = url.searchParams.get('fixAlpha') === '1';
          const fixPalette = url.searchParams.get('fixPalette') === '1';
          const apply = url.searchParams.get('apply') !== '0';
          const body = await readBody(req);
          const workPath = workAsepritePath(project, slot);
          let aseBuf;
          if (body.length > 0) {
            aseBuf = body;
            watcher?.suppress(slot.id, 1200);
            atomicWriteFile(workPath, aseBuf);
          } else {
            if (!existsSync(workPath)) {
              watcher?.suppress(slot.id, 1000);
              ensureWorkAseprite(project, contract, slot);
            }
            aseBuf = readFileSync(workPath);
          }
          const compiled = compileAsepriteBuffer(project, contract, slot, aseBuf, { fixAlpha, fixPalette });
          let applied = false;
          if (compiled.report.ok) {
            const stageOnly = !apply && !manifest.settings.autoApplyOnPass;
            applyCompiledOutputs(project, slot, compiled, { stageOnly });
            applied = !stageOnly;
          }
          const prev = getSlotState(manifest, slot.id);
          const updated = updateSlotState(manifest, slot, {
            status: compiled.report.ok && (prev.status === 'draft' || prev.status === 'todo') ? 'wip' : prev.status,
            lastReport: compiled.report,
            stagedAt: compiled.report.ok ? new Date().toISOString() : prev.stagedAt,
          });
          saveManifest(project, manifest);
          broadcast({ type: 'slot_compiled', slotId: slot.id, ok: compiled.report.ok, applied, report: compiled.report, state: updated });
          return sendJson(res, 200, { ok: compiled.report.ok, applied, report: compiled.report, state: updated });
        }

        if (method === 'POST' && action === 'autofix') {
          const body = await readJson(req);
          const fixAlpha = Boolean(body.fixAlpha);
          const fixPalette = Boolean(body.fixPalette);
          const manifest = loadManifest(project);
          const workPath = workAsepritePath(project, slot);
          let report;
          if (existsSync(workPath)) {
            const compiled = compileAsepriteBuffer(project, contract, slot, readFileSync(workPath), { fixAlpha, fixPalette });
            report = compiled.report;
            if (compiled.report.ok) {
              applyCompiledOutputs(project, slot, compiled, { stageOnly: false });
              watcher?.suppress(slot.id, 1200);
              ensureWorkAseprite(project, contract, slot, { overwrite: true });
            }
          } else {
            const lastRes = [];
            for (const aid of slot.assetIds) {
              const a = contract.assetsById.get(aid);
              if (!a || !existsSync(a.absPath)) continue;
              const r = replaceSinglePng(project, contract, slot, aid, readFileSync(a.absPath), { fixAlpha, fixPalette });
              lastRes.push(r.report);
            }
            report = lastRes[0] ?? { ok: true, rejects: [], warnings: [] };
          }
          const updated = updateSlotState(manifest, slot, { lastReport: report });
          saveManifest(project, manifest);
          broadcast({ type: 'slot_updated', slotId: slot.id, report, state: updated });
          return sendJson(res, 200, { ok: report.ok, report, state: updated });
        }

        if (method === 'POST' && action === 'upload-png') {
          const assetId = url.searchParams.get('assetId') || slot.assetIds[0];
          const fixAlpha = url.searchParams.get('fixAlpha') === '1';
          const fixPalette = url.searchParams.get('fixPalette') === '1';
          const body = await readBody(req);
          if (!body.length) return sendJson(res, 400, { error: 'PNG 데이터가 비어 있습니다' });
          const manifest = loadManifest(project);
          watcher?.suppress(slot.id, 1200);
          const resPng = replaceSinglePng(project, contract, slot, assetId, body, {
            fixAlpha,
            fixPalette,
            stageOnly: !manifest.settings.autoApplyOnPass,
          });
          const prev = getSlotState(manifest, slot.id);
          const updated = updateSlotState(manifest, slot, {
            status: resPng.report.ok ? (prev.status === 'approved' ? 'review' : 'wip') : prev.status,
            lastReport: resPng.report,
            stagedAt: resPng.report.ok ? new Date().toISOString() : prev.stagedAt,
          });
          saveManifest(project, manifest);
          broadcast({ type: 'slot_compiled', slotId: slot.id, ok: resPng.report.ok, applied: resPng.applied, report: resPng.report, state: updated });
          return sendJson(res, 200, { ...resPng, state: updated });
        }

        if (method === 'POST' && action === 'state') {
          const body = await readJson(req);
          const manifest = loadManifest(project);
          const patch = {};
          if (body.status !== undefined) patch.status = body.status;
          if (body.note !== undefined) patch.note = String(body.note);
          if (body.reviewComment !== undefined) patch.reviewComment = String(body.reviewComment);
          if (body.artistLocked !== undefined) patch.artistLocked = Boolean(body.artistLocked);

          let promoted = [];
          if (body.status === 'approved') {
            const pRes = promoteStagedSlot(project, contract, slot);
            promoted = pRes.promoted;
            patch.artistLocked = body.artistLocked ?? true;
            patch.approvedAt = new Date().toISOString();
            pingAssetReload(project, slot.assetIds, `approve:${slot.id}`);
          } else if (body.status === 'todo' && body.artistLocked === undefined) {
            patch.artistLocked = false;
          }

          const updated = updateSlotState(manifest, slot, patch);
          saveManifest(project, manifest);
          broadcast({ type: 'slot_updated', slotId: slot.id, state: updated });
          return sendJson(res, 200, { ok: true, state: updated, promoted });
        }

        if (method === 'POST' && action === 'revert') {
          watcher?.suppress(slot.id, 1200);
          const reverted = revertSlotToOriginal(project, contract, slot);
          const manifest = loadManifest(project);
          const updated = updateSlotState(manifest, slot, { status: 'draft', artistLocked: false, lastReport: null });
          saveManifest(project, manifest);
          broadcast({ type: 'slot_updated', slotId: slot.id, state: updated });
          return sendJson(res, 200, { ok: true, reverted, state: updated });
        }
      }

      // Batch status tagging (Director Handoff Mode)
      if (method === 'POST' && pathname === '/api/batch/status') {
        const body = await readJson(req);
        const manifest = loadManifest(project);
        const ids = Array.isArray(body.slotIds) ? body.slotIds : [];
        let changed = 0;
        for (const id of ids) {
          const slot = contract.slotsById.get(id);
          if (!slot) continue;
          const patch = { status: body.status };
          if (body.status === 'approved') patch.artistLocked = true;
          if (body.status === 'todo' || body.status === 'draft') patch.artistLocked = false;
          if (body.note !== undefined) patch.note = String(body.note);
          updateSlotState(manifest, slot, patch);
          changed++;
        }
        saveManifest(project, manifest);
        broadcast({ type: 'batch_updated', changed });
        return sendJson(res, 200, { ok: true, changed });
      }

      // Batch template init
      if (method === 'POST' && pathname === '/api/batch/init-templates') {
        const body = await readJson(req);
        const targets = Array.isArray(body.slotIds) && body.slotIds.length
          ? body.slotIds.map((id) => contract.slotsById.get(id)).filter(Boolean)
          : contract.slots;
        let created = 0;
        for (const slot of targets) {
          watcher?.suppress(slot.id, 1200);
          ensureWorkAseprite(project, contract, slot, { overwrite: Boolean(body.overwrite) });
          created++;
        }
        broadcast({ type: 'batch_updated', created });
        return sendJson(res, 200, { ok: true, created });
      }

      // Settings
      if (method === 'POST' && pathname === '/api/settings') {
        const body = await readJson(req);
        const manifest = loadManifest(project);
        manifest.settings = { ...manifest.settings, ...body };
        saveManifest(project, manifest);
        return sendJson(res, 200, {
          ok: true,
          settings: manifest.settings,
          aseprite: detectAseprite(manifest.settings.asepritePath),
        });
      }

      // Art Kit export
      if (method === 'POST' && pathname === '/api/kit/export') {
        const body = await readJson(req);
        const manifest = loadManifest(project);
        const kit = exportArtKit(project, contract, manifest, {
          slotIds: body.slotIds ?? null,
          statuses: body.statuses ?? null,
        });
        return sendBytes(res, 200, 'application/zip', kit.zipBuf, {
          'content-disposition': `attachment; filename="${kit.fileName}"`,
          'x-kit-slots': String(kit.slotCount),
        });
      }

      // Art Kit import
      if (method === 'POST' && pathname === '/api/kit/import') {
        const zipBuf = await readBody(req);
        if (!zipBuf.length) return sendJson(res, 400, { error: 'ZIP 파일이 비어 있습니다' });
        const manifest = loadManifest(project);
        const fixAlpha = url.searchParams.get('fixAlpha') === '1';
        const fixPalette = url.searchParams.get('fixPalette') === '1';
        const autoApply = url.searchParams.get('autoApply') === '1';
        const summary = importArtKit(project, contract, manifest, zipBuf, { fixAlpha, fixPalette, autoApply });
        broadcast({ type: 'kit_imported', summary });
        return sendJson(res, 200, { ok: true, ...summary });
      }

      // Live Godot Game Remote Control
      if (method === 'POST' && pathname === '/api/remote') {
        const body = await readJson(req);
        const cmd = String(body.cmd ?? 'ping');
        const args = body.args ?? {};
        const ack = await sendGameCommand(project, cmd, args, { timeoutMs: cmd === 'screenshot' ? 4000 : 2500 });
        return sendJson(res, 200, ack);
      }

      // Launch game (play.cmd or node tools/godot.mjs run <slug>)
      if (method === 'POST' && pathname === '/api/game/launch') {
        const rootDir = path.resolve(project.root, '..', '..');
        const godotScript = path.join(rootDir, 'tools', 'godot.mjs');
        const child = spawn(process.execPath, [godotScript, 'run', project.slug], {
          cwd: rootDir,
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return sendJson(res, 200, { ok: true, pid: child.pid });
      }

      return sendJson(res, 404, { error: `경로를 찾을 수 없습니다: ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  });

  async function listen() {
    let tryPort = port;
    for (let i = 0; i < 15; i++) {
      try {
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(tryPort, host, () => {
            server.off('error', reject);
            resolve();
          });
        });
        const actualPort = server.address().port;
        return { host, port: actualPort, url: `http://${host}:${actualPort}` };
      } catch (err) {
        if (err.code === 'EADDRINUSE') {
          tryPort++;
          continue;
        }
        throw err;
      }
    }
    throw new Error('사용 가능한 로컬 포트를 찾지 못했습니다');
  }

  function close() {
    watcher?.close();
    for (const c of sseClients) {
      try { c.end(); } catch {}
    }
    sseClients.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, listen, close, getContract: () => contract };
}
