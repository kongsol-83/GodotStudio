#!/usr/bin/env node
// 사용법: node tools/dev/make-all50-habit-gifs.mjs <slug>
/**
 * 전 50종 진화체 × 30컷(= 1,500컷) 누락/빈칸/배경누수 전수 감사 +
 * 50종 전체 × 10종 버릇(= 500개 라이브 애니메이션)을 5개의 10×10 마스터 라이브 GIF(75ms × 24틱, Godot 실기 동일 커브)
 * 및 50개 개별 풀해상도 GIF로 일괄 생성한다.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { parseCsv } from '../lib/csv.mjs';
import { crop, parsePalette } from '../lib/pixelgrid.mjs';
import { decodePng } from '../lib/png.mjs';
import { requireProject } from '../lib/project.mjs';

const SLUG = process.argv[2] || '';
if (!SLUG) {
  console.error('사용법: node tools/dev/make-all50-habit-gifs.mjs <slug>');
  process.exit(1);
}
const CELL = 128;
const TICKS = 24;
const DELAY_CS = 8; // 80ms (~75ms Godot 실기 템포와 동일)

const FONT = {
  '0': ['###', '#.#', '#.#', '#.#', '###'], '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'], '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'], '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'], '9': ['###', '#.#', '###', '..#', '###'],
  'A': ['.#.', '#.#', '###', '#.#', '#.#'], 'B': ['##.', '#.#', '##.', '#.#', '##.'],
  'C': ['###', '#..', '#..', '#..', '###'], 'D': ['##.', '#.#', '#.#', '#.#', '##.'],
  'E': ['###', '#..', '##.', '#..', '###'], 'F': ['###', '#..', '##.', '#..', '#..'],
  'G': ['###', '#..', '#.#', '#.#', '###'], 'H': ['#.#', '#.#', '###', '#.#', '#.#'],
  'I': ['###', '.#.', '.#.', '.#.', '###'], 'K': ['#.#', '#.#', '##.', '#.#', '#.#'],
  'L': ['#..', '#..', '#..', '#..', '###'], 'M': ['#.#', '###', '###', '#.#', '#.#'],
  'N': ['#.#', '###', '###', '###', '#.#'], 'O': ['###', '#.#', '#.#', '#.#', '###'],
  'P': ['###', '#.#', '###', '#..', '#..'], 'R': ['##.', '#.#', '##.', '#.#', '#.#'],
  'S': ['###', '#..', '###', '..#', '###'], 'T': ['###', '.#.', '.#.', '.#.', '.#.'],
  'U': ['#.#', '#.#', '#.#', '#.#', '###'], 'V': ['#.#', '#.#', '#.#', '#.#', '.#.'],
  'W': ['#.#', '#.#', '###', '###', '#.#'], 'Y': ['#.#', '#.#', '.#.', '.#.', '.#.'],
  'Z': ['###', '..#', '.#.', '#..', '###'], '_': ['...', '...', '...', '...', '###'],
  ' ': ['...', '...', '...', '...', '...'],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const arc = (t, h) => -Math.round(Math.sin(clamp(t, 0, 1) * Math.PI) * h);

// 10종 버릇 실기 24틱 보간 커브 (Godot HabitActionFx.choreo_step과 1:1 동일)
const HABIT_CURVES = [
  {
    code: 'H03',
    sample(t) {
      if (t < 0.36) { const u = t / 0.36; return { c: 0, r: 0, dx: 6 + Math.sin(u * Math.PI) * 3, dy: 0, sq: u < 0.2 }; }
      if (t < 0.64) { const u = (t - 0.36) / 0.28; return { c: 1, r: 0, dx: lerp(6, -2, easeInOut(u)), dy: arc(Math.max(0, (u - 0.4) / 0.6), 4), sq: u > 0.85 }; }
      const u = (t - 0.64) / 0.36;
      return { c: 2, r: 0, dx: 0, dy: arc(Math.min(1, u * 1.25), 14), sq: u > 0.8 };
    },
  },
  {
    code: 'H04',
    sample(t) {
      if (t < 0.34) { const u = t / 0.34; return { c: 3, r: 0, dx: Math.round(Math.sin(u * Math.PI * 8) * 2.2), dy: 0, sq: u > 0.72 }; }
      if (t < 0.68) { const u = (t - 0.34) / 0.34; return { c: 4, r: 0, dx: lerp(0, 10, easeOut(Math.min(1, u * 1.6))), dy: 0, sq: false }; }
      const u = (t - 0.68) / 0.32;
      return { c: 5, r: 0, dx: 0, dy: arc(Math.min(1, u * 1.2), 16), sq: u > 0.82 };
    },
  },
  {
    code: 'H09',
    sample(t) {
      if (t < 0.22) { const u = t / 0.22; return { c: 0, r: 1, dx: lerp(6, -10, easeInOut(u)), dy: arc((u * 2) % 1, 3), sq: false }; }
      if (t < 0.54) { const u = (t - 0.22) / 0.32; return { c: 1, r: 1, dx: -10, dy: 0, sq: u < 0.2 || (u > 0.45 && u < 0.68) }; }
      if (t < 0.84) { const u = (t - 0.54) / 0.30; return { c: 2, r: 1, dx: lerp(-10, -5, easeOut(Math.min(1, u * 3))), dy: u < 0.2 ? arc(u / 0.2, 4) : 0, sq: false }; }
      const u = (t - 0.84) / 0.16;
      return { c: 1, r: 1, dx: lerp(-5, -10, easeOut(u)), dy: arc(u, 3), sq: u > 0.5 };
    },
  },
  {
    code: 'H11',
    sample(t) {
      if (t < 0.28) { const u = t / 0.28; return { c: 3, r: 1, dx: lerp(0, 10, easeInOut(u)), dy: 0, sq: u > 0.72 }; }
      if (t < 0.68) { const u = (t - 0.28) / 0.40; const rub = Math.sin(u * Math.PI * 4) * 2.5; return { c: 4, r: 1, dx: 11 + rub, dy: 0, sq: rub > 0.5 }; }
      const u = (t - 0.68) / 0.32;
      return { c: 5, r: 1, dx: lerp(10, 2, easeOut(u)), dy: arc(Math.min(1, u * 1.3), 11), sq: u > 0.78 };
    },
  },
  {
    code: 'H12',
    sample(t) {
      if (t < 0.34) { const u = t / 0.34; const s = Math.sin(u * Math.PI * 2); return { c: 0, r: 2, dx: s * 10, dy: -Math.abs(s) * 4, flip: s > 0.15, sq: false }; }
      if (t < 0.56) { const u = (t - 0.34) / 0.22; return { c: 1, r: 2, dx: 0, dy: 0, sq: u < 0.32 }; }
      if (t < 0.86) { const u = (t - 0.56) / 0.30; return { c: 2, r: 2, dx: 0, dy: Math.sin(u * Math.PI * 2) < -0.5 ? -1 : 0, sq: false }; }
      return { c: 1, r: 2, dx: 0, dy: 0, sq: true };
    },
  },
  {
    code: 'H14',
    sample(t) {
      if (t < 0.24) { const u = t / 0.24; return { c: 3, r: 2, dx: lerp(-4, -12, easeInOut(u)), dy: 0, sq: u > 0.45 }; }
      if (t < 0.58) { const u = (t - 0.24) / 0.34; return { c: 4, r: 2, dx: lerp(-12, 12, easeOut(u)), dy: arc(u, 14), sq: false }; }
      const u = (t - 0.58) / 0.42;
      return { c: 5, r: 2, dx: 8, dy: u > 0.25 && u < 0.78 ? arc((u - 0.25) / 0.53, 8) : 0, sq: u < 0.22 || u > 0.80 };
    },
  },
  {
    code: 'H18',
    sample(t) {
      if (t < 0.34) { const u = t / 0.34; return { c: 0, r: 3, dx: lerp(0, 8, easeOut(Math.min(1, u * 2.2))), dy: 0, sq: false }; }
      if (t < 0.64) { const u = (t - 0.34) / 0.30; return { c: 1, r: 3, dx: lerp(8, 5, easeInOut(u)), dy: arc(u, 2), sq: u > 0.82 }; }
      const u = (t - 0.64) / 0.36;
      return { c: 2, r: 3, dx: lerp(5, 2, u), dy: arc(Math.min(1, u * 1.3), 12), sq: u > 0.78 };
    },
  },
  {
    code: 'H20',
    sample(t) {
      if (t < 0.30) { const u = t / 0.30; return { c: 3, r: 3, dx: lerp(-10, 6, easeInOut(u)), dy: arc((u * 2) % 1, 4), sq: false }; }
      if (t < 0.62) { const u = (t - 0.30) / 0.32; return { c: 4, r: 3, dx: lerp(6, 9, easeOut(Math.min(1, u * 2))), dy: u < 0.2 ? arc(u / 0.2, 5) : 0, sq: u > 0.82 }; }
      const u = (t - 0.62) / 0.38;
      return { c: 5, r: 3, dx: lerp(9, 0, easeOut(u)), dy: arc(Math.min(1, u * 1.25), 15), sq: u > 0.80 };
    },
  },
  {
    code: 'H24',
    sample(t) {
      if (t < 0.32) { const u = t / 0.32; return { c: 0, r: 4, dx: lerp(-10, 2, easeInOut(u)), dy: -3 + arc((u * 2) % 1, 4), sq: false }; }
      if (t < 0.66) { const u = (t - 0.32) / 0.34; const s = Math.sin(u * Math.PI * 5) * 2.5; return { c: 1, r: 4, dx: 4 + s, dy: -Math.abs(Math.sin(u * Math.PI * 3)) * 5, sq: false }; }
      const u = (t - 0.66) / 0.34;
      return { c: 2, r: 4, dx: lerp(4, 0, easeOut(Math.min(1, u * 1.8))), dy: 0, sq: u > 0.14 && u < 0.50 };
    },
  },
  {
    code: 'H25',
    sample(t) {
      if (t < 0.34) { const u = t / 0.34; const p = Math.sin(u * Math.PI * 3); return { c: 3, r: 4, dx: p * 3, dy: p > 0 ? -Math.round(p * 4) : 0, sq: p < -0.3 }; }
      if (t < 0.67) { const u = (t - 0.34) / 0.33; const tp = Math.sin(u * Math.PI * 8); return { c: 4, r: 4, dx: 4 + (tp > 0 ? 2 : 0), dy: tp > 0 ? -3 : 0, sq: tp <= 0 }; }
      const u = (t - 0.67) / 0.33;
      const hp = Math.sin(u * Math.PI * 2);
      return { c: 5, r: 4, dx: hp * 8, dy: -Math.abs(hp) * 10, flip: u >= 0.5, sq: false };
    },
  },
];

function hexToRgb(hex) { const n = parseInt(hex, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

function buildGifPalette(paletteHex) {
  const colors = [], map = new Map();
  const add = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    if (map.has(key)) return map.get(key);
    const idx = colors.length; colors.push([r, g, b]); map.set(key, idx); return idx;
  };
  add(0x12, 0x11, 0x2a); // 0 outer
  add(0x1c, 0x1b, 0x37); // 1 cell dark
  add(0x25, 0x23, 0x48); // 2 cell alt
  add(0x4d, 0x4b, 0x94); // 3 ground
  add(0x0d, 0x0c, 0x27); // 4 shadow
  add(0xf5, 0xf3, 0xf0); // 5 white
  add(0xfd, 0xd6, 0x36); // 6 gold
  add(0x47, 0xf4, 0xe9); // 7 cyan
  for (const hex of paletteHex) add(...hexToRgb(hex));
  let sizePow = 2; while (sizePow < colors.length) sizePow <<= 1;
  while (colors.length < sizePow) colors.push([0, 0, 0]);
  return { colors, map, bits: Math.round(Math.log2(sizePow)) };
}

function nearestIndex(pal, r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const hit = pal.map.get(key); if (hit !== undefined) return hit;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < pal.colors.length; i++) {
    const c = pal.colors[i];
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  pal.map.set(key, best);
  return best;
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize, eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1, nextCode = eoiCode + 1, dict = new Map();
  const bytes = []; let bitBuf = 0, bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount; bitCount += codeSize;
    while (bitCount >= 8) { bytes.push(bitBuf & 0xff); bitBuf >>= 8; bitCount -= 8; }
  };
  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 12) | k, hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; }
    else {
      emit(prefix);
      if (nextCode < 4096) { dict.set(key, nextCode++); if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++; }
      else { emit(clearCode); dict = new Map(); codeSize = minCodeSize + 1; nextCode = eoiCode + 1; }
      prefix = k;
    }
  }
  emit(prefix); emit(eoiCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);
  const out = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) { const ch = bytes.slice(i, i + 255); out.push(ch.length, ...ch); }
  out.push(0x00);
  return Buffer.from(out);
}

function encodeGif(width, height, pal, framesIndices, delayCs) {
  const parts = [];
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 'ascii'); header.writeUInt16LE(width, 6); header.writeUInt16LE(height, 8);
  header[10] = 0x80 | ((pal.bits - 1) << 4) | (pal.bits - 1);
  parts.push(header);
  const gct = Buffer.alloc(pal.colors.length * 3);
  for (let i = 0; i < pal.colors.length; i++) { gct[i * 3] = pal.colors[i][0]; gct[i * 3 + 1] = pal.colors[i][1]; gct[i * 3 + 2] = pal.colors[i][2]; }
  parts.push(gct);
  parts.push(Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00]));
  const minCodeSize = Math.max(2, pal.bits);
  for (const idxBuf of framesIndices) {
    const gce = Buffer.alloc(8); gce[0] = 0x21; gce[1] = 0xf9; gce[2] = 0x04; gce[3] = 0x04; gce.writeUInt16LE(delayCs, 4);
    parts.push(gce);
    const desc = Buffer.alloc(10); desc[0] = 0x2c; desc.writeUInt16LE(width, 5); desc.writeUInt16LE(height, 7);
    parts.push(desc);
    parts.push(lzwEncode(idxBuf, minCodeSize));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function drawText(buf, w, h, text, x0, y0, sc, colorIdx) {
  let cx = x0;
  for (const ch of text.toUpperCase()) {
    const g = FONT[ch] ?? FONT[' '];
    for (let gy = 0; gy < g.length; gy++) for (let gx = 0; gx < g[gy].length; gx++) {
      if (g[gy][gx] !== '#') continue;
      for (let dy = 0; dy < sc; dy++) for (let dx = 0; dx < sc; dx++) {
        const x = cx + gx * sc + dx, y = y0 + gy * sc + dy;
        if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = colorIdx;
      }
    }
    cx += 4 * sc;
  }
}

// 128px 스프라이트를 0.5x(64px) 또는 1x(128px)로 선명히 인덱싱 블릿
function blitScaled(buf, bw, bh, sprite, pal, dstX, dstY, targetSize, flip, sq, clipX0, clipX1) {
  const sw = sprite.width, sh = sprite.height;
  const ankleT = targetSize - Math.round(targetSize * 0.14);
  for (let ty = 0; ty < targetSize; ty++) {
    const sampleTy = sq ? (ty > ankleT ? ty : ty - 1) : ty;
    if (sampleTy < 0 || sampleTy >= targetSize) continue;
    const py = dstY + ty;
    if (py < 0 || py >= bh) continue;
    const sy = Math.min(sh - 1, Math.floor((sampleTy * sh) / targetSize));
    for (let tx = 0; tx < targetSize; tx++) {
      const px = dstX + tx;
      if (px < clipX0 || px >= clipX1 || px < 0 || px >= bw) continue;
      const sxRaw = Math.min(sw - 1, Math.floor((tx * sw) / targetSize));
      const sx = flip ? sw - 1 - sxRaw : sxRaw;
      const so = (sy * sw + sx) * 4;
      if (sprite.data[so + 3] < 128) continue;
      buf[py * bw + px] = nearestIndex(pal, sprite.data[so], sprite.data[so + 1], sprite.data[so + 2]);
    }
  }
}

function drawShadow(buf, w, h, cx, footY, rxBase, dy, sq, shadowIdx) {
  const scale = sq ? 1.12 : Math.max(0.62, 1.0 + dy * 0.025);
  const rx = Math.max(6, Math.round(rxBase * scale));
  const ry = Math.max(1, Math.round(rxBase * 0.10));
  for (let oy = -ry; oy <= ry; oy++) for (let ox = -rx; ox <= rx; ox++) {
    if ((ox * ox) / (rx * rx) + (oy * oy) / ((ry + 1) * (ry + 1)) <= 1.0) {
      const x = cx + ox, y = footY + oy;
      if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = shadowIdx;
    }
  }
}

function main() {
  const p = requireProject(SLUG);
  const rows = parseCsv(readFileSync(path.join(p.data, 'evolutions.csv'), 'utf8'));
  const forms = rows.slice(1).map((r) => r[0].trim()).filter(Boolean);
  const pal = buildGifPalette(parsePalette(readFileSync(path.join(p.gdd, 'art', 'palette.hex'), 'utf8')));

  // 1) 전 50종 × 30컷 = 1,500컷 전수 무결성 감사
  const atlases = new Map();
  let totalPanels = 0, emptyPanels = 0, semiAlphaPx = 0, cornerOpaquePanels = 0;
  const issues = [];
  for (const formId of forms) {
    const fp = path.join(p.game, 'assets', 'images', `hab_${formId}.png`);
    if (!existsSync(fp)) { issues.push(`${formId}: missing atlas`); continue; }
    const img = decodePng(readFileSync(fp));
    if (img.width !== 768 || img.height !== 640) issues.push(`${formId}: bad size ${img.width}x${img.height}`);
    for (let i = 3; i < img.data.length; i += 4) if (img.data[i] > 0 && img.data[i] < 255) semiAlphaPx++;
    const cells = [];
    for (let r = 0; r < 5; r++) {
      cells[r] = [];
      for (let c = 0; c < 6; c++) {
        totalPanels++;
        const sp = crop(img, { x: c * CELL, y: r * CELL, width: CELL, height: CELL });
        let op = 0;
        for (let i = 3; i < sp.data.length; i += 4) if (sp.data[i] >= 128) op++;
        if (op < 900) { emptyPanels++; issues.push(`${formId}[${c},${r}] low opaque ${op}`); }
        // 4모서리(0,0),(127,0),(0,127),(127,127)가 전부 불투명이면 배경 누수 의심
        const c4 = [0, 127, 127 * 128, 128 * 128 - 1].filter((k) => sp.data[k * 4 + 3] >= 128).length;
        if (c4 >= 3) { cornerOpaquePanels++; issues.push(`${formId}[${c},${r}] opaque corners=${c4}`); }
        cells[r][c] = sp;
      }
    }
    atlases.set(formId, cells);
  }

  const outDir = path.join(p.studio, 'evidence', 'habits', 'all50');
  mkdirSync(outDir, { recursive: true });

  // 2) 50종을 10종씩 5개 마스터 그룹 라이브 GIF로 생성 (각 GIF = 10캐릭터 × 10버릇 = 100개 라이브 애니메이션 동시 재생!)
  const groupFiles = [];
  const labelW = 104, cellW = 84, cellH = 84, spSize = 64, headH = 22, pad = 2;
  const gw = labelW + 10 * (cellW + pad) + pad;
  const gh = headH + 10 * (cellH + pad) + pad;

  for (let g = 0; g < 5; g++) {
    const sliceForms = forms.slice(g * 10, g * 10 + 10);
    const framesIndices = [];
    for (let f = 0; f < TICKS; f++) {
      const t = f / TICKS;
      const buf = new Uint8Array(gw * gh);
      buf.fill(0);
      drawText(buf, gw, gh, `GRP ${g + 1}/5`, 6, 6, 2, 6);
      for (let hIdx = 0; hIdx < 10; hIdx++) {
        const hx = labelW + hIdx * (cellW + pad) + 28;
        drawText(buf, gw, gh, HABIT_CURVES[hIdx].code, hx, 6, 2, 7);
      }
      for (let rIdx = 0; rIdx < sliceForms.length; rIdx++) {
        const fid = sliceForms[rIdx];
        const cells = atlases.get(fid);
        const y0 = headH + rIdx * (cellH + pad);
        const shortName = fid.replace(/^evo_0/, 'E').replace(/^t([123])_/, 'T$1 ').slice(0, 12);
        drawText(buf, gw, gh, shortName, 4, y0 + 36, 2, 5);
        for (let hIdx = 0; hIdx < 10; hIdx++) {
          const x0 = labelW + hIdx * (cellW + pad);
          const bg = ((rIdx + hIdx) % 2 === 0) ? 1 : 2;
          for (let y = y0; y < y0 + cellH; y++) buf.fill(bg, y * gw + x0, y * gw + x0 + cellW);
          const footY = y0 + cellH - 6;
          buf.fill(3, footY * gw + x0 + 4, footY * gw + x0 + cellW - 4);
          const st = HABIT_CURVES[hIdx].sample(t);
          const sp = cells[st.r][st.c];
          const dx = Math.round((st.dx ?? 0) * 0.5);
          const dy = Math.round((st.dy ?? 0) * 0.5);
          const bx = x0 + Math.floor((cellW - spSize) / 2) + dx;
          const by = footY - spSize + 2 + dy;
          drawShadow(buf, gw, gh, bx + Math.floor(spSize / 2), footY, 16, dy, Boolean(st.sq), 4);
          blitScaled(buf, gw, gh, sp, pal, bx, by, spSize, Boolean(st.flip), Boolean(st.sq), x0 + 1, x0 + cellW - 1);
        }
      }
      framesIndices.push(buf);
    }
    const name = `all50_group_${g + 1}.gif`;
    const outPath = path.join(outDir, name);
    const gif = encodeGif(gw, gh, pal, framesIndices, DELAY_CS);
    writeFileSync(outPath, gif);
    groupFiles.push({ group: g + 1, file: name, forms: sliceForms, width: gw, height: gh, bytes: gif.length });
  }

  // 3) 50개 진화체 각각 풀해상도(128px 네이티브, 5×2 = 10버릇 동시 라이브) 개별 GIF도 전량 저장!
  const iw = 5 * 148 + 6 * 6;
  const ih = 22 + 2 * 150 + 3 * 6;
  let indivCount = 0;
  for (const fid of forms) {
    const cells = atlases.get(fid);
    const framesIndices = [];
    for (let f = 0; f < TICKS; f++) {
      const t = f / TICKS;
      const buf = new Uint8Array(iw * ih);
      buf.fill(0);
      drawText(buf, iw, ih, `${fid.replace(/_/g, ' ')}  10 HABITS`, 8, 6, 2, 6);
      for (let hIdx = 0; hIdx < 10; hIdx++) {
        const gx = hIdx % 5, gy = Math.floor(hIdx / 5);
        const x0 = 6 + gx * 154, y0 = 28 + gy * 156;
        const bg = ((gx + gy) % 2 === 0) ? 1 : 2;
        for (let y = y0; y < y0 + 150; y++) buf.fill(bg, y * iw + x0, y * iw + x0 + 148);
        const footY = y0 + 140;
        buf.fill(3, footY * iw + x0 + 6, footY * iw + x0 + 142);
        drawText(buf, iw, ih, HABIT_CURVES[hIdx].code, x0 + 6, y0 + 4, 2, 7);
        const st = HABIT_CURVES[hIdx].sample(t);
        const sp = cells[st.r][st.c];
        const dx = Math.round(st.dx ?? 0), dy = Math.round(st.dy ?? 0);
        const bx = x0 + 10 + dx;
        const by = footY - CELL + 3 + dy;
        drawShadow(buf, iw, ih, bx + 64, footY, 30, dy, Boolean(st.sq), 4);
        blitScaled(buf, iw, ih, sp, pal, bx, by, CELL, Boolean(st.flip), Boolean(st.sq), x0 + 2, x0 + 146);
      }
      framesIndices.push(buf);
    }
    writeFileSync(path.join(outDir, `${fid}_live.gif`), encodeGif(iw, ih, pal, framesIndices, DELAY_CS));
    indivCount++;
  }

  console.log(JSON.stringify({
    audit: {
      formsExpected: forms.length,
      formsFound: atlases.size,
      totalPanels,
      emptyPanels,
      semiAlphaPx,
      cornerOpaquePanels,
      issues,
    },
    groupMasterGifs: groupFiles,
    individualFormGifs: indivCount,
  }, null, 2));
}

main();
