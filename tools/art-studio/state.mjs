import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const STATUSES = ['draft', 'todo', 'wip', 'review', 'approved', 'keep'];

export function studioPaths(project) {
  const root = path.join(project.studio, 'art-studio');
  return {
    root,
    manifest: path.join(root, 'manifest.json'),
    work: path.join(root, 'work'),
    originals: path.join(root, 'originals'),
    staging: path.join(root, 'staging'),
    kits: path.join(root, 'kits'),
    reloadFlag: path.join(project.studio, 'art-reload.json'),
    cmdFile: path.join(project.studio, 'art-studio-cmd.json'),
    ackFile: path.join(project.studio, 'art-studio-ack.json'),
    shotFile: path.join(project.studio, 'art-studio-shot.png'),
  };
}

export function atomicWriteFile(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, filePath);
}

export function defaultManifest(slug) {
  return {
    version: 1,
    slug,
    settings: {
      asepritePath: '',
      autoApplyOnPass: true,
      autoFixPalette: false,
      autoFixAlpha: false,
    },
    slots: {},
    lockedAssets: {},
    updatedAt: new Date().toISOString(),
  };
}

export function loadManifest(project) {
  const paths = studioPaths(project);
  if (!existsSync(paths.manifest)) return defaultManifest(project.slug);
  try {
    const parsed = JSON.parse(readFileSync(paths.manifest, 'utf8'));
    return {
      ...defaultManifest(project.slug),
      ...parsed,
      settings: { ...defaultManifest(project.slug).settings, ...(parsed.settings ?? {}) },
      slots: parsed.slots ?? {},
      lockedAssets: parsed.lockedAssets ?? {},
    };
  } catch {
    return defaultManifest(project.slug);
  }
}

export function saveManifest(project, manifest) {
  const paths = studioPaths(project);
  manifest.updatedAt = new Date().toISOString();
  atomicWriteFile(paths.manifest, JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export function getSlotState(manifest, slotId) {
  const cur = manifest.slots[slotId] ?? {};
  return {
    status: STATUSES.includes(cur.status) ? cur.status : 'draft',
    note: String(cur.note ?? ''),
    reviewComment: String(cur.reviewComment ?? ''),
    artistLocked: Boolean(cur.artistLocked),
    lastReport: cur.lastReport ?? null,
    stagedAt: cur.stagedAt ?? null,
    approvedAt: cur.approvedAt ?? null,
    updatedAt: cur.updatedAt ?? null,
    history: Array.isArray(cur.history) ? cur.history : [],
  };
}

export function updateSlotState(manifest, slot, patch) {
  const prev = getSlotState(manifest, slot.id);
  const next = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  if (patch.status && !STATUSES.includes(patch.status)) {
    throw new Error(`알 수 없는 슬롯 상태입니다: ${patch.status}`);
  }
  manifest.slots[slot.id] = next;

  // Keep flat assetId lock index in sync so generators/CLI can guard in O(1)
  for (const assetId of slot.assetIds ?? []) {
    if (next.artistLocked) {
      manifest.lockedAssets[assetId] = {
        slotId: slot.id,
        lockedAt: next.approvedAt ?? next.updatedAt,
        status: next.status,
      };
    } else if (manifest.lockedAssets[assetId]?.slotId === slot.id) {
      delete manifest.lockedAssets[assetId];
    }
  }
  return next;
}

export function ensureOriginalBackup(project, assetId, livePngPath) {
  const paths = studioPaths(project);
  mkdirSync(paths.originals, { recursive: true });
  const backupPath = path.join(paths.originals, `${assetId}.png`);
  if (!existsSync(backupPath) && existsSync(livePngPath)) {
    copyFileSync(livePngPath, backupPath);
  }
  return backupPath;
}

export function isArtistLocked(projectRoot, assetId) {
  const manifestPath = path.join(projectRoot, '.studio', 'art-studio', 'manifest.json');
  if (!existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    return manifest.lockedAssets?.[assetId] ?? null;
  } catch {
    return null;
  }
}
