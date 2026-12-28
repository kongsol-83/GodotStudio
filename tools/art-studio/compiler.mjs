import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parseCsv, stringifyCsv } from '../lib/csv.mjs';
import { decodePng, encodePng } from '../lib/png.mjs';
import { makeImage } from '../lib/pixelgrid.mjs';
import { compositeFrame, decodeAseprite, encodeAseprite } from './aseprite-codec.mjs';
import {
  ANCHOR_MARKER_COLORS,
  autoFixImage,
  extractAnchorsFromImage,
  validateAsepriteContract,
  validateSinglePngContract,
} from './guardrail.mjs';
import { pingAssetReload } from './probe-bridge.mjs';
import { atomicWriteFile, ensureOriginalBackup, studioPaths } from './state.mjs';

function loadPngOrBlank(filePath, width, height) {
  if (!existsSync(filePath)) return makeImage(width, height);
  try {
    return decodePng(readFileSync(filePath), filePath);
  } catch {
    return makeImage(width, height);
  }
}

function setPixel(img, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const at = (y * img.width + x) * 4;
  img.data[at] = r;
  img.data[at + 1] = g;
  img.data[at + 2] = b;
  img.data[at + 3] = a;
}

function buildSafeGuideImage(slot) {
  const { width, height } = slot.canvas;
  const img = makeImage(width, height);

  // Outer safe-margin dashed frame in subtle cyan
  if (slot.safeMargin > 0) {
    const m = slot.safeMargin;
    for (let x = m - 1; x <= width - m; x++) {
      if ((x & 1) === 0) {
        setPixel(img, x, m - 1, 71, 244, 233, 180);
        setPixel(img, x, height - m, 71, 244, 233, 180);
      }
    }
    for (let y = m - 1; y <= height - m; y++) {
      if ((y & 1) === 0) {
        setPixel(img, m - 1, y, 71, 244, 233, 180);
        setPixel(img, width - m, y, 71, 244, 233, 180);
      }
    }
  }

  // Bottom baseline indicator in magenta/gold
  if (slot.bottomBaseline) {
    const cx = Math.floor(width / 2);
    for (let x = Math.max(0, cx - 3); x <= Math.min(width - 1, cx + 3); x++) {
      setPixel(img, x, height - 1, 245, 91, 166, 200);
    }
    setPixel(img, cx, height - 2, 253, 214, 54, 220);
  }

  // For 2-row tray sheets (112x64), mark center crow standing perch area
  if (slot.format === 'sheet_2row') {
    const x0 = Math.floor(width / 2) - 12;
    const x1 = Math.floor(width / 2) + 12;
    const y0 = height - 26;
    const y1 = height - 2;
    for (let x = x0; x <= x1; x += 2) {
      setPixel(img, x, y0, 253, 214, 54, 150);
      setPixel(img, x, y1, 253, 214, 54, 180);
    }
    for (let y = y0; y <= y1; y += 2) {
      setPixel(img, x0, y, 253, 214, 54, 150);
      setPixel(img, x1, y, 253, 214, 54, 150);
    }
  }

  return img;
}

function buildAnchorLayerImage(width, height, anchors) {
  const img = makeImage(width, height);
  for (const [key, rgb] of Object.entries(ANCHOR_MARKER_COLORS)) {
    const pt = anchors?.[key];
    if (pt && pt.x >= 0 && pt.y >= 0 && pt.x < width && pt.y < height) {
      setPixel(img, pt.x, pt.y, rgb[0], rgb[1], rgb[2], 255);
    }
  }
  return img;
}

function cropRect(img, sx, sy, w, h) {
  const out = makeImage(w, h);
  for (let y = 0; y < h; y++) {
    const srcY = sy + y;
    if (srcY < 0 || srcY >= img.height) continue;
    for (let x = 0; x < w; x++) {
      const srcX = sx + x;
      if (srcX < 0 || srcX >= img.width) continue;
      const from = (srcY * img.width + srcX) * 4;
      const to = (y * w + x) * 4;
      out.data[to] = img.data[from];
      out.data[to + 1] = img.data[from + 1];
      out.data[to + 2] = img.data[from + 2];
      out.data[to + 3] = img.data[from + 3];
    }
  }
  return out;
}

