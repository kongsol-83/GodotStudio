import { existsSync, openSync, readFileSync, readSync, closeSync } from 'node:fs';
import path from 'node:path';

import { parseCsv } from '../lib/csv.mjs';
import { parseKinds, parsePalette } from '../lib/pixelgrid.mjs';

function readPngSize(filePath) {
  if (!existsSync(filePath)) return null;
  let fd;
  try {
    fd = openSync(filePath, 'r');
    const head = Buffer.alloc(24);
    const n = readSync(fd, head, 0, 24, 0);
    if (n < 24) return null;
    if (head[0] !== 0x89 || head[1] !== 0x50 || head[2] !== 0x4e || head[3] !== 0x47) return null;
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function readCsvObjects(filePath) {
  if (!existsSync(filePath)) return [];
  const rows = parseCsv(readFileSync(filePath, 'utf8'));
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  return rows.slice(1).map((r, idx) => {
    const obj = { _line: r.line ?? idx + 2 };
    for (let i = 0; i < header.length; i++) {
      obj[header[i]] = (r[i] ?? '').trim();
    }
    return obj;
  });
}

function resToAbs(project, resPath) {
  if (!resPath.startsWith('res://')) return path.resolve(project.game, resPath);
  return path.join(project.game, resPath.slice('res://'.length));
}

function loadStringsMap(project) {
  const rows = readCsvObjects(path.join(project.data, 'strings.csv'));
  const map = new Map();
  for (const r of rows) {
    if (r.id) map.set(r.id, r.ko || r.en || r.id);
  }
  return map;
}

export function loadContract(project) {
  const assetsFile = path.join(project.data, 'assets.csv');
  const paletteFile = path.join(project.gdd, 'art', 'palette.hex');
  const kindsFile = path.join(project.gdd, 'art', 'sprite-kinds.csv');
  const contractFile = path.join(project.gdd, 'art', 'art-studio.contract.json');

  const assetRows = readCsvObjects(assetsFile);
  const uiMap = new Map();
  for (const r of readCsvObjects(path.join(project.data, 'ui.csv'))) {
    if (r.key) uiMap.set(r.key, r.value);
  }
  const uiNum = (key, fallback) => {
    const raw = uiMap.get(key);
    const n = raw !== undefined && raw !== '' ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : fallback;
  };
  const haggleLayerOffset = {
    left: uiNum('ui.haggle.art_layer_left', 4),
    top: uiNum('ui.haggle.art_layer_top', 14),
  };
  const haggleTailTuck = uiNum('ui.haggle.art_tail_tuck', 6);
  const haggleTailShift = uiNum('ui.haggle.cat_tail_shift', 8);
  const assetsById = new Map();
  for (const r of assetRows) {
    if (!r.id || r.kind !== 'image') continue;
    const absPath = resToAbs(project, r.path);
    const size = readPngSize(absPath) ?? { width: 16, height: 16 };
    assetsById.set(r.id, {
      id: r.id,
      resPath: r.path,
      absPath,
      width: size.width,
      height: size.height,
      source: r.source ?? '',
      license: r.license ?? '',
    });
  }

  let palette = [];
  if (existsSync(paletteFile)) {
    try {
      palette = parsePalette(readFileSync(paletteFile, 'utf8'), paletteFile);
    } catch {
      palette = [];
    }
  }

  let spriteKinds = [];
  if (existsSync(kindsFile)) {
    try {
      spriteKinds = parseKinds(readFileSync(kindsFile, 'utf8'), kindsFile);
    } catch {
      spriteKinds = [];
    }
  }

  const rawContract = existsSync(contractFile)
    ? JSON.parse(readFileSync(contractFile, 'utf8'))
    : { version: 1, title: project.slug, rules: [], categories: [], remotePresets: [] };

  const strings = loadStringsMap(project);
  const t = (key, fallback = '') => (key && strings.has(key) ? strings.get(key) : (fallback || key || ''));

  const claimed = new Set();
  const slots = [];
  const categoriesMap = new Map();

  for (const cat of rawContract.categories ?? []) {
    categoriesMap.set(cat.id, { id: cat.id, label: cat.label, order: cat.order ?? 99, icon: cat.icon ?? '' });
  }
  const ensureCat = (id, label = id) => {
    if (!categoriesMap.has(id)) {
      categoriesMap.set(id, { id, label, order: categoriesMap.size + 50, icon: '' });
    }
  };

  for (const rule of rawContract.rules ?? []) {
    ensureCat(rule.category, rule.categoryLabel ?? rule.category);

    if (rule.type === 'multiframe_anchors') {
      const rows = readCsvObjects(path.join(project.data, rule.csv));
      const grouped = new Map();
      for (const r of rows) {
        const key = r[rule.groupColumn];
        if (!key) continue;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(r);
      }

      for (const [groupKey, list] of grouped.entries()) {
        list.sort((a, b) => Number(a[rule.frameColumn] ?? 0) - Number(b[rule.frameColumn] ?? 0));
        const frames = [];
        let hasUnclaimed = false;
        for (const r of list) {
          const aid = r[rule.assetColumn];
          const asset = assetsById.get(aid);
          if (!asset) continue;
          if (!claimed.has(aid)) hasUnclaimed = true;
          frames.push({
            rowId: r.id,
            assetId: aid,
            sec: Number(r.sec || 0.3),
            durationMs: Math.max(20, Math.round(Number(r.sec || 0.3) * 1000)),
            anchors: {
              head: { x: Number(r.head_x ?? -1), y: Number(r.head_y ?? -1) },
              neck: { x: Number(r.neck_x ?? -1), y: Number(r.neck_y ?? -1) },
              feet: { x: Number(r.feet_x ?? -1), y: Number(r.feet_y ?? -1) },
              hold: { x: Number(r.hold_x ?? -1), y: Number(r.hold_y ?? -1) },
            },
          });
        }
        // Skip alias looks that only reuse frames already owned by primary looks
        if (!frames.length || !hasUnclaimed) continue;
        const firstAsset = assetsById.get(frames[0].assetId);
        const ownedIds = [];
        for (const f of frames) {
          if (!claimed.has(f.assetId)) {
            claimed.add(f.assetId);
            ownedIds.push(f.assetId);
          }
        }
        slots.push({
          id: `${rule.idPrefix ?? rule.category}_${groupKey}`,
          label: `${rule.labelPrefix ?? ''}${groupKey}`,
          category: rule.category,
          format: 'multiframe_anchors',
          csv: rule.csv,
          look: groupKey,
          canvas: { width: firstAsset.width, height: firstAsset.height },
          expectedFrames: frames.length,
          requiredLayers: ['ART'],
          requiredTags: [groupKey],
          frames,
          assetIds: [...new Set(frames.map((f) => f.assetId))],
          ownedAssetIds: ownedIds,
          safeMargin: rule.safeMargin ?? 0,
          bottomBaseline: Boolean(rule.bottomBaseline),
          facing: rule.facing ?? '',
          brief: rule.brief ?? '',
          dos: rule.dos ?? [],
          donts: rule.donts ?? [],
          remoteAction: rule.remoteAction ? { ...rule.remoteAction, look: groupKey } : null,
        });
      }
    } else if (rule.type === 'evolution_set') {
      const rows = readCsvObjects(path.join(project.data, rule.csv));
      rows.sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
      const cols = rule.assetColumns ?? ['asset_0', 'asset_1', 'asset_2'];
      const tagNames = rule.frameNames ?? ['normal', 'blink', 'happy'];

      const anchorsCsvName = rule.anchorsCsv || (existsSync(path.join(project.data, 'evolution_anchors.csv')) ? 'evolution_anchors.csv' : '');
      const anchorByEvoFrame = new Map();
      const anchorByAsset = new Map();
      if (anchorsCsvName) {
        for (const ar of readCsvObjects(path.join(project.data, anchorsCsvName))) {
          const parsed = {
            rowId: ar.id,
            anchors: {
              head: { x: Number(ar.head_x ?? -1), y: Number(ar.head_y ?? -1) },
              neck: { x: Number(ar.neck_x ?? -1), y: Number(ar.neck_y ?? -1) },
              feet: { x: Number(ar.feet_x ?? -1), y: Number(ar.feet_y ?? -1) },
              footL: Number(ar.foot_l_x ?? -1),
              footR: Number(ar.foot_r_x ?? -1),
              hold: { x: Number(ar.hold_x ?? -1), y: Number(ar.hold_y ?? -1) },
            },
          };
          if (ar.evolution) anchorByEvoFrame.set(`${ar.evolution}|${Number(ar.frame ?? 0)}`, parsed);
          if (ar.asset) anchorByAsset.set(ar.asset, parsed);
        }
      }

      for (const r of rows) {
        const frames = [];
        const isBaby = r.id === 'evo_01_crow' || r.id === 'evo_02_chip';
        for (let i = 0; i < cols.length; i++) {
          const aid = r[cols[i]];
          const asset = assetsById.get(aid);
          if (!asset) continue;
          const ar = anchorByEvoFrame.get(`${r.id}|${i}`) ?? anchorByAsset.get(aid) ?? null;
          const cx = Math.floor(asset.width / 2);
          const dy = i === 0 ? 0 : i === 1 ? -1 : -2;
          const fallbackAnchors = {
            head: { x: cx, y: Math.max(0, (isBaby ? 22 : 8) + (r.id === 'evo_01_crow' && i === 1 ? 1 : dy)) },
            neck: { x: cx, y: Math.max(0, (isBaby ? 33 : 24) + (r.id === 'evo_01_crow' && i === 1 ? 0 : dy)) },
            feet: { x: cx, y: Math.max(0, asset.height - 1 + dy) },
            footL: -1,
            footR: -1,
            hold: { x: -1, y: -1 },
          };
          frames.push({
            rowId: ar?.rowId ?? '',
            assetId: aid,
            tag: tagNames[i] ?? `f${i}`,
            durationMs: 400,
            anchors: ar?.anchors ?? fallbackAnchors,
          });
        }
        if (!frames.length) continue;
        const firstAsset = assetsById.get(frames[0].assetId);
        for (const f of frames) claimed.add(f.assetId);
        const displayName = t(r.name, r.id);
        const desc = t(r.desc, '');
        slots.push({
          id: `${rule.idPrefix ?? 'evo'}_${r.id}`,
          label: `${displayName} (${r.id})`,
          category: rule.category,
          format: 'evolution_set',
          anchorsCsv: anchorsCsvName,
          evolutionId: r.id,
          tier: r.tier ?? '',
          canvas: { width: firstAsset.width, height: firstAsset.height },
          expectedFrames: frames.length,
          requiredLayers: ['ART'],
          requiredTags: tagNames.slice(0, frames.length),
          frames,
          assetIds: frames.map((f) => f.assetId),
          ownedAssetIds: frames.map((f) => f.assetId),
          safeMargin: rule.safeMargin ?? 1,
          bottomBaseline: Boolean(rule.bottomBaseline),
          brief: [desc, rule.brief].filter(Boolean).join(' — '),
          dos: rule.dos ?? [],
          donts: rule.donts ?? [],
          remoteAction: { cmd: 'preview.evolution', args: { form: r.id } },
        });
      }
    } else if (rule.type === 'layered_pack') {
      const rows = readCsvObjects(path.join(project.data, rule.csv));
      const packs = new Map();
      for (const r of rows) {
        const pKey = r[rule.packColumn];
        if (!pKey) continue;
        if (!packs.has(pKey)) packs.set(pKey, []);
        packs.get(pKey).push(r);
      }

      for (const [packKey, list] of packs.entries()) {
        // Sub-group by exact PNG dimensions + logical role so canvas sizes never clash
        const buckets = new Map();
        for (const r of list) {
          const aid = r[rule.assetColumn];
          const asset = assetsById.get(aid);
          if (!asset || claimed.has(aid)) continue;
          const layerRole = r[rule.layerColumn] ?? 'part';
          const stateRole = r[rule.stateColumn] ?? 'idle';
          let bucketKey;
          let packMode;
          if (layerRole === 'back') {
            bucketKey = `back:${asset.width}x${asset.height}`;
            packMode = 'single';
          } else if (layerRole === 'side') {
            bucketKey = `side:${asset.width}x${asset.height}`;
            packMode = 'frames';
          } else if (layerRole === 'face' || layerRole === 'body') {
            bucketKey = `portrait:${asset.width}x${asset.height}`;
            packMode = 'frames';
          } else {
            bucketKey = `parts:${asset.width}x${asset.height}`;
            packMode = 'layers';
          }
          if (!buckets.has(bucketKey)) {
            buckets.set(bucketKey, {
              role: bucketKey.split(':')[0],
              packMode,
              width: asset.width,
              height: asset.height,
              items: [],
            });
          }
          buckets.get(bucketKey).items.push({
            assetId: aid,
            layerRole,
            stateRole,
            partName: `${layerRole}_${stateRole}`,
          });
        }

        const roleLabels = {
          parts: '꼬리·장부 레이어',
          portrait: '포트레이트 6표정 세트',
          face: '표정 세트',
          side: '사이드바 미니 3포즈',
          back: '흥정 배경',
        };

        const seenBucketIds = new Set();
        for (const bucket of buckets.values()) {
          if (!bucket.items.length) continue;
          for (const it of bucket.items) claimed.add(it.assetId);
          let slotId = `${packKey}_${bucket.role}`;
          if (seenBucketIds.has(slotId)) slotId = `${slotId}_${bucket.width}x${bucket.height}`;
          seenBucketIds.add(slotId);

          if (bucket.packMode === 'single') {
            const it = bucket.items[0];
            slots.push({
              id: slotId,
              label: `${packKey} · ${roleLabels.back}`,
              category: rule.category,
              format: 'single',
              pack: packKey,
              canvas: { width: bucket.width, height: bucket.height },
              expectedFrames: 1,
              requiredLayers: ['ART'],
              requiredTags: [],
              assetIds: [it.assetId],
              ownedAssetIds: [it.assetId],
              brief: rule.briefBack ?? rule.brief ?? '',
              dos: rule.dos ?? [],
              donts: rule.donts ?? [],
              remoteAction: { cmd: 'preview.haggle', args: { buyer: packKey } },
            });
          } else if (bucket.packMode === 'frames') {
            const frames = bucket.items.map((it) => ({
              assetId: it.assetId,
              tag: it.stateRole,
              durationMs: 450,
            }));
            slots.push({
              id: slotId,
              label: `${packKey} · ${roleLabels[bucket.role] ?? bucket.role}`,
              category: rule.category,
              format: 'layered_pack_frames',
              pack: packKey,
              packRole: bucket.role,
              canvas: { width: bucket.width, height: bucket.height },
              expectedFrames: frames.length,
              requiredLayers: ['ART'],
              requiredTags: frames.map((f) => f.tag),
              frames,
              assetIds: frames.map((f) => f.assetId),
              ownedAssetIds: frames.map((f) => f.assetId),
              brief: (bucket.role === 'portrait' || bucket.role === 'face') ? (rule.briefFace ?? rule.brief ?? '') : (rule.briefSide ?? rule.brief ?? ''),
              dos: rule.dos ?? [],
              donts: rule.donts ?? [],
              remoteAction: { cmd: 'preview.haggle', args: { buyer: packKey } },
            });
          } else {
            const bodyRow = list.find((r) => (r[rule.layerColumn] ?? '') === 'body');
            const bodyAssetId = bodyRow ? (bodyRow[rule.assetColumn] ?? '') : '';
            const parts = bucket.items.map((it) => ({
              assetId: it.assetId,
              layerName: it.partName,
              layerRole: it.layerRole,
              stateRole: it.stateRole,
            }));
            slots.push({
              id: slotId,
              label: `${packKey} · ${roleLabels.parts}`,
              category: rule.category,
              format: 'layered_pack_layers',
              pack: packKey,
              packRole: 'parts',
              bodyAssetId,
              layerOffset: { ...haggleLayerOffset },
              tailTuck: haggleTailTuck,
              zOrder: ['tail', 'body', 'ledger'],
              canvas: { width: bucket.width, height: bucket.height },
              expectedFrames: 1,
              requiredLayers: parts.map((p) => p.layerName),
              requiredTags: [],
              parts,
              assetIds: parts.map((p) => p.assetId),
              ownedAssetIds: parts.map((p) => p.assetId),
              brief: rule.briefParts ?? rule.brief ?? '',
              dos: rule.dos ?? [],
              donts: rule.donts ?? [],
              remoteAction: { cmd: 'preview.haggle', args: { buyer: packKey } },
            });
          }
        }
      }
    } else if (rule.type === 'sheet_2row') {
      const re = new RegExp(rule.pattern);
      const matching = [...assetsById.values()]
        .filter((a) => !claimed.has(a.id) && re.test(a.id))
        .sort((a, b) => a.id.localeCompare(b.id));
      const frameW = rule.frameWidth ?? 112;
      const frameH = rule.frameHeight ?? 64;
      const frameCount = rule.frameCount ?? 6;
      const layerNames = rule.layers ?? ['back_stage', 'front_props'];

      for (const a of matching) {
        claimed.add(a.id);
        const m = a.id.match(/^tray_act_([a-z]{4})_s(\d)$/);
        const mbti = m ? m[1].toUpperCase() : '';
        const stage = m ? Number(m[2]) : 1;
        slots.push({
          id: a.id,
          label: mbti ? `${mbti} 트레이 ${stage}막 (${a.id})` : a.id,
          category: rule.category,
          format: 'sheet_2row',
          mbti: mbti.toLowerCase(),
          stage,
          canvas: { width: frameW, height: frameH },
          sheetSize: { width: frameW * frameCount, height: frameH * 2 },
          expectedFrames: frameCount,
          requiredLayers: layerNames,
          requiredTags: ['loop'],
          layerNames,
          assetIds: [a.id],
          ownedAssetIds: [a.id],
          brief: [a.source, rule.brief].filter(Boolean).join(' — '),
          dos: rule.dos ?? [],
          donts: rule.donts ?? [],
          remoteAction: mbti ? { cmd: 'preview.tray', args: { mbti: mbti.toLowerCase(), stage } } : null,
        });
      }
    } else if (rule.type === 'single_rule') {
      const re = new RegExp(rule.pattern);
      const matching = [...assetsById.values()]
        .filter((a) => !claimed.has(a.id) && re.test(a.id))
        .sort((a, b) => a.id.localeCompare(b.id));

      // Optional friendly names from CSV (items.csv / wears.csv)
      const extraMeta = new Map();
      if (rule.metaCsv) {
        for (const r of readCsvObjects(path.join(project.data, rule.metaCsv))) {
          const aid = r[rule.metaAssetColumn ?? 'asset'] || `${rule.metaIdPrefix ?? ''}${r.id}`;
          extraMeta.set(aid, r);
        }
      }

      for (const a of matching) {
        claimed.add(a.id);
        const meta = extraMeta.get(a.id);
        const friendly = meta?.name ? t(meta.name, a.id) : a.id;
        const wearSlot = meta?.slot ?? '';
        slots.push({
          id: a.id,
          label: friendly !== a.id ? `${friendly} (${a.id})` : a.id,
          category: rule.category,
          format: 'single',
          canvas: { width: a.width, height: a.height },
          expectedFrames: 1,
          requiredLayers: ['ART'],
          requiredTags: [],
          assetIds: [a.id],
          ownedAssetIds: [a.id],
          wearSlot,
          wearId: meta?.id ?? '',
          safeMargin: rule.safeMargin ?? 0,
          bottomBaseline: Boolean(rule.bottomBaseline),
          brief: [a.source, rule.brief].filter(Boolean).join(' — '),
          dos: rule.dos ?? [],
          donts: rule.donts ?? [],
          remoteAction: wearSlot && meta?.id ? { cmd: 'preview.wear', args: { id: meta.id, slot: wearSlot } } : null,
        });
      }
    }
  }

  // Catch-all for any remaining unclaimed image assets (guarantees 100% coverage for ANY GodotStudio project)
  const unclaimed = [...assetsById.values()]
    .filter((a) => !claimed.has(a.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (unclaimed.length > 0) {
    ensureCat('misc', '기타 에셋');
    for (const a of unclaimed) {
      slots.push({
        id: a.id,
        label: a.id,
        category: 'misc',
        format: 'single',
        canvas: { width: a.width, height: a.height },
        expectedFrames: 1,
        requiredLayers: ['ART'],
        requiredTags: [],
        assetIds: [a.id],
        ownedAssetIds: [a.id],
        safeMargin: 0,
        bottomBaseline: false,
        brief: a.source ?? '',
        dos: [],
        donts: [],
        remoteAction: null,
      });
    }
  }

  // Build simulator lookup data (crow wears, crow looks, buyer packs)
  const wears = readCsvObjects(path.join(project.data, 'wears.csv')).map((r) => ({
    id: r.id,
    name: t(r.name, r.id),
    slot: r.slot,
    assetId: r.asset,
  }));

  const anchorLooks = slots
    .filter((s) => s.format === 'multiframe_anchors')
    .map((s) => ({
      slotId: s.id,
      look: s.look,
      label: s.label,
      width: s.canvas.width,
      height: s.canvas.height,
      frames: s.frames,
    }));

  const crowLooks = anchorLooks.length > 0
    ? anchorLooks
    : slots
        .filter((s) => s.format === 'evolution_set')
        .map((s) => ({
          slotId: s.id,
          look: s.evolutionId || s.id,
          label: s.label,
          width: s.canvas.width,
          height: s.canvas.height,
          frames: (s.frames ?? []).map((f) => ({
            rowId: f.rowId ?? '',
            assetId: f.assetId,
            tag: f.tag,
            anchors: f.anchors,
          })),
        }));

  const buyerPacks = [];
  const packNames = [...new Set(slots.filter((s) => s.pack).map((s) => s.pack))];
  for (const pack of packNames) {
    const partsSlot = slots.find((s) => s.pack === pack && s.format === 'layered_pack_layers');
    const facesSlot = slots.find((s) => s.pack === pack && (s.packRole === 'portrait' || s.packRole === 'face'));
    const sideSlot = slots.find((s) => s.pack === pack && s.packRole === 'side');
    const backSlot = slots.find((s) => s.pack === pack && s.format === 'single');
    const bodyAssetId =
      partsSlot?.bodyAssetId ||
      facesSlot?.frames?.find((f) => f.tag === 'idle')?.assetId ||
      facesSlot?.frames?.[0]?.assetId ||
      '';
    buyerPacks.push({
      pack,
      backAssetId: backSlot?.assetIds[0] ?? '',
      bodyAssetId,
      layerOffset: { ...haggleLayerOffset },
      tailTuck: haggleTailTuck,
      tailShift: haggleTailShift,
      zOrder: ['back', 'tail', 'body', 'ledger'],
      parts: partsSlot?.parts ?? [],
      faces: facesSlot?.frames ?? [],
      sides: sideSlot?.frames ?? [],
    });
  }

  // Build stage & sky simulator SSOT (zones, sky_hours, constellations, glows, viewport, foreground assets)
  const readKvMap = (fileName) => {
    const m = new Map();
    for (const r of readCsvObjects(path.join(project.data, fileName))) {
      if (r.key) m.set(r.key, r.value);
    }
    return m;
  };
  const kvNum = (map, key, fallback) => {
    const raw = map.get(key);
    const n = raw !== undefined && raw !== '' ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : fallback;
  };
  const kvStr = (map, key, fallback = '') => {
    const raw = map.get(key);
    return raw !== undefined && raw !== '' ? raw : fallback;
  };

  const skyKv = readKvMap('sky.csv');
  const stageKv = readKvMap('stage.csv');
  const windowKv = readKvMap('window.csv');
  const artKv = readKvMap('art.csv');

  const skyHours = readCsvObjects(path.join(project.data, 'sky_hours.csv'))
    .map((r) => ({
      id: r.id,
      hour: Number(r.hour ?? 0),
      top: r.top || '#0d0c27',
      bottom: r.bottom || '#1c1b37',
      stars: Number(r.stars ?? 0),
    }))
    .filter((r) => Number.isFinite(r.hour))
    .sort((a, b) => a.hour - b.hour);

  const glowsByZone = new Map();
  for (const r of readCsvObjects(path.join(project.data, 'glows.csv'))) {
    if (!r.zone) continue;
    if (!glowsByZone.has(r.zone)) glowsByZone.set(r.zone, []);
    glowsByZone.get(r.zone).push({
      id: r.id,
      x: Number(r.x ?? 0),
      y: Number(r.y ?? 0),
      radius: Number(r.radius ?? 18),
      color: r.color || '#47f4e9',
    });
  }

  const ZONE_HAZE_DEFAULTS = {
    alley: '#634471',
    bazaar: '#771e5a',
    harbor: '#0c8a82',
    neon_row: '#8b2a6e',
    clocktower: '#795640',
    skyline: '#2a5a7a',
    subway: '#274068',
    greenhouse: '#1d6b56',
  };
  const ZONE_NEON_DEFAULTS = {
    alley: ['#f55ba6', '#47f4e9'],
    bazaar: ['#f55ba6', '#fdd636'],
    harbor: ['#fdd636', '#47f4e9'],
    neon_row: ['#f55ba6', '#47f4e9'],
    clocktower: ['#fdd636', '#47f4e9'],
    skyline: ['#47f4e9', '#f55ba6'],
    subway: ['#47f4e9', '#f55ba6'],
    greenhouse: ['#62d99b', '#fdd636'],
  };

  const zones = readCsvObjects(path.join(project.data, 'zones.csv'))
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .map((r) => ({
      id: r.id,
      name: t(r.name, r.id),
      order: Number(r.order ?? 0),
      roofColor: r.roof_color || kvStr(stageKv, 'stage.color.roof', '#1f2536'),
      roofProfile: (r.roof_profile || kvStr(stageKv, 'stage.roof_profile', '0.6|1|0.45|0.8|0.3|0.7'))
        .split('|')
        .map(Number)
        .filter((v) => Number.isFinite(v)),
      roofBackAssetId: r.roof_back && assetsById.has(r.roof_back) ? r.roof_back : '',
      roofFrontAssetId: r.roof_front && assetsById.has(r.roof_front) ? r.roof_front : '',
      hazeColor: ZONE_HAZE_DEFAULTS[r.id] || '#634471',
      neons: ZONE_NEON_DEFAULTS[r.id] || ['#f55ba6', '#47f4e9'],
      glows: glowsByZone.get(r.id) ?? [],
    }));

  const constellations = readCsvObjects(path.join(project.data, 'constellations.csv'))
    .map((r) => {
      const stars = (r.stars || '')
        .split(';')
        .map((tok) => tok.trim())
        .filter(Boolean)
        .map((tok) => {
          const [ra, dec, mag, tint] = tok.split(':');
          return {
            ra: Number(ra),
            dec: Number(dec),
            mag: Number(mag),
            tint: tint || 'white',
          };
        })
        .filter((st) => Number.isFinite(st.ra) && Number.isFinite(st.dec) && Number.isFinite(st.mag));
      const edges = (r.edges || '')
        .split(';')
        .map((tok) => tok.trim())
        .filter(Boolean)
        .map((tok) => tok.split('-').map(Number))
        .filter(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a < stars.length && b < stars.length);
      return {
        id: r.id,
        name: t(r.name_key, r.id),
        nameKey: r.name_key || '',
        hemisphere: r.hemisphere || 'both',
        stars,
        edges,
      };
    })
    .filter((c) => c.id && c.stars.length >= 2);

  const stageCities = [
    { id: 'seoul', name: t('region.seoul', '서울'), lat: 37.5665, lon: 126.978, tzMin: 540 },
    { id: 'tokyo', name: t('region.tokyo', '도쿄'), lat: 35.6762, lon: 139.6503, tzMin: 540 },
    { id: 'newyork', name: t('region.newyork', '뉴욕'), lat: 40.7128, lon: -74.006, tzMin: -300 },
    { id: 'london', name: t('region.london', '런던'), lat: 51.5074, lon: -0.1278, tzMin: 0 },
    { id: 'sydney', name: t('region.sydney', '시드니'), lat: -33.8688, lon: 151.2093, tzMin: 600 },
  ];

  const helperCoats = kvStr(artKv, 'art.helper_coats', '')
    .split('|')
    .map((s) => s.trim())
    .filter((id) => id && assetsById.has(id));

  const pickAsset = (id) => (id && assetsById.has(id) ? id : '');
  const defaultBuyer = buyerPacks.find((b) => b.pack === 'cat') ?? buyerPacks[0] ?? null;

  const worldInfra = readCsvObjects(path.join(project.data, 'world_infra.csv'))
    .filter((r) => r.zone)
    .map((r) => ({
      id: r.id || `infra_${r.zone}`,
      zone: r.zone,
      assetId: pickAsset(r.asset_id),
      offsetX: Number(r.offset_x ?? 72),
      wireX: [Number(r.wire_x1 ?? 16), Number(r.wire_x2 ?? 14), Number(r.wire_x3 ?? 14)],
      wireY: [Number(r.wire_y1 ?? 20), Number(r.wire_y2 ?? 20), Number(r.wire_y3 ?? 36)],
      perchX: Number(r.perch_x ?? 0),
      perchY: Number(r.perch_y ?? 16),
      beaconX: Number(r.beacon_x ?? 16),
      beaconY: Number(r.beacon_y ?? 16),
      beaconColor: r.beacon_color || '#47f4e9',
      fxKind: r.fx_kind || '',
      seamAssetId: pickAsset(r.seam_asset),
    }));

  const bayWidth = kvNum(stageKv, 'stage.bay_width', 180);
  const maxBays = Math.max(1, zones.length) + 1;

  const stageSim = (zones.length > 0 || skyHours.length > 0 || constellations.length > 0)
    ? {
        viewport: {
          width: kvNum(windowKv, 'window.width', 180),
          baseHeight: kvNum(windowKv, 'window.base_height', 440),
          topbarHeight: kvNum(windowKv, 'window.topbar_height', 14),
          groundHeight: kvNum(stageKv, 'stage.ground_height', 24),
          poleHeight: kvNum(stageKv, 'stage.pole_height', 350),
          poleWidth: kvNum(stageKv, 'stage.pole_width', 12),
          poleTopRise: kvNum(stageKv, 'stage.pole_top_rise', 28),
          nestWidth: kvNum(stageKv, 'stage.nest_size', 48),
          nestHeight: kvNum(stageKv, 'stage.nest_height', 22),
          catSize: kvNum(stageKv, 'stage.cat_size', 32),
          catGap: kvNum(stageKv, 'stage.cat_gap', 6),
          helperSize: kvNum(stageKv, 'stage.helper_size', 16),
          helperGap: kvNum(stageKv, 'stage.helper_gap', 3),
          roofHeight: kvNum(stageKv, 'stage.roof_height', 75),
          groundColor: kvStr(windowKv, 'window.color.ground', '#16171d'),
          skyFallbackColor: kvStr(windowKv, 'window.color.sky', '#27324d'),
        },
        panorama: {
          bayWidth,
          frontierHeight: kvNum(stageKv, 'stage.frontier_height', 18),
          wireSagPx: kvNum(stageKv, 'stage.wire_sag_px', 11),
          maxLockedExtraBays: 1,
          maxBays,
          maxWidth: maxBays * bayWidth,
          presets: [180, 360, 540, 900, 1620],
          poleTopWireRows: [19, 25, 32],
          frontierWireY: [18, 18, 34],
        },
        worldInfra,
        sky: {
          bands: kvNum(skyKv, 'sky.bands', 6),
          starDensity: kvNum(skyKv, 'sky.star_density', 12),
          twinkleSec: kvNum(skyKv, 'sky.twinkle_sec', 3),
          twinkleEvery: kvNum(skyKv, 'sky.twinkle_every', 4),
          stratoHeight: kvNum(skyKv, 'sky.strato_height', 340),
          stratoBlend: kvNum(skyKv, 'sky.strato_blend', 48),
          stratoColor: kvStr(skyKv, 'sky.color.strato', '#0d0c27'),
          starColor: kvStr(skyKv, 'sky.color.star', '#b9b8c6'),
          starDimColor: kvStr(skyKv, 'sky.color.star_dim', '#87869a'),
          ditherStrength: kvNum(skyKv, 'sky.dither_strength', 0.9),
          milkyIntensity: kvNum(skyKv, 'sky.milky_intensity', 0.95),
          milkyAngle: kvNum(skyKv, 'sky.milky_angle', -0.32),
          milkyDrift: kvNum(skyKv, 'sky.milky_drift', 0.008),
          milkyOuterColor: kvStr(skyKv, 'sky.color.milky_outer', '#4e3e72'),
          milkyCoreColor: kvStr(skyKv, 'sky.color.milky_core', '#cdacfa'),
          milkyAccentColor: kvStr(skyKv, 'sky.color.milky_accent', '#f55ba6'),
          starFieldDensity: kvNum(skyKv, 'sky.star_field_density', 1.0),
          moonRadius: kvNum(skyKv, 'sky.moon_radius', 9.0),
          moonGlow: kvNum(skyKv, 'sky.moon_glow', 1.0),
          cloudStrength: kvNum(skyKv, 'sky.cloud_strength', 0.3),
          horizonHaze: kvNum(skyKv, 'sky.horizon_haze', 0.55),
          parallaxPx: kvNum(skyKv, 'sky.parallax_px', 8.0),
          moteDensity: kvNum(skyKv, 'sky.mote_density', 1.0),
          stageLightStrength: kvNum(skyKv, 'sky.stage_light_strength', 0.78),
          constellationAlpha: kvNum(skyKv, 'sky.constellation_alpha', 0.22),
          glowStrength: kvNum(artKv, 'art.glow_strength', 0.3),
        },
        skyHours,
        zones,
        constellations,
        cities: stageCities,
        assets: {
          ground: pickAsset(kvStr(artKv, 'art.ground', 'ground')),
          polePiece: pickAsset(kvStr(artKv, 'art.pole_piece', 'pole_piece')),
          poleTop: pickAsset(kvStr(artKv, 'art.pole_top', 'pole_top')),
          poleBase: pickAsset(kvStr(artKv, 'art.pole_base', 'pole_base')),
          nest: pickAsset(kvStr(artKv, 'art.nest', 'nest')),
          helper: pickAsset(kvStr(artKv, 'art.helper', 'helper')),
          helperCoats,
          frontierBack: pickAsset('frontier_flat_back'),
          frontierFront: pickAsset('frontier_flat_front'),
          frontierBeacon: pickAsset('frontier_next_beacon'),
          defaultCrowAssetId: crowLooks[0]?.frames?.[0]?.assetId ?? '',
          defaultBuyerPack: defaultBuyer?.pack ?? '',
        },
      }
    : null;

  const categories = [...categoriesMap.values()].sort((a, b) => a.order - b.order);

  return {
    slug: project.slug,
    title: rawContract.title ?? project.slug,
    palette,
    spriteKinds,
    assetsById,
    slots,
    slotsById: new Map(slots.map((s) => [s.id, s])),
    categories,
    remotePresets: rawContract.remotePresets ?? [],
    simulator: { wears, crowLooks, buyerPacks, stage: stageSim },
    totalAssets: assetsById.size,
  };
}
