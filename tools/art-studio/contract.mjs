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
          } else if (layerRole === 'face' || (layerRole === 'body' && asset.width < 96)) {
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
    });
  }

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
    simulator: { wears, crowLooks, buyerPacks },
    totalAssets: assetsById.size,
  };
}