function blitRect(dst, src, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const tx = dx + x;
      if (tx < 0 || tx >= dst.width) continue;
      const from = (y * src.width + x) * 4;
      const to = (ty * dst.width + tx) * 4;
      dst.data[to] = src.data[from];
      dst.data[to + 1] = src.data[from + 1];
      dst.data[to + 2] = src.data[from + 2];
      dst.data[to + 3] = src.data[from + 3];
    }
  }
}

export function workAsepritePath(project, slot) {
  return path.join(studioPaths(project).work, `${slot.id}.aseprite`);
}

function getOriginalImage(project, contract, assetId, width, height) {
  const asset = contract.assetsById.get(assetId);
  if (!asset) return makeImage(width, height);
  const backup = ensureOriginalBackup(project, assetId, asset.absPath);
  return loadPngOrBlank(existsSync(backup) ? backup : asset.absPath, width, height);
}

function getLiveImage(contract, assetId, width, height) {
  const asset = contract.assetsById.get(assetId);
  if (!asset) return makeImage(width, height);
  return loadPngOrBlank(asset.absPath, width, height);
}

export function buildTemplateAseprite(project, contract, slot) {
  const { width, height } = slot.canvas;
  const guideImg = buildSafeGuideImage(slot);
  const palette = [...(contract.palette ?? [])];

  if (slot.format === 'multiframe_anchors') {
    // Append the 4 anchor guide marker colors at the end of the palette so artists can eyedrop them easily
    palette.push('ff00ff', '00ffff', '00ff00', 'ffff00');
    const layers = [
      { name: '_REF_ORIGINAL', visible: true, editable: false, lockedMovement: true, opacity: 96 },
      { name: '_GUIDE_SAFE', visible: true, editable: false, lockedMovement: true, opacity: 140 },
      { name: 'ART', visible: true, editable: true, lockedMovement: false, opacity: 255 },
      { name: '_ANCHORS', visible: true, editable: true, lockedMovement: false, opacity: 220 },
    ];
    const frames = slot.frames.map((f) => {
      const refImg = getOriginalImage(project, contract, f.assetId, width, height);
      const liveImg = getLiveImage(contract, f.assetId, width, height);
      const anchorImg = buildAnchorLayerImage(width, height, f.anchors);
      return {
        durationMs: f.durationMs ?? 300,
        cels: [
          { layerIndex: 0, width, height, data: refImg.data },
          { layerIndex: 1, width, height, data: guideImg.data },
          { layerIndex: 2, width, height, data: liveImg.data },
          { layerIndex: 3, width, height, data: anchorImg.data },
        ],
      };
    });
    const tags = [{ name: slot.look, from: 0, to: frames.length - 1, direction: 0, color: [71, 244, 233] }];
    return encodeAseprite({ width, height, palette, layers, frames, tags });
  }

  if (slot.format === 'evolution_set' || slot.format === 'layered_pack_frames') {
    const withAnchors = slot.format === 'evolution_set' && Boolean(slot.frames?.some((f) => f.anchors));
    if (withAnchors) palette.push('ff00ff', '00ffff', '00ff00', 'ffff00');
    const layers = [
      { name: '_REF_ORIGINAL', visible: true, editable: false, lockedMovement: true, opacity: 96 },
      { name: '_GUIDE_SAFE', visible: true, editable: false, lockedMovement: true, opacity: 140 },
      { name: 'ART', visible: true, editable: true, lockedMovement: false, opacity: 255 },
      ...(withAnchors ? [{ name: '_ANCHORS', visible: true, editable: true, lockedMovement: false, opacity: 220 }] : []),
    ];
    const frames = slot.frames.map((f) => {
      const refImg = getOriginalImage(project, contract, f.assetId, width, height);
      const liveImg = getLiveImage(contract, f.assetId, width, height);
      const cels = [
        { layerIndex: 0, width, height, data: refImg.data },
        { layerIndex: 1, width, height, data: guideImg.data },
        { layerIndex: 2, width, height, data: liveImg.data },
      ];
      if (withAnchors) {
        const anchorImg = buildAnchorLayerImage(width, height, f.anchors);
        cels.push({ layerIndex: 3, width, height, data: anchorImg.data });
      }
      return {
        durationMs: f.durationMs ?? 400,
        cels,
      };
    });
    const tags = slot.frames.map((f, idx) => ({
      name: f.tag,
      from: idx,
      to: idx,
      direction: 0,
      color: idx === 0 ? [71, 244, 233] : idx === 1 ? [253, 214, 54] : [245, 91, 166],
    }));
    return encodeAseprite({ width, height, palette, layers, frames, tags });
  }

  if (slot.format === 'layered_pack_layers') {
    const offX = Number(slot.layerOffset?.left ?? 4);
    const offY = Number(slot.layerOffset?.top ?? 14);
    const bodyAsset = slot.bodyAssetId ? contract.assetsById.get(slot.bodyAssetId) : null;
    const bodyRefImg = makeImage(width, height);
    if (bodyAsset) {
      let liveBody = getLiveImage(contract, bodyAsset.id, bodyAsset.width, bodyAsset.height);
      const maxW = Math.max(1, width - offX);
      const maxH = Math.max(1, height - offY);
      if (liveBody.width > maxW || liveBody.height > maxH) {
        const scale = Math.min(maxW / liveBody.width, maxH / liveBody.height);
        const tw = Math.max(1, Math.round(liveBody.width * scale));
        const th = Math.max(1, Math.round(liveBody.height * scale));
        const scaled = makeImage(tw, th);
        for (let y = 0; y < th; y++) {
          const sy = Math.min(liveBody.height - 1, Math.floor(((y + 0.5) * liveBody.height) / th));
          for (let x = 0; x < tw; x++) {
            const sx = Math.min(liveBody.width - 1, Math.floor(((x + 0.5) * liveBody.width) / tw));
            const si = (sy * liveBody.width + sx) * 4;
            const di = (y * tw + x) * 4;
            scaled.data[di] = liveBody.data[si];
            scaled.data[di + 1] = liveBody.data[si + 1];
            scaled.data[di + 2] = liveBody.data[si + 2];
            scaled.data[di + 3] = liveBody.data[si + 3];
          }
        }
        liveBody = scaled;
      }
      blitRect(bodyRefImg, liveBody, offX, offY);
    }

    // Guide overlay: body frame (left, top, 79x82), left safe line x=7, counter baseline y=height-1
    const layerGuide = buildSafeGuideImage({
      ...slot,
      safeMargin: 0,
      bottomBaseline: true,
    });
    if (bodyAsset) {
      const bx0 = offX;
      const by0 = offY;
      const bx1 = Math.min(width - 1, offX + bodyAsset.width - 1);
      const by1 = Math.min(height - 1, offY + bodyAsset.height - 1);
      for (let x = bx0; x <= bx1; x += 2) {
        setPixel(layerGuide, x, by0, 71, 244, 233, 160);
        setPixel(layerGuide, x, by1, 71, 244, 233, 160);
      }
      for (let y = by0; y <= by1; y += 2) {
        setPixel(layerGuide, bx0, y, 71, 244, 233, 160);
        setPixel(layerGuide, bx1, y, 71, 244, 233, 160);
      }
    }
    for (let y = Math.floor(height * 0.6); y < height; y += 2) {
      setPixel(layerGuide, 7, y, 253, 214, 54, 170);
    }

    // Bottom-to-top Z-stack mirrors in-game: _GUIDE_SAFE -> tail_* -> _REF_BODY -> ledger_*
    const backParts = slot.parts.filter((p) => p.layerRole === 'tail' || (p.layerRole !== 'ledger' && p.layerRole !== 'body'));
    const frontParts = slot.parts.filter((p) => p.layerRole === 'ledger' || p.layerRole === 'body');

    const layers = [
      { name: '_GUIDE_SAFE', visible: true, editable: false, lockedMovement: true, opacity: 140 },
    ];
    const cels = [
      { layerIndex: 0, width, height, data: layerGuide.data },
    ];

    const pushPart = (part) => {
      const layerIndex = layers.length;
      layers.push({
        name: part.layerName,
        visible: part.layerRole === 'body' || part.stateRole === 'rest' || part.stateRole === 'open',
        editable: true,
        lockedMovement: false,
        opacity: 255,
      });
      const liveImg = getLiveImage(contract, part.assetId, width, height);
      cels.push({ layerIndex, width, height, data: liveImg.data });
    };

    for (const p of backParts) pushPart(p);

    if (bodyAsset) {
      const refIdx = layers.length;
      layers.push({
        name: '_REF_BODY',
        visible: true,
        editable: false,
        lockedMovement: true,
        opacity: 150,
      });
      cels.push({ layerIndex: refIdx, width, height, data: bodyRefImg.data });
    }

    for (const p of frontParts) pushPart(p);

    return encodeAseprite({ width, height, palette, layers, frames: [{ durationMs: 250, cels }], tags: [] });
  }

  if (slot.format === 'sheet_2row') {
    const aid = slot.assetIds[0];
    const sheetW = slot.sheetSize.width;
    const sheetH = slot.sheetSize.height;
    const refSheet = getOriginalImage(project, contract, aid, sheetW, sheetH);
    const liveSheet = getLiveImage(contract, aid, sheetW, sheetH);
    const [backLayerName, frontLayerName] = slot.layerNames ?? ['back_stage', 'front_props'];

    const layers = [
      { name: '_REF_BACK', visible: true, editable: false, lockedMovement: true, opacity: 90 },
      { name: '_REF_FRONT', visible: true, editable: false, lockedMovement: true, opacity: 90 },
      { name: '_GUIDE_SAFE', visible: true, editable: false, lockedMovement: true, opacity: 140 },
      { name: backLayerName, visible: true, editable: true, lockedMovement: false, opacity: 255 },
      { name: frontLayerName, visible: true, editable: true, lockedMovement: false, opacity: 255 },
    ];

    const frames = [];
    for (let f = 0; f < slot.expectedFrames; f++) {
      const refBack = cropRect(refSheet, f * width, 0, width, height);
      const refFront = cropRect(refSheet, f * width, height, width, height);
      const liveBack = cropRect(liveSheet, f * width, 0, width, height);
      const liveFront = cropRect(liveSheet, f * width, height, width, height);
      frames.push({
        durationMs: 160,
        cels: [
          { layerIndex: 0, width, height, data: refBack.data },
          { layerIndex: 1, width, height, data: refFront.data },
          { layerIndex: 2, width, height, data: guideImg.data },
          { layerIndex: 3, width, height, data: liveBack.data },
          { layerIndex: 4, width, height, data: liveFront.data },
        ],
      });
    }
    const tags = [{ name: 'loop', from: 0, to: frames.length - 1, direction: 0, color: [71, 244, 233] }];
    return encodeAseprite({ width, height, palette, layers, frames, tags });
  }

  // Default: single sprite
  const aid = slot.assetIds[0];
  const refImg = getOriginalImage(project, contract, aid, width, height);
  const liveImg = getLiveImage(contract, aid, width, height);
  const layers = [
    { name: '_REF_ORIGINAL', visible: true, editable: false, lockedMovement: true, opacity: 96 },
    { name: '_GUIDE_SAFE', visible: true, editable: false, lockedMovement: true, opacity: 140 },
    { name: 'ART', visible: true, editable: true, lockedMovement: false, opacity: 255 },
  ];
  const frames = [
    {
      durationMs: 200,
      cels: [
        { layerIndex: 0, width, height, data: refImg.data },
        { layerIndex: 1, width, height, data: guideImg.data },
        { layerIndex: 2, width, height, data: liveImg.data },
      ],
    },
  ];
  return encodeAseprite({ width, height, palette, layers, frames, tags: [] });
}

