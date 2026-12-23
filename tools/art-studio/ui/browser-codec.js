// Zero-dependency browser-native Aseprite parser, Oklab guardrail validator/fixer, and ZIP packager
// Enables GodotStudio Art Studio to run 100% live on GitHub Pages with no backend server.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function inflateZlib(bytes) {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

function readU16(v, p) { return v.getUint16(p, true); }
function readI16(v, p) { return v.getInt16(p, true); }
function readU32(v, p) { return v.getUint32(p, true); }

function readUtf8String(bytes, v, p) {
  if (p + 2 > bytes.length) return { text: '', next: bytes.length };
  const len = readU16(v, p);
  const end = Math.min(bytes.length, p + 2 + len);
  const text = new TextDecoder('utf-8').decode(bytes.subarray(p + 2, end));
  return { text, next: end };
}

export async function decodeAsepriteBrowser(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length < 128) throw new Error('Aseprite 헤더가 128바이트보다 짧습니다');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readU16(v, 4) !== 0xa5e0) throw new Error('유효한 Aseprite 파일(0xA5E0)이 아닙니다');

  const numFrames = readU16(v, 6);
  const width = readU16(v, 8);
  const height = readU16(v, 10);
  const colorDepth = readU16(v, 12);
  const flags = readU32(v, 14);
  const speed = readU16(v, 18);
  const transparentIndex = bytes[28];

  const layers = [];
  const tags = [];
  const palette = [];
  const frames = [];

  let pos = 128;
  for (let f = 0; f < numFrames; f++) {
    if (pos + 16 > bytes.length) throw new Error(`${f}번 프레임이 잘렸습니다`);
    const frameBytes = readU32(v, pos);
    if (readU16(v, pos + 4) !== 0xf1fa) throw new Error(`${f}번 프레임 매직 불일치`);
    const oldChunks = readU16(v, pos + 6);
    const durationMs = readU16(v, pos + 8) || speed || 100;
    const newChunks = readU32(v, pos + 12);
    const chunkCount = newChunks || oldChunks;
    const frameEnd = Math.min(bytes.length, pos + frameBytes);

    let cpos = pos + 16;
    const rawCels = [];
    for (let c = 0; c < chunkCount; c++) {
      if (cpos + 6 > frameEnd) break;
      const chunkSize = readU32(v, cpos);
      const chunkType = readU16(v, cpos + 4);
      if (chunkSize < 6 || cpos + chunkSize > frameEnd) break;
      const bStart = cpos + 6;
      const bEnd = cpos + chunkSize;
      const body = bytes.subarray(bStart, bEnd);
      const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
      cpos += chunkSize;

      if (chunkType === 0x2004) {
        const lf = readU16(bv, 0);
        const type = readU16(bv, 2);
        const childLevel = readU16(bv, 4);
        const opacity = (flags & 1) ? body[12] : 255;
        const { text: name } = readUtf8String(body, bv, 16);
        layers.push({
          index: layers.length,
          name,
          visible: Boolean(lf & 1),
          editable: Boolean(lf & 2),
          isBackground: Boolean(lf & 8),
          type,
          childLevel,
          opacity,
        });
      } else if (chunkType === 0x2019) {
        const palSize = readU32(bv, 0);
        const first = readU32(bv, 4);
        const last = readU32(bv, 8);
        while (palette.length < palSize) palette.push([0, 0, 0, 255]);
        let ppos = 20;
        for (let idx = first; idx <= last; idx++) {
          if (ppos + 6 > body.length) break;
          const ef = readU16(bv, ppos);
          palette[idx] = [body[ppos + 2], body[ppos + 3], body[ppos + 4], body[ppos + 5]];
          ppos += 6;
          if (ef & 1) ppos = readUtf8String(body, bv, ppos).next;
        }
      } else if ((chunkType === 0x0004 || chunkType === 0x0011) && palette.length === 0) {
        const packets = readU16(bv, 0);
        const scale = chunkType === 0x0011 ? 4 : 1;
        let ppos = 2;
        let idx = 0;
        for (let p = 0; p < packets; p++) {
          if (ppos + 2 > body.length) break;
          idx += body[ppos];
          const count = body[ppos + 1] || 256;
          ppos += 2;
          for (let k = 0; k < count; k++) {
            if (ppos + 3 > body.length) break;
            palette[idx++] = [
              Math.min(255, body[ppos] * scale),
              Math.min(255, body[ppos + 1] * scale),
              Math.min(255, body[ppos + 2] * scale),
              255,
            ];
            ppos += 3;
          }
        }
      } else if (chunkType === 0x2018) {
        const count = readU16(bv, 0);
        let tpos = 10;
        for (let t = 0; t < count; t++) {
          if (tpos + 17 > body.length) break;
          const from = readU16(bv, tpos);
          const to = readU16(bv, tpos + 2);
          const { text: name, next } = readUtf8String(body, bv, tpos + 17);
          tpos = next;
          tags.push({ name, from, to });
        }
      } else if (chunkType === 0x2005) {
        const layerIndex = readU16(bv, 0);
        const x = readI16(bv, 2);
        const y = readI16(bv, 4);
        const opacity = body[6];
        const celType = readU16(bv, 7);
        const zIndex = readI16(bv, 9);
        if (celType === 1) {
          rawCels.push({ layerIndex, x, y, opacity, celType, zIndex, linkedFrame: readU16(bv, 16) });
        } else if (celType === 0 || celType === 2) {
          const w = readU16(bv, 16);
          const h = readU16(bv, 18);
          const payload = body.subarray(20);
          const raw = celType === 2 ? await inflateZlib(payload) : payload;
          rawCels.push({ layerIndex, x, y, opacity, celType, zIndex, width: w, height: h, raw });
        }
      }
    }
    frames.push({ index: f, durationMs, rawCels, cels: [] });
    pos = frameEnd;
  }

  for (const frame of frames) {
    for (const cel of frame.rawCels) {
      const layer = layers[cel.layerIndex];
      if (cel.celType === 1) {
        const ref = frames[cel.linkedFrame]?.cels.find((c) => c.layerIndex === cel.layerIndex);
        if (ref) frame.cels.push({ ...cel, width: ref.width, height: ref.height, data: new Uint8Array(ref.data) });
        continue;
      }
      const count = cel.width * cel.height;
      const rgba = new Uint8Array(count * 4);
      if (colorDepth === 32) {
        rgba.set(cel.raw.subarray(0, Math.min(cel.raw.length, count * 4)));
      } else if (colorDepth === 16) {
        for (let i = 0; i < count; i++) {
          const lum = cel.raw[i * 2] ?? 0;
          rgba[i * 4] = lum; rgba[i * 4 + 1] = lum; rgba[i * 4 + 2] = lum; rgba[i * 4 + 3] = cel.raw[i * 2 + 1] ?? 0;
        }
      } else if (colorDepth === 8) {
        for (let i = 0; i < count; i++) {
          const idx = cel.raw[i] ?? 0;
          if (!layer?.isBackground && idx === transparentIndex) continue;
          const c = palette[idx] ?? [0, 0, 0, 255];
          rgba[i * 4] = c[0]; rgba[i * 4 + 1] = c[1]; rgba[i * 4 + 2] = c[2]; rgba[i * 4 + 3] = c[3] ?? 255;
        }
      }
      frame.cels.push({ ...cel, data: rgba });
    }
    delete frame.rawCels;
  }

  return { width, height, colorDepth, palette, layers, tags, frames };
}

