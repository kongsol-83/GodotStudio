import zlib from 'node:zlib';

const FILE_MAGIC = 0xa5e0;
const FRAME_MAGIC = 0xf1fa;

const CHUNK_OLD_PALETTE = 0x0004;
const CHUNK_OLD_PALETTE_2 = 0x0011;
const CHUNK_LAYER = 0x2004;
const CHUNK_CEL = 0x2005;
const CHUNK_COLOR_PROFILE = 0x2007;
const CHUNK_TAGS = 0x2018;
const CHUNK_PALETTE = 0x2019;

export const LAYER_FLAG_VISIBLE = 1;
export const LAYER_FLAG_EDITABLE = 2;
export const LAYER_FLAG_LOCK_MOVEMENT = 4;
export const LAYER_FLAG_BACKGROUND = 8;

function readString(buf, pos) {
  if (pos + 2 > buf.length) return { text: '', next: buf.length };
  const len = buf.readUInt16LE(pos);
  const end = Math.min(buf.length, pos + 2 + len);
  return { text: buf.subarray(pos + 2, end).toString('utf8'), next: end };
}

function writeString(text) {
  const bytes = Buffer.from(String(text ?? ''), 'utf8');
  const out = Buffer.alloc(2 + bytes.length);
  out.writeUInt16LE(bytes.length, 0);
  bytes.copy(out, 2);
  return out;
}

function wrapChunk(type, body) {
  const head = Buffer.alloc(6);
  head.writeUInt32LE(6 + body.length, 0);
  head.writeUInt16LE(type, 4);
  return Buffer.concat([head, body]);
}

function parseHexColor(hex) {
  const clean = String(hex).replace(/^#/, '').trim();
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(clean)) return [0, 0, 0, 255];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : 255,
  ];
}

function normalizePaletteEntries(palette) {
  const entries = (palette ?? []).map((entry) => {
    if (typeof entry === 'string') return parseHexColor(entry);
    if (Array.isArray(entry)) {
      return [
        entry[0] ?? 0,
        entry[1] ?? 0,
        entry[2] ?? 0,
        entry[3] ?? 255,
      ];
    }
    return [entry.r ?? 0, entry.g ?? 0, entry.b ?? 0, entry.a ?? 255];
  });
  return entries.length ? entries : [[0, 0, 0, 255]];
}

function decodePixelsToRgba(raw, width, height, colorDepth, palette, transparentIndex, isBackground) {
  const count = width * height;
  const rgba = new Uint8Array(count * 4);
  if (colorDepth === 32) {
    rgba.set(raw.subarray(0, Math.min(raw.length, count * 4)));
    return rgba;
  }
  if (colorDepth === 16) {
    for (let i = 0; i < count; i++) {
      const v = raw[i * 2] ?? 0;
      const a = raw[i * 2 + 1] ?? 0;
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = a;
    }
    return rgba;
  }
  if (colorDepth === 8) {
    for (let i = 0; i < count; i++) {
      const idx = raw[i] ?? 0;
      if (!isBackground && idx === transparentIndex) continue;
      const c = palette[idx] ?? [0, 0, 0, 255];
      rgba[i * 4] = c[0];
      rgba[i * 4 + 1] = c[1];
      rgba[i * 4 + 2] = c[2];
      rgba[i * 4 + 3] = c[3] ?? 255;
    }
    return rgba;
  }
  throw new Error(`지원하지 않는 Aseprite 색 깊이입니다: ${colorDepth}bpp`);
}