export function ensureWorkAseprite(project, contract, slot, { overwrite = false } = {}) {
  const target = workAsepritePath(project, slot);
  if (!existsSync(target) || overwrite) {
    mkdirSync(path.dirname(target), { recursive: true });
    const buf = buildTemplateAseprite(project, contract, slot);
    atomicWriteFile(target, buf);
  }
  return target;
}

export function compileAsepriteBuffer(project, contract, slot, aseBuf, options = {}) {
  const { fixAlpha = false, fixPalette = false } = options;
  const ase = decodeAseprite(aseBuf, `${slot.id}.aseprite`);
  const palette = contract.palette ?? [];

  const extracted = [];
  const baselines = [];
  const outputs = [];
  const anchorUpdates = [];
  const durationUpdates = [];

  const maybeFix = (img) => (fixAlpha || fixPalette ? autoFixImage(img, palette, { fixAlpha, fixPalette }) : img);

  if (slot.format === 'multiframe_anchors') {
    const hasAnchorsLayer = ase.layers.some((l) => l.name.toLowerCase() === '_anchors');
    const count = Math.min(ase.frames.length, slot.frames.length);
    for (let i = 0; i < count; i++) {
      const fMeta = slot.frames[i];
      const asset = contract.assetsById.get(fMeta.assetId);
      const rawImg = compositeFrame(ase, i, { excludePrefixes: ['_'] });
      const img = maybeFix(rawImg);
      extracted.push({ assetId: fMeta.assetId, image: img });
      baselines.push(getOriginalImage(project, contract, fMeta.assetId, slot.canvas.width, slot.canvas.height));
      outputs.push({
        assetId: fMeta.assetId,
        pngPath: asset.absPath,
        image: img,
        pngBuffer: encodePng(img),
      });

      if (hasAnchorsLayer) {
        const anchorImg = compositeFrame(ase, i, { onlyLayer: '_anchors', includeHidden: true, ignoreLayerOpacity: true });
        const found = extractAnchorsFromImage(anchorImg);
        if (Object.keys(found).length > 0) {
          anchorUpdates.push({ rowId: fMeta.rowId, anchors: found });
        }
      }
      const sec = Math.round(((ase.frames[i].durationMs || 300) / 1000) * 100) / 100;
      if (Math.abs(sec - fMeta.sec) >= 0.01) {
        durationUpdates.push({ rowId: fMeta.rowId, sec });
      }
    }
  } else if (slot.format === 'evolution_set' || slot.format === 'layered_pack_frames') {
    const hasAnchorsLayer = slot.format === 'evolution_set' && ase.layers.some((l) => l.name.toLowerCase() === '_anchors');
    const count = Math.min(ase.frames.length, slot.frames.length);
    for (let i = 0; i < count; i++) {
      const fMeta = slot.frames[i];
      const asset = contract.assetsById.get(fMeta.assetId);
      const img = maybeFix(compositeFrame(ase, i, { excludePrefixes: ['_'] }));
      extracted.push({ assetId: fMeta.assetId, image: img });
      baselines.push(getOriginalImage(project, contract, fMeta.assetId, slot.canvas.width, slot.canvas.height));
      outputs.push({
        assetId: fMeta.assetId,
        pngPath: asset.absPath,
        image: img,
        pngBuffer: encodePng(img),
      });
      if (hasAnchorsLayer && fMeta.rowId) {
        const anchorImg = compositeFrame(ase, i, { onlyLayer: '_anchors', includeHidden: true, ignoreLayerOpacity: true });
        const found = extractAnchorsFromImage(anchorImg);
        if (Object.keys(found).length > 0) {
          anchorUpdates.push({ rowId: fMeta.rowId, anchors: found });
        }
      }
    }
  } else if (slot.format === 'layered_pack_layers') {
    for (const part of slot.parts) {
      const asset = contract.assetsById.get(part.assetId);
      const img = maybeFix(
        compositeFrame(ase, 0, { onlyLayer: part.layerName, includeHidden: true, ignoreLayerOpacity: true }),
      );
      extracted.push({ assetId: part.assetId, image: img, allowEmpty: part.layerRole !== 'body' });
      baselines.push(getOriginalImage(project, contract, part.assetId, slot.canvas.width, slot.canvas.height));
      outputs.push({
        assetId: part.assetId,
        pngPath: asset.absPath,
        image: img,
        pngBuffer: encodePng(img),
      });
    }
  } else if (slot.format === 'sheet_2row') {
    const aid = slot.assetIds[0];
    const asset = contract.assetsById.get(aid);
    const [backLayerName, frontLayerName] = slot.layerNames ?? ['back_stage', 'front_props'];
    const { width, height } = slot.canvas;
    const sheetImg = makeImage(slot.sheetSize.width, slot.sheetSize.height);
    const refSheet = getOriginalImage(project, contract, aid, slot.sheetSize.width, slot.sheetSize.height);
    const count = Math.min(ase.frames.length, slot.expectedFrames);

    for (let f = 0; f < count; f++) {
      const backImg = maybeFix(compositeFrame(ase, f, { onlyLayer: backLayerName, includeHidden: true }));
      const frontImg = maybeFix(compositeFrame(ase, f, { onlyLayer: frontLayerName, includeHidden: true }));
      extracted.push({ assetId: `${aid}_f${f}_back`, image: backImg, allowEmpty: true });
      extracted.push({ assetId: `${aid}_f${f}_front`, image: frontImg, allowEmpty: true });
      baselines.push(cropRect(refSheet, f * width, 0, width, height));
      baselines.push(cropRect(refSheet, f * width, height, width, height));
      blitRect(sheetImg, backImg, f * width, 0);
      blitRect(sheetImg, frontImg, f * width, height);
    }

    outputs.push({
      assetId: aid,
      pngPath: asset.absPath,
      image: sheetImg,
      pngBuffer: encodePng(sheetImg),
    });
  } else {
    const aid = slot.assetIds[0];
    const asset = contract.assetsById.get(aid);
    const img = maybeFix(compositeFrame(ase, 0, { excludePrefixes: ['_'] }));
    extracted.push({ assetId: aid, image: img });
    baselines.push(getOriginalImage(project, contract, aid, slot.canvas.width, slot.canvas.height));
    outputs.push({
      assetId: aid,
      pngPath: asset.absPath,
      image: img,
      pngBuffer: encodePng(img),
    });
  }

  const report = validateAsepriteContract(slot, ase, palette, {
    extractedImages: extracted,
    baselineImages: baselines,
  });

  return { ase, report, outputs, anchorUpdates, durationUpdates };
}