export function compositeAseFrameBrowser(ase, frameIndex, { excludePrefixes = ['_'], onlyLayer = null, includeHidden = false, ignoreLayerOpacity = false } = {}) {
  const out = { width: ase.width, height: ase.height, data: new Uint8Array(ase.width * ase.height * 4) };
  const frame = ase.frames[frameIndex];
  if (!frame) return out;
  const cels = [...frame.cels].sort((a, b) => (a.layerIndex + a.zIndex) - (b.layerIndex + b.zIndex));
  for (const cel of cels) {
    const layer = ase.layers[cel.layerIndex];
    if (!layer || layer.type !== 0) continue;
    if (onlyLayer !== null) {
      if (layer.name.toLowerCase() !== onlyLayer.toLowerCase()) continue;
    } else {
      if (excludePrefixes.some((p) => layer.name.startsWith(p))) continue;
      if (!includeHidden && !layer.visible) continue;
    }
    const layerOpacity = ignoreLayerOpacity ? 255 : layer.opacity;
    const mult = (layerOpacity * cel.opacity) / (255 * 255);
    for (let cy = 0; cy < cel.height; cy++) {
      const dy = cel.y + cy;
      if (dy < 0 || dy >= ase.height) continue;
      for (let cx = 0; cx < cel.width; cx++) {
        const dx = cel.x + cx;
        if (dx < 0 || dx >= ase.width) continue;
        const s = (cy * cel.width + cx) * 4;
        const sa = Math.round(cel.data[s + 3] * mult);
        if (sa <= 0) continue;
        const d = (dy * ase.width + dx) * 4;
        const da = out.data[d + 3];
        if (sa === 255 || da === 0) {
          out.data[d] = cel.data[s]; out.data[d + 1] = cel.data[s + 1]; out.data[d + 2] = cel.data[s + 2]; out.data[d + 3] = sa;
        } else {
          const sA = sa / 255, dA = da / 255, oA = sA + dA * (1 - sA);
          out.data[d] = Math.round((cel.data[s] * sA + out.data[d] * dA * (1 - sA)) / oA);
          out.data[d + 1] = Math.round((cel.data[s + 1] * sA + out.data[d + 1] * dA * (1 - sA)) / oA);
          out.data[d + 2] = Math.round((cel.data[s + 2] * sA + out.data[d + 2] * dA * (1 - sA)) / oA);
          out.data[d + 3] = Math.round(oA * 255);
        }
      }
    }
  }
  return out;
}