export function decodeAseprite(input, name = '.aseprite') {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 128) throw new Error(`${name}: 파일 헤더가 128바이트보다 짧습니다`);
  const magic = buf.readUInt16LE(4);
  if (magic !== FILE_MAGIC) throw new Error(`${name}: Aseprite 파일 매직(0xA5E0)이 아닙니다`);

  const numFrames = buf.readUInt16LE(6);
  const width = buf.readUInt16LE(8);
  const height = buf.readUInt16LE(10);
  const colorDepth = buf.readUInt16LE(12);
  const flags = buf.readUInt32LE(14);
  const speed = buf.readUInt16LE(18);
  const transparentIndex = buf[28];
  const numColors = buf.readUInt16LE(32) || 256;
  const pixelWidth = buf[34] || 1;
  const pixelHeight = buf[35] || 1;
  const grid = {
    x: buf.readInt16LE(36),
    y: buf.readInt16LE(38),
    width: buf.readUInt16LE(40),
    height: buf.readUInt16LE(42),
  };

  const layers = [];
  const tags = [];
  const palette = [];
  const frames = [];

  let pos = 128;
  for (let f = 0; f < numFrames; f++) {
    if (pos + 16 > buf.length) throw new Error(`${name}: ${f}번 프레임 헤더가 잘렸습니다`);
    const frameBytes = buf.readUInt32LE(pos);
    const frameMagic = buf.readUInt16LE(pos + 4);
    if (frameMagic !== FRAME_MAGIC) throw new Error(`${name}: ${f}번 프레임 매직(0xF1FA)이 아닙니다`);
    const oldChunks = buf.readUInt16LE(pos + 6);
    const durationMs = buf.readUInt16LE(pos + 8) || speed || 100;
    const newChunks = buf.readUInt32LE(pos + 12);
    const chunkCount = newChunks || oldChunks;
    const frameEnd = Math.min(buf.length, pos + frameBytes);

    let cpos = pos + 16;
    const rawCels = [];
    for (let c = 0; c < chunkCount; c++) {
      if (cpos + 6 > frameEnd) break;
      const chunkSize = buf.readUInt32LE(cpos);
      const chunkType = buf.readUInt16LE(cpos + 4);
      if (chunkSize < 6 || cpos + chunkSize > frameEnd) break;
      const body = buf.subarray(cpos + 6, cpos + chunkSize);
      cpos += chunkSize;

      if (chunkType === CHUNK_LAYER) {
        const layerFlags = body.readUInt16LE(0);
        const type = body.readUInt16LE(2);
        const childLevel = body.readUInt16LE(4);
        const blendMode = body.readUInt16LE(10);
        const opacity = (flags & 1) ? body[12] : 255;
        const { text: layerName } = readString(body, 16);
        layers.push({
          index: layers.length,
          name: layerName,
          flags: layerFlags,
          visible: Boolean(layerFlags & LAYER_FLAG_VISIBLE),
          editable: Boolean(layerFlags & LAYER_FLAG_EDITABLE),
          lockedMovement: Boolean(layerFlags & LAYER_FLAG_LOCK_MOVEMENT),
          isBackground: Boolean(layerFlags & LAYER_FLAG_BACKGROUND),
          type,
          childLevel,
          blendMode,
          opacity,
        });
      } else if (chunkType === CHUNK_PALETTE) {
        const palSize = body.readUInt32LE(0);
        const first = body.readUInt32LE(4);
        const last = body.readUInt32LE(8);
        if (palette.length < palSize) {
          while (palette.length < palSize) palette.push([0, 0, 0, 255]);
        }
        let ppos = 20;
        for (let idx = first; idx <= last; idx++) {
          if (ppos + 6 > body.length) break;
          const entryFlags = body.readUInt16LE(ppos);
          const r = body[ppos + 2];
          const g = body[ppos + 3];
          const b = body[ppos + 4];
          const a = body[ppos + 5];
          ppos += 6;
          if (entryFlags & 1) {
            const str = readString(body, ppos);
            ppos = str.next;
          }
          palette[idx] = [r, g, b, a];
        }
      } else if ((chunkType === CHUNK_OLD_PALETTE || chunkType === CHUNK_OLD_PALETTE_2) && palette.length === 0) {
        const packets = body.readUInt16LE(0);
        const scale = chunkType === CHUNK_OLD_PALETTE_2 ? 4 : 1;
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
      } else if (chunkType === CHUNK_TAGS) {
        const count = body.readUInt16LE(0);
        let tpos = 10;
        for (let t = 0; t < count; t++) {
          if (tpos + 17 > body.length) break;
          const from = body.readUInt16LE(tpos);
          const to = body.readUInt16LE(tpos + 2);
          const direction = body[tpos + 4];
          const repeat = body.readUInt16LE(tpos + 5);
          const color = [body[tpos + 13], body[tpos + 14], body[tpos + 15]];
          const { text: tagName, next } = readString(body, tpos + 17);
          tpos = next;
          tags.push({ name: tagName, from, to, direction, repeat, color });
        }
      } else if (chunkType === CHUNK_CEL) {
        const layerIndex = body.readUInt16LE(0);
        const x = body.readInt16LE(2);
        const y = body.readInt16LE(4);
        const opacity = body[6];
        const celType = body.readUInt16LE(7);
        const zIndex = body.readInt16LE(9);
        if (celType === 1) {
          const linkedFrame = body.readUInt16LE(16);
          rawCels.push({ layerIndex, x, y, opacity, celType, zIndex, linkedFrame });
        } else if (celType === 0 || celType === 2) {
          const w = body.readUInt16LE(16);
          const h = body.readUInt16LE(18);
          const payload = body.subarray(20);
          const raw = celType === 2 ? zlib.inflateSync(payload) : payload;
          rawCels.push({ layerIndex, x, y, opacity, celType, zIndex, width: w, height: h, raw });
        }
      }
    }

    frames.push({ index: f, durationMs, rawCels, cels: [] });
    pos = frameEnd;
  }

  // Decode cel pixel buffers after palette & layers are known and resolve linked cels.
  for (const frame of frames) {
    for (const cel of frame.rawCels) {
      const layer = layers[cel.layerIndex];
      if (cel.celType === 1) {
        const refFrame = frames[cel.linkedFrame];
        const refCel = refFrame?.cels.find((c) => c.layerIndex === cel.layerIndex);
        if (refCel) {
          frame.cels.push({
            layerIndex: cel.layerIndex,
            x: cel.x,
            y: cel.y,
            opacity: cel.opacity,
            zIndex: cel.zIndex,
            width: refCel.width,
            height: refCel.height,
            data: new Uint8Array(refCel.data),
          });
        }
        continue;
      }
      const data = decodePixelsToRgba(
        cel.raw,
        cel.width,
        cel.height,
        colorDepth,
        palette,
        transparentIndex,
        Boolean(layer?.isBackground),
      );
      frame.cels.push({
        layerIndex: cel.layerIndex,
        x: cel.x,
        y: cel.y,
        opacity: cel.opacity,
        zIndex: cel.zIndex,
        width: cel.width,
        height: cel.height,
        data,
      });
    }
    delete frame.rawCels;
  }

  return {
    width,
    height,
    colorDepth,
    flags,
    transparentIndex,
    numColors,
    pixelWidth,
    pixelHeight,
    grid,
    palette,
    layers,
    tags,
    frames,
  };
}