function syncCrowLooksCsv(project, csvName, anchorUpdates, durationUpdates) {
  if (!anchorUpdates.length && !durationUpdates.length) return false;
  const csvPath = path.join(project.data, csvName);
  if (!existsSync(csvPath)) return false;

  const rows = parseCsv(readFileSync(csvPath, 'utf8')).map((r) => [...r]);
  if (rows.length < 2) return false;
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  const idIdx = col('id');
  if (idIdx < 0) return false;

  const byId = new Map();
  for (let i = 1; i < rows.length; i++) byId.set(rows[i][idIdx], rows[i]);

  let dirty = false;
  for (const u of anchorUpdates) {
    const r = byId.get(u.rowId);
    if (!r) continue;
    for (const [k, pt] of Object.entries(u.anchors)) {
      const xi = col(`${k}_x`);
      const yi = col(`${k}_y`);
      if (xi >= 0 && yi >= 0) {
        if (String(r[xi]) !== String(pt.x) || String(r[yi]) !== String(pt.y)) {
          r[xi] = String(pt.x);
          r[yi] = String(pt.y);
          dirty = true;
        }
      }
    }
  }
  for (const d of durationUpdates) {
    const r = byId.get(d.rowId);
    const si = col('sec');
    if (r && si >= 0 && String(r[si]) !== String(d.sec)) {
      r[si] = String(d.sec);
      dirty = true;
    }
  }

  if (dirty) {
    atomicWriteFile(csvPath, stringifyCsv(rows));
  }
  return dirty;
}

