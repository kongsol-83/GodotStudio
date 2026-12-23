import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildTemplateAseprite, workAsepritePath } from './compiler.mjs';
import { loadContract } from './contract.mjs';
import { createSalt, deriveKey, encryptBuffer, KDF_ITERATIONS } from './crypto.mjs';
import { getSlotState, loadManifest } from './state.mjs';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');

function buildGplPalette(slug, palette) {
  const lines = ['GIMP Palette', `Name: ${slug} Locked Palette`, 'Columns: 8', '#'];
  for (const hex of palette ?? []) {
    const clean = hex.replace(/^#/, '');
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    lines.push(`${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t#${clean}`);
  }
  return lines.join('\n') + '\n';
}

export function publishStaticSite(project, outDir, options = {}) {
  const password = String(options.password ?? process.env.ART_STUDIO_PASSWORD ?? '').trim();
  const allowPublic = Boolean(options.allowPublic);

  if (!password && !allowPublic) {
    throw new Error(
      'ART_STUDIO_PASSWORD 환경변수가 설정되어 있지 않습니다. .env 에 ART_STUDIO_PASSWORD=<비밀번호> 를 설정한 뒤 다시 실행하세요(공개 배포는 --allow-public 사용).',
    );
  }

  const encrypted = Boolean(password);
  const salt = encrypted ? createSalt() : null;
  const key = encrypted ? deriveKey(password, salt, KDF_ITERATIONS) : null;
  const encodeOut = (buf) => (encrypted ? encryptBuffer(buf, key) : buf);

  const contract = loadContract(project);
  const manifest = loadManifest(project);

  const absOut = path.resolve(outDir);
  const assetsDir = path.join(absOut, 'assets');
  const templatesDir = path.join(absOut, 'templates');
  const dataDir = path.join(absOut, 'data');

  rmSync(assetsDir, { recursive: true, force: true });
  rmSync(templatesDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(path.join(absOut, 'palette.gpl'), { force: true });
  rmSync(path.join(absOut, 'palette.enc'), { force: true });

  mkdirSync(assetsDir, { recursive: true });
  mkdirSync(templatesDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });

  // 1. Copy static UI files + .nojekyll
  for (const name of ['index.html', 'studio.css', 'studio.js', 'browser-codec.js', 'stage-renderer.js']) {
    copyFileSync(path.join(UI_DIR, name), path.join(absOut, name));
  }
  writeFileSync(path.join(absOut, '.nojekyll'), '');

  // Palette file (encrypted when password is set)
  const gplBuf = Buffer.from(buildGplPalette(project.slug, contract.palette), 'utf8');
  writeFileSync(path.join(absOut, encrypted ? 'palette.enc' : 'palette.gpl'), encodeOut(gplBuf));

  // 2. Copy/encrypt all live PNG assets
  let assetCount = 0;
  let assetBytes = 0;
  const assetExt = encrypted ? '.enc' : '.png';
  for (const asset of contract.assetsById.values()) {
    if (!existsSync(asset.absPath)) continue;
    const outBuf = encodeOut(readFileSync(asset.absPath));
    writeFileSync(path.join(assetsDir, `${asset.id}${assetExt}`), outBuf);
    assetCount++;
    assetBytes += outBuf.length;
  }

  // 3. Export/encrypt all guardrailed .aseprite templates
  let templateCount = 0;
  let templateBytes = 0;
  const tplExt = encrypted ? '.enc' : '.aseprite';
  for (const slot of contract.slots) {
    const workFile = workAsepritePath(project, slot);
    const rawBuf = existsSync(workFile)
      ? readFileSync(workFile)
      : buildTemplateAseprite(project, contract, slot);
    const outBuf = encodeOut(rawBuf);
    writeFileSync(path.join(templatesDir, `${slot.id}${tplExt}`), outBuf);
    templateCount++;
    templateBytes += outBuf.length;
  }

  // 4. Write auth.json (NO password or hash ever stored!) + state.enc / state.json
  const authMeta = encrypted
    ? {
        encrypted: true,
        kdf: 'PBKDF2-SHA256',
        iterations: KDF_ITERATIONS,
        salt: salt.toString('base64'),
        cipher: 'AES-256-GCM',
        slug: contract.slug,
        title: contract.title,
      }
    : {
        encrypted: false,
        slug: contract.slug,
        title: contract.title,
      };
  writeFileSync(path.join(dataDir, 'auth.json'), JSON.stringify(authMeta, null, 2) + '\n');

  const slots = contract.slots.map((slot) => ({
    ...slot,
    state: getSlotState(manifest, slot.id),
    hasWorkFile: true,
    hasOriginal: false,
    hasStaged: false,
  }));
  const counts = { total: slots.length, draft: 0, todo: 0, wip: 0, review: 0, approved: 0, keep: 0, warned: 0, rejected: 0 };
  for (const s of slots) counts[s.state.status] = (counts[s.state.status] ?? 0) + 1;

  const statePayload = {
    staticMode: true,
    encrypted,
    publishedAt: new Date().toISOString(),
    slug: contract.slug,
    title: contract.title,
    totalAssets: contract.totalAssets,
    palette: contract.palette,
    categories: contract.categories,
    counts,
    slots,
    settings: manifest.settings,
    aseprite: { installed: false, path: '', source: 'static' },
    game: { connected: false, lastSeenAt: null },
    simulator: contract.simulator,
    remotePresets: contract.remotePresets,
  };
  const stateBuf = Buffer.from(JSON.stringify(statePayload, null, 2) + '\n', 'utf8');
  writeFileSync(path.join(dataDir, encrypted ? 'state.enc' : 'state.json'), encodeOut(stateBuf));

  return {
    outDir: absOut,
    slug: project.slug,
    encrypted,
    slots: slots.length,
    assets: assetCount,
    assetKB: Math.round((assetBytes / 1024) * 10) / 10,
    templates: templateCount,
    templateKB: Math.round((templateBytes / 1024) * 10) / 10,
  };
}