function buildEffectiveVisibility(layers) {
  const effective = new Array(layers.length).fill(true);
  const stack = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    while (stack.length > layer.childLevel) stack.pop();
    const parentVisible = stack.every(Boolean);
    const vis = parentVisible && layer.visible;
    effective[i] = vis;
    if (layer.type === 1) stack.push(vis);
  }
  return effective;
}

function blendOver(dst, at, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const da = dst[at + 3];
  if (sa === 255 || da === 0) {
    dst[at] = sr;
    dst[at + 1] = sg;
    dst[at + 2] = sb;
    dst[at + 3] = sa;
    return;
  }
  const sA = sa / 255;
  const dA = da / 255;
  const outA = sA + dA * (1 - sA);
  if (outA <= 0) return;
  dst[at] = Math.round((sr * sA + dst[at] * dA * (1 - sA)) / outA);
  dst[at + 1] = Math.round((sg * sA + dst[at + 1] * dA * (1 - sA)) / outA);
  dst[at + 2] = Math.round((sb * sA + dst[at + 2] * dA * (1 - sA)) / outA);
  dst[at + 3] = Math.round(outA * 255);
}

export function compositeFrame(ase, frameIndex = 0, options = {}) {
  const {
    excludePrefixes = ['_'],
    onlyLayer = null,
    includeHidden = false,
    ignoreLayerOpacity = false,
  } = options;
  const frame = ase.frames[frameIndex];
  const out = { width: ase.width, height: ase.height, data: new Uint8Array(ase.width * ase.height * 4) };
  if (!frame) return out;

  const visMap = buildEffectiveVisibility(ase.layers);
  const cels = [...frame.cels].sort((a, b) => (a.layerIndex + a.zIndex) - (b.layerIndex + b.zIndex));

  for (const cel of cels) {
    const layer = ase.layers[cel.layerIndex];
    if (!layer || layer.type !== 0) continue;
    if (onlyLayer !== null) {
      const match = typeof onlyLayer === 'string'
        ? layer.name.toLowerCase() === onlyLayer.toLowerCase()
        : onlyLayer.test(layer.name);
      if (!match) continue;
    } else {
      if (excludePrefixes.some((p) => layer.name.startsWith(p))) continue;
      if (!includeHidden && !visMap[cel.layerIndex]) continue;
    }

    const layerOpacity = ignoreLayerOpacity ? 255 : layer.opacity;
    const combinedOpacity = (layerOpacity * cel.opacity) / (255 * 255);

    for (let cy = 0; cy < cel.height; cy++) {
      const dy = cel.y + cy;
      if (dy < 0 || dy >= ase.height) continue;
      for (let cx = 0; cx < cel.width; cx++) {
        const dx = cel.x + cx;
        if (dx < 0 || dx >= ase.width) continue;
        const srcAt = (cy * cel.width + cx) * 4;
        const rawAlpha = cel.data[srcAt + 3];
        if (rawAlpha === 0) continue;
        const sa = Math.round(rawAlpha * combinedOpacity);
        blendOver(out.data, (dy * ase.width + dx) * 4, cel.data[srcAt], cel.data[srcAt + 1], cel.data[srcAt + 2], sa);
      }
    }
  }
  return out;
}