export function applyCompiledOutputs(project, slot, compiled, { stageOnly = false } = {}) {
  const paths = studioPaths(project);
  const written = [];

  if (stageOnly) {
    const stageDir = path.join(paths.staging, slot.id);
    mkdirSync(stageDir, { recursive: true });
    for (const out of compiled.outputs) {
      ensureOriginalBackup(project, out.assetId, out.pngPath);
      const stageFile = path.join(stageDir, `${out.assetId}.png`);
      atomicWriteFile(stageFile, out.pngBuffer);
      written.push({ assetId: out.assetId, file: stageFile, staged: true });
    }
    if (compiled.anchorUpdates.length || compiled.durationUpdates.length) {
      atomicWriteFile(
        path.join(stageDir, 'meta-updates.json'),
        JSON.stringify({ anchorUpdates: compiled.anchorUpdates, durationUpdates: compiled.durationUpdates }, null, 2) + '\n',
      );
    }
    return { written, csvSynced: false, reloaded: false };
  }

  for (const out of compiled.outputs) {
    ensureOriginalBackup(project, out.assetId, out.pngPath);
    atomicWriteFile(out.pngPath, out.pngBuffer);
    written.push({ assetId: out.assetId, file: out.pngPath, staged: false });
  }

  const targetCsv = slot.anchorsCsv || slot.csv;
  const csvSynced = targetCsv
    ? syncCrowLooksCsv(project, targetCsv, compiled.anchorUpdates, compiled.durationUpdates)
    : false;

  pingAssetReload(project, compiled.outputs.map((o) => o.assetId), `compile:${slot.id}`);
  return { written, csvSynced, reloaded: true };
}