// Oklab color snapping & alpha cleanup
function lin(c) { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }
function oklab(r, g, b) {
  const lr = lin(r), lg = lin(g), lb = lin(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function autoFixRgbaBrowser(img, palette = [], { fixAlpha = false, fixPalette = false } = {}) {
  const out = { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  if (fixAlpha) {
    for (let i = 0; i < out.data.length; i += 4) {
      if (out.data[i + 3] < 128) { out.data[i] = out.data[i + 1] = out.data[i + 2] = out.data[i + 3] = 0; }
      else out.data[i + 3] = 255;
    }
  }
  if (fixPalette && palette.length > 0) {
    const colors = palette.map((h) => {
      const c = h.replace(/^#/, '');
      return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
    });
    const labs = colors.map((c) => oklab(...c));
    const cache = new Map();
    for (let i = 0; i < out.data.length; i += 4) {
      if (out.data[i + 3] === 0) continue;
      const key = (out.data[i] << 16) | (out.data[i + 1] << 8) | out.data[i + 2];
      let best = cache.get(key);
      if (best === undefined) {
        const lab = oklab(out.data[i], out.data[i + 1], out.data[i + 2]);
        let dMin = Infinity;
        for (let k = 0; k < labs.length; k++) {
          const d = (labs[k][0] - lab[0]) ** 2 + (labs[k][1] - lab[1]) ** 2 + (labs[k][2] - lab[2]) ** 2;
          if (d < dMin) { dMin = d; best = k; }
        }
        cache.set(key, best);
      }
      out.data[i] = colors[best][0];
      out.data[i + 1] = colors[best][1];
      out.data[i + 2] = colors[best][2];
    }
  }
  return out;
}

export function inspectRgbaBrowser(img, palette = [], { margin = 0, expectBottomBaseline = false } = {}) {
  const palSet = new Set((palette ?? []).map((h) => h.replace(/^#/, '').toLowerCase()));
  let opaqueCount = 0, semiAlphaCount = 0, marginViolations = 0, maxY = -1;
  const offColors = new Map();
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const at = (y * img.width + x) * 4;
      const a = img.data[at + 3];
      if (a === 0) continue;
      opaqueCount++;
      if (a < 255) semiAlphaCount++;
      if (y > maxY) maxY = y;
      if (margin > 0 && (x < margin || y < margin || x >= img.width - margin || y >= img.height - margin)) marginViolations++;
      if (palSet.size > 0) {
        const hex = ((img.data[at] << 16) | (img.data[at + 1] << 8) | img.data[at + 2]).toString(16).padStart(6, '0');
        if (!palSet.has(hex)) offColors.set(`#${hex}`, (offColors.get(`#${hex}`) ?? 0) + 1);
      }
    }
  }
  return {
    opaqueCount,
    semiAlphaCount,
    offPaletteCount: [...offColors.values()].reduce((a, b) => a + b, 0),
    offPaletteColors: [...offColors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([h]) => h),
    offPaletteUnique: offColors.size,
    marginViolations,
    baselineFloating: expectBottomBaseline && maxY >= 0 && maxY < img.height - 1,
  };
}

export function rgbaToDataUrl(img) {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c.toDataURL('image/png');
}

export async function pngBlobToRgba(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const id = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close?.();
  return { width: id.width, height: id.height, data: new Uint8Array(id.data) };
}

const ANCHOR_MARKER_COLORS_BROWSER = {
  head: [255, 0, 255],
  neck: [0, 255, 255],
  feet: [0, 255, 0],
  hold: [255, 255, 0],
};

export function extractAnchorsBrowser(img) {
  const found = {};
  const { width, height, data } = img;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 128) continue;
      const r = data[at], g = data[at + 1], b = data[at + 2];
      for (const [key, [mr, mg, mb]] of Object.entries(ANCHOR_MARKER_COLORS_BROWSER)) {
        if (Math.abs(r - mr) <= 12 && Math.abs(g - mg) <= 12 && Math.abs(b - mb) <= 12) {
          found[key] = { x, y };
        }
      }
    }
  }
  return found;
}

export function validateAndExtractAseBrowser(slot, ase, palette, { fixAlpha = false, fixPalette = false } = {}) {
  const rejects = [];
  const warnings = [];
  if (ase.width !== slot.canvas.width || ase.height !== slot.canvas.height) {
    rejects.push({ code: 'CANVAS_SIZE', message: `캔버스 크기 불일치: 기대 ${slot.canvas.width}x${slot.canvas.height}, 실제 ${ase.width}x${ase.height}` });
  }
  if (ase.frames.length !== (slot.expectedFrames ?? 1)) {
    rejects.push({ code: 'FRAME_COUNT', message: `프레임 수 불일치: 기대 ${slot.expectedFrames ?? 1}프레임, 실제 ${ase.frames.length}프레임` });
  }
  const layerNames = new Set(ase.layers.filter((l) => l.type === 0).map((l) => l.name.toLowerCase()));
  for (const req of slot.requiredLayers ?? []) {
    if (!layerNames.has(req.toLowerCase())) {
      rejects.push({ code: 'MISSING_LAYER', message: `필수 레이어 누락: "${req}"` });
    }
  }
  if (slot.requiredTags?.length) {
    const tagNames = new Set((ase.tags ?? []).map((t) => t.name.toLowerCase()));
    for (const reqTag of slot.requiredTags) {
      if (!tagNames.has(reqTag.toLowerCase())) {
        rejects.push({ code: 'MISSING_TAG', message: `필수 애니메이션 태그 누락: "${reqTag}" 태그가 필요합니다` });
      }
    }
  }

  const outputs = {};
  const anchorUpdates = {};
  const maybeFix = (im) => (fixAlpha || fixPalette ? autoFixRgbaBrowser(im, palette, { fixAlpha, fixPalette }) : im);
  const stats = [];

  if (slot.format === 'sheet_2row') {
    const [bName, fName] = slot.layerNames ?? ['back_stage', 'front_props'];
    const sw = slot.sheetSize.width, sh = slot.sheetSize.height;
    const sheet = { width: sw, height: sh, data: new Uint8Array(sw * sh * 4) };
    const count = Math.min(ase.frames.length, slot.expectedFrames);
    for (let f = 0; f < count; f++) {
      const b = maybeFix(compositeAseFrameBrowser(ase, f, { onlyLayer: bName, includeHidden: true }));
      const fr = maybeFix(compositeAseFrameBrowser(ase, f, { onlyLayer: fName, includeHidden: true }));
      stats.push(inspectRgbaBrowser(b, palette), inspectRgbaBrowser(fr, palette));
      for (let y = 0; y < slot.canvas.height; y++) {
        for (let x = 0; x < slot.canvas.width; x++) {
          const src = (y * slot.canvas.width + x) * 4;
          const db = (y * sw + (f * slot.canvas.width + x)) * 4;
          const df = ((y + slot.canvas.height) * sw + (f * slot.canvas.width + x)) * 4;
          sheet.data.set(b.data.subarray(src, src + 4), db);
          sheet.data.set(fr.data.subarray(src, src + 4), df);
        }
      }
    }
    outputs[slot.assetIds[0]] = rgbaToDataUrl(sheet);
  } else if (slot.format === 'layered_pack_layers') {
    for (const part of slot.parts ?? []) {
      const im = maybeFix(compositeAseFrameBrowser(ase, 0, { onlyLayer: part.layerName, includeHidden: true, ignoreLayerOpacity: true }));
      stats.push(inspectRgbaBrowser(im, palette));
      outputs[part.assetId] = rgbaToDataUrl(im);
    }
  } else if (slot.frames?.length) {
    const hasAnchors = layerNames.has('_anchors');
    const count = Math.min(ase.frames.length, slot.frames.length);
    for (let i = 0; i < count; i++) {
      const im = maybeFix(compositeAseFrameBrowser(ase, i, { excludePrefixes: ['_'] }));
      stats.push(inspectRgbaBrowser(im, palette, { margin: slot.safeMargin ?? 0, expectBottomBaseline: Boolean(slot.bottomBaseline) }));
      outputs[slot.frames[i].assetId] = rgbaToDataUrl(im);
      if (hasAnchors) {
        const ancImg = compositeAseFrameBrowser(ase, i, { onlyLayer: '_anchors', includeHidden: true, ignoreLayerOpacity: true });
        const found = extractAnchorsBrowser(ancImg);
        if (Object.keys(found).length > 0) anchorUpdates[slot.frames[i].assetId] = found;
      }
    }
  } else {
    const im = maybeFix(compositeAseFrameBrowser(ase, 0, { excludePrefixes: ['_'] }));
    stats.push(inspectRgbaBrowser(im, palette, { margin: slot.safeMargin ?? 0, expectBottomBaseline: Boolean(slot.bottomBaseline) }));
    outputs[slot.assetIds[0]] = rgbaToDataUrl(im);
  }

  const semi = stats.reduce((s, x) => s + x.semiAlphaCount, 0);
  const offP = stats.reduce((s, x) => s + x.offPaletteCount, 0);
  const marg = stats.reduce((s, x) => s + x.marginViolations, 0);
  const floating = stats.filter((x) => x.baselineFloating).length;
  const opaque = stats.reduce((s, x) => s + x.opaqueCount, 0);
  if (opaque === 0) rejects.push({ code: 'EMPTY_CANVAS', message: '편집 레이어에 그려진 픽셀이 없습니다' });
  if (semi > 0) warnings.push({ code: 'SEMI_ALPHA', fixable: true, count: semi, message: `반투명 알파 픽셀 ${semi}개 감지 — 원클릭 보정 가능` });
  if (offP > 0 && palette.length > 0) warnings.push({ code: 'OFF_PALETTE', fixable: true, count: offP, message: `잠금 팔레트(${palette.length}색) 외 색상 ${offP}px 감지 — 원클릭 팔레트 스냅 가능` });
  if (marg > 0) warnings.push({ code: 'MARGIN_CLIP', fixable: false, count: marg, message: `안전 여백(${slot.safeMargin}px) 침범 ${marg}px` });
  if (floating > 0) warnings.push({ code: 'BASELINE_FLOAT', fixable: false, count: floating, message: `하단 기준선(y=${slot.canvas.height - 1})에 닿지 않고 떠 있는 프레임 ${floating}개 감지` });

  return { report: { ok: rejects.length === 0, rejects, warnings, metrics: {} }, outputs, anchorUpdates };
}

// Pure JS Store ZIP builder for client-side Art Kit export on GitHub Pages
export function encodeZipBrowser(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const item of entries) {
    const nameBytes = enc.encode(item.name.replace(/\\/g, '/').replace(/^\/+/, ''));
    const data = item.data instanceof Uint8Array ? item.data : enc.encode(String(item.data));
    const crc = crc32(data);
    const lh = new Uint8Array(30);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); // store
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localParts.push(lh, nameBytes, data);

    const ch = new Uint8Array(46);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    centralParts.push(ch, nameBytes);
    offset += lh.length + nameBytes.length + data.length;
  }
  const centralLen = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralLen, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralLen + 22;
  const out = new Uint8Array(total);
  let ptr = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, ptr);
    ptr += p.length;
  }
  return new Blob([out], { type: 'application/zip' });
}

// Web Crypto PBKDF2-SHA256 + AES-256-GCM decryption matching tools/art-studio/crypto.mjs
function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function deriveAesKeyBrowser(password, saltBase64, iterations = 200000) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('이 브라우저는 보안 컨텍스트(HTTPS/localhost) Web Crypto API를 지원하지 않습니다');
  }
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password ?? '')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: base64ToBytes(saltBase64), iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

export async function decryptBufferBrowser(arrayBuffer, cryptoKey) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.length < 28) throw new Error('암호화 데이터가 손상되었습니다');
  const iv = bytes.subarray(0, 12);
  const body = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, body);
  return new Uint8Array(plain);
}