export function encodeAseprite({
  width,
  height,
  palette = [],
  layers = [],
  frames = [],
  tags = [],
  grid = { x: 0, y: 0, width: 16, height: 16 },
}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`유효하지 않은 Aseprite 캔버스 크기입니다: ${width}x${height}`);
  }
  const normLayers = layers.length
    ? layers
    : [{ name: 'ART', visible: true, editable: true, lockedMovement: false, opacity: 255 }];
  const normFrames = frames.length ? frames : [{ durationMs: 100, cels: [] }];
  const normPalette = normalizePaletteEntries(palette);

  const frameBuffers = [];
  for (let f = 0; f < normFrames.length; f++) {
    const frame = normFrames[f];
    const chunks = [];

    if (f === 0) {
      // sRGB color profile chunk (0x2007)
      const prof = Buffer.alloc(16);
      prof.writeUInt16LE(1, 0);
      chunks.push(wrapChunk(CHUNK_COLOR_PROFILE, prof));

      // Palette chunk (0x2019)
      const palParts = [Buffer.alloc(20)];
      palParts[0].writeUInt32LE(normPalette.length, 0);
      palParts[0].writeUInt32LE(0, 4);
      palParts[0].writeUInt32LE(normPalette.length - 1, 8);
      for (const [r, g, b, a] of normPalette) {
        const entry = Buffer.alloc(6);
        entry.writeUInt16LE(0, 0);
        entry[2] = r & 255;
        entry[3] = g & 255;
        entry[4] = b & 255;
        entry[5] = (a ?? 255) & 255;
        palParts.push(entry);
      }
      chunks.push(wrapChunk(CHUNK_PALETTE, Buffer.concat(palParts)));

      // Layer chunks (0x2004)
      for (const layer of normLayers) {
        let lFlags = 0;
        if (layer.visible !== false) lFlags |= LAYER_FLAG_VISIBLE;
        if (layer.editable !== false) lFlags |= LAYER_FLAG_EDITABLE;
        if (layer.lockedMovement) lFlags |= LAYER_FLAG_LOCK_MOVEMENT;
        if (layer.isBackground) lFlags |= LAYER_FLAG_BACKGROUND;
        const head = Buffer.alloc(16);
        head.writeUInt16LE(lFlags, 0);
        head.writeUInt16LE(layer.type ?? 0, 2);
        head.writeUInt16LE(layer.childLevel ?? 0, 4);
        head.writeUInt16LE(layer.blendMode ?? 0, 10);
        head[12] = Math.max(0, Math.min(255, Math.round(layer.opacity ?? 255)));
        chunks.push(wrapChunk(CHUNK_LAYER, Buffer.concat([head, writeString(layer.name)])));
      }

      // Tags chunk (0x2018)
      if (tags.length > 0) {
        const tagHead = Buffer.alloc(10);
        tagHead.writeUInt16LE(tags.length, 0);
        const tagParts = [tagHead];
        for (const tag of tags) {
          const tb = Buffer.alloc(17);
          tb.writeUInt16LE(tag.from ?? 0, 0);
          tb.writeUInt16LE(tag.to ?? tag.from ?? 0, 2);
          tb[4] = tag.direction ?? 0;
          tb.writeUInt16LE(tag.repeat ?? 0, 5);
          const col = tag.color ?? [71, 244, 233];
          tb[13] = col[0] ?? 71;
          tb[14] = col[1] ?? 244;
          tb[15] = col[2] ?? 233;
          tagParts.push(tb, writeString(tag.name));
        }
        chunks.push(wrapChunk(CHUNK_TAGS, Buffer.concat(tagParts)));
      }
    }

    // Cel chunks (0x2005)
    for (const cel of frame.cels ?? []) {
      const celW = cel.width ?? width;
      const celH = cel.height ?? height;
      const rawData = Buffer.isBuffer(cel.data) ? cel.data : Buffer.from(cel.data);
      const compressed = zlib.deflateSync(rawData, { level: 6 });
      const celHead = Buffer.alloc(20);
      celHead.writeUInt16LE(cel.layerIndex, 0);
      celHead.writeInt16LE(cel.x ?? 0, 2);
      celHead.writeInt16LE(cel.y ?? 0, 4);
      celHead[6] = Math.max(0, Math.min(255, Math.round(cel.opacity ?? 255)));
      celHead.writeUInt16LE(2, 7); // Compressed Image
      celHead.writeInt16LE(cel.zIndex ?? 0, 9);
      celHead.writeUInt16LE(celW, 16);
      celHead.writeUInt16LE(celH, 18);
      chunks.push(wrapChunk(CHUNK_CEL, Buffer.concat([celHead, compressed])));
    }

    const chunkBody = Buffer.concat(chunks);
    const frameHead = Buffer.alloc(16);
    frameHead.writeUInt32LE(16 + chunkBody.length, 0);
    frameHead.writeUInt16LE(FRAME_MAGIC, 4);
    frameHead.writeUInt16LE(Math.min(chunks.length, 0xffff), 6);
    frameHead.writeUInt16LE(Math.max(1, Math.min(65535, Math.round(frame.durationMs ?? 100))), 8);
    frameHead.writeUInt32LE(chunks.length, 12);
    frameBuffers.push(Buffer.concat([frameHead, chunkBody]));
  }

  const framesBody = Buffer.concat(frameBuffers);
  const header = Buffer.alloc(128);
  header.writeUInt32LE(128 + framesBody.length, 0);
  header.writeUInt16LE(FILE_MAGIC, 4);
  header.writeUInt16LE(normFrames.length, 6);
  header.writeUInt16LE(width, 8);
  header.writeUInt16LE(height, 10);
  header.writeUInt16LE(32, 12); // RGBA 32-bit
  header.writeUInt32LE(1, 14); // Layer opacity valid
  header.writeUInt16LE(Math.max(1, Math.round(normFrames[0].durationMs ?? 100)), 18);
  header[28] = 0; // transparent index
  header.writeUInt16LE(Math.min(256, normPalette.length) % 256, 32);
  header[34] = 1;
  header[35] = 1;
  header.writeInt16LE(grid.x ?? 0, 36);
  header.writeInt16LE(grid.y ?? 0, 38);
  header.writeUInt16LE(grid.width ?? 16, 40);
  header.writeUInt16LE(grid.height ?? 16, 42);

  return Buffer.concat([header, framesBody]);
}