export function promoteStagedSlot(project, contract, slot) {
  const paths = studioPaths(project);
  const stageDir = path.join(paths.staging, slot.id);
  if (!existsSync(stageDir)) return { promoted: [], csvSynced: false };

  const promoted = [];
  for (const assetId of slot.assetIds) {
    const stagedPng = path.join(stageDir, `${assetId}.png`);
    const asset = contract.assetsById.get(assetId);
    if (!existsSync(stagedPng) || !asset) continue;
    ensureOriginalBackup(project, assetId, asset.absPath);
    atomicWriteFile(asset.absPath, readFileSync(stagedPng));
    promoted.push(assetId);
  }

  let csvSynced = false;
  const metaPath = path.join(stageDir, 'meta-updates.json');
  const targetCsv = slot.anchorsCsv || slot.csv;
  if (targetCsv && existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      csvSynced = syncCrowLooksCsv(project, targetCsv, meta.anchorUpdates ?? [], meta.durationUpdates ?? []);
    } catch {}
  }

  if (promoted.length > 0) {
    pingAssetReload(project, promoted, `approve:${slot.id}`);
  }
  return { promoted, csvSynced };
}

export function replaceSinglePng(project, contract, slot, assetId, pngBuf, options = {}) {
  const { fixAlpha = false, fixPalette = false, stageOnly = false } = options;
  const asset = contract.assetsById.get(assetId);
  if (!asset) throw new Error(`슬롯 ${slot.id}에 에셋 ${assetId}가 없습니다`);

  const rawImg = decodePng(pngBuf, `${assetId}.png`);
  const palette = contract.palette ?? [];
  const img = fixAlpha || fixPalette ? autoFixImage(rawImg, palette, { fixAlpha, fixPalette }) : rawImg;
  const beforeImg = getOriginalImage(project, contract, assetId, asset.width, asset.height);
  const report = validateSinglePngContract(slot, img, palette, {
    expectedWidth: asset.width,
    expectedHeight: asset.height,
    beforeImg,
  });

  if (!report.ok) {
    return { report, applied: false };
  }

  const outPng = encodePng(img);
  ensureOriginalBackup(project, assetId, asset.absPath);

  if (stageOnly) {
    const stageFile = path.join(studioPaths(project).staging, slot.id, `${assetId}.png`);
    atomicWriteFile(stageFile, outPng);
    return { report, applied: false, staged: true, file: stageFile };
  }

  atomicWriteFile(asset.absPath, outPng);
  // Keep work .aseprite in sync when replaced via PNG drop so artists opening Aseprite see the new art
  if (existsSync(workAsepritePath(project, slot))) {
    ensureWorkAseprite(project, contract, slot, { overwrite: true });
  }
  pingAssetReload(project, [assetId], `png:${slot.id}`);
  return { report, applied: true, staged: false, file: asset.absPath };
}

export function revertSlotToOriginal(project, contract, slot) {
  const paths = studioPaths(project);
  const reverted = [];
  for (const assetId of slot.assetIds) {
    const backup = path.join(paths.originals, `${assetId}.png`);
    const asset = contract.assetsById.get(assetId);
    if (existsSync(backup) && asset) {
      atomicWriteFile(asset.absPath, readFileSync(backup));
      reverted.push(assetId);
    }
  }
  if (reverted.length > 0) {
    ensureWorkAseprite(project, contract, slot, { overwrite: true });
    pingAssetReload(project, reverted, `revert:${slot.id}`);
  }
  return reverted;
}
