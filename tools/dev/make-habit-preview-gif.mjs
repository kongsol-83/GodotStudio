#!/usr/bin/env node
// 사용법: node tools/dev/make-habit-preview-gif.mjs <slug> [form_id...]
/**
 * hab_<form_id>.png (768×640, 30컷 아틀라스)를 실제 인게임 6~12프레임 템포(155ms/f) · 동적 접지 그림자 · 도약/스쿼시/반전이
 * 살아있는 무손실 픽셀 애니메이션 GIF89a(5×2 쇼케이스 그리드)로 인코딩한다. (외부 의존성 0개)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { crop, makeImage, parsePalette } from '../lib/pixelgrid.mjs';
import { decodePng } from '../lib/png.mjs';
import { requireProject } from '../lib/project.mjs';

const SLUG = process.argv[2] || '';
if (!SLUG) {
  console.error('사용법: node tools/dev/make-habit-preview-gif.mjs <slug> [form_id...]');
  process.exit(1);
}
const CELL = 128;
const STAGE_W = 168;
const STAGE_H = 168;
const FRAME_DELAY_CS = 15; // 150ms (인게임 145ms 템포와 동일)
const TOTAL_FRAMES = 12;

// 5×7 미니 픽셀 폰트
const FONT = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  'A': ['.#.', '#.#', '###', '#.#', '#.#'],
  'B': ['##.', '#.#', '##.', '#.#', '##.'],
  'C': ['###', '#..', '#..', '#..', '###'],
  'D': ['##.', '#.#', '#.#', '#.#', '##.'],
  'E': ['###', '#..', '##.', '#..', '###'],
  'F': ['###', '#..', '##.', '#..', '#..'],
  'G': ['###', '#..', '#.#', '#.#', '###'],
  'H': ['#.#', '#.#', '###', '#.#', '#.#'],
  'I': ['###', '.#.', '.#.', '.#.', '###'],
  'K': ['#.#', '#.#', '##.', '#.#', '#.#'],
  'L': ['#..', '#..', '#..', '#..', '###'],
  'M': ['#.#', '###', '###', '#.#', '#.#'],
  'N': ['#.#', '###', '###', '###', '#.#'],
  'O': ['###', '#.#', '#.#', '#.#', '###'],
  'P': ['###', '#.#', '###', '#..', '#..'],
  'R': ['##.', '#.#', '##.', '#.#', '#.#'],
  'S': ['###', '#..', '###', '..#', '###'],
  'T': ['###', '.#.', '.#.', '.#.', '.#.'],
  'U': ['#.#', '#.#', '#.#', '#.#', '###'],
  'W': ['#.#', '#.#', '###', '###', '#.#'],
  'Y': ['#.#', '#.#', '.#.', '.#.', '.#.'],
  'Z': ['###', '..#', '.#.', '#..', '###'],
  ' ': ['...', '...', '...', '...', '...'],
};

// 각 버릇별 실제 인게임 12프레임 안무 (atlas [col, row] + dx/dy/flip/squash)
const HABIT_LOOPS = [
  {
    label: 'H03 BARTER',
    frames: [
      { c: 0, r: 0, dx: 6, dy: 0, sq: false },
      { c: 0, r: 0, dx: 10, dy: 0, sq: true },
      { c: 1, r: 0, dx: -2, dy: 0, sq: false },
      { c: 1, r: 0, dx: -2, dy: -2, sq: false },
      { c: 2, r: 0, dx: 0, dy: -12, sq: false },
      { c: 2, r: 0, dx: 0, dy: 0, sq: true },
    ],
  },
  {
    label: 'H04 WAIT',
    frames: [
      { c: 3, r: 0, dx: -2, dy: 0, sq: false },
      { c: 3, r: 0, dx: 2, dy: 0, sq: true },
      { c: 3, r: 0, dx: -2, dy: 0, sq: false },
      { c: 4, r: 0, dx: 8, dy: 0, sq: false },
      { c: 4, r: 0, dx: 10, dy: -2, sq: false },
      { c: 5, r: 0, dx: 0, dy: -14, sq: false },
    ],
  },
  {
    label: 'H09 CORNER',
    frames: [
      { c: 0, r: 1, dx: -4, dy: 0, sq: false },
      { c: 1, r: 1, dx: -10, dy: 0, sq: true },
      { c: 1, r: 1, dx: -10, dy: 0, sq: false },
      { c: 2, r: 1, dx: -6, dy: -3, sq: false },
      { c: 2, r: 1, dx: -6, dy: 0, sq: false },
      { c: 1, r: 1, dx: -10, dy: 0, sq: true },
    ],
  },
  {
    label: 'H11 NUZZLE',
    frames: [
      { c: 3, r: 1, dx: 4, dy: 0, sq: false },
      { c: 3, r: 1, dx: 10, dy: 0, sq: false },
      { c: 4, r: 1, dx: 14, dy: 0, sq: true },
      { c: 4, r: 1, dx: 16, dy: 0, sq: false },
      { c: 5, r: 1, dx: 8, dy: -10, sq: false },
      { c: 5, r: 1, dx: 6, dy: 0, sq: true },
    ],
  },
  {
    label: 'H12 DIZZY',
    frames: [
      { c: 0, r: 2, dx: -8, dy: -4, sq: false },
      { c: 0, r: 2, dx: 8, dy: -4, sq: false, flip: true },
      { c: 1, r: 2, dx: 0, dy: 0, sq: true },
      { c: 2, r: 2, dx: 0, dy: 0, sq: false },
      { c: 2, r: 2, dx: 0, dy: -1, sq: false },
      { c: 1, r: 2, dx: 0, dy: 0, sq: true },
    ],
  },
  {
    label: 'H14 FETCH',
    frames: [
      { c: 3, r: 2, dx: -12, dy: 0, sq: false },
      { c: 3, r: 2, dx: -14, dy: 0, sq: true },
      { c: 4, r: 2, dx: -2, dy: -12, sq: false },
      { c: 4, r: 2, dx: 12, dy: -8, sq: false },
      { c: 5, r: 2, dx: 8, dy: 0, sq: true },
      { c: 5, r: 2, dx: 8, dy: -7, sq: false },
    ],
  },
  {
    label: 'H18 WINK',
    frames: [
      { c: 0, r: 3, dx: 4, dy: 0, sq: false },
      { c: 0, r: 3, dx: 8, dy: 0, sq: false },
      { c: 1, r: 3, dx: 6, dy: 0, sq: false },
      { c: 1, r: 3, dx: 8, dy: 0, sq: true },
      { c: 2, r: 3, dx: 4, dy: -10, sq: false },
      { c: 2, r: 3, dx: 4, dy: 0, sq: true },
    ],
  },
  {
    label: 'H20 RUNWAY',
    frames: [
      { c: 3, r: 3, dx: -10, dy: 0, sq: false },
      { c: 3, r: 3, dx: 2, dy: -3, sq: false },
      { c: 4, r: 3, dx: 8, dy: -2, sq: false },
      { c: 4, r: 3, dx: 10, dy: 0, sq: false },
      { c: 5, r: 3, dx: 0, dy: -14, sq: false },
      { c: 5, r: 3, dx: 0, dy: 0, sq: true },
    ],
  },
  {
    label: 'H24 MIME',
    frames: [
      { c: 0, r: 4, dx: -10, dy: -4, sq: false },
      { c: 0, r: 4, dx: 0, dy: -4, sq: false },
      { c: 1, r: 4, dx: 6, dy: -2, sq: false },
      { c: 1, r: 4, dx: 4, dy: -5, sq: false },
      { c: 2, r: 4, dx: 0, dy: 0, sq: true },
      { c: 2, r: 4, dx: 0, dy: 0, sq: false },
    ],
  },
  {
    label: 'H25 MIMIC',
    frames: [
      { c: 3, r: 4, dx: 0, dy: 0, sq: true },
      { c: 3, r: 4, dx: 4, dy: -6, sq: false },
      { c: 3, r: 4, dx: 0, dy: 0, sq: true },
      { c: 3, r: 4, dx: 2, dy: -4, sq: false },
      { c: 4, r: 4, dx: 4, dy: 0, sq: true },
      { c: 4, r: 4, dx: 8, dy: -4, sq: false },
      { c: 4, r: 4, dx: 4, dy: 0, sq: true },
      { c: 4, r: 4, dx: 8, dy: -8, sq: false },
      { c: 5, r: 4, dx: -6, dy: -10, sq: false },
      { c: 5, r: 4, dx: 0, dy: 0, sq: true },
      { c: 5, r: 4, dx: 6, dy: -10, sq: false, flip: true },
      { c: 5, r: 4, dx: 0, dy: 0, sq: true },
    ],
  },
];

function hexToRgb(hex) {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function buildGifPalette(paletteHex) {
  const colors = [];
  const map = new Map();
  const add = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    if (map.has(key)) return map.get(key);
    const idx = colors.length;
    colors.push([r, g, b]);
    map.set(key, idx);
    return idx;
  };
  // UI 배경·그리드·바닥선·텍스트용 색 + 공식 64색 palette.hex
  add(0x12, 0x11, 0x2a); // 0: outer bg
  add(0x1c, 0x1b, 0x37); // 1: cell bg dark
  add(0x25, 0x23, 0x48); // 2: cell bg alt
  add(0x4d, 0x4b, 0x94); // 3: ground line
  add(0x0d, 0x0c, 0x27); // 4: shadow / outline
  add(0xf5, 0xf3, 0xf0); // 5: white text
  add(0xfd, 0xd6, 0x36); // 6: gold header
  for (const hex of paletteHex) {
    const [r, g, b] = hexToRgb(hex);
    add(r, g, b);
  }
  let sizePow = 2;
  while (sizePow < colors.length) sizePow <<= 1;
  while (colors.length < sizePow) colors.push([0, 0, 0]);
  return { colors, map, bits: Math.round(Math.log2(sizePow)) };
}

function nearestIndex(pal, r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const hit = pal.map.get(key);
  if (hit !== undefined) return hit;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < pal.colors.length; i++) {
    const c = pal.colors[i];
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  pal.map.set(key, best);
  return best;
}

// 표준 GIF89a LZW 인코더 (7-bit / 8-bit 가변 코드폭)
function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();

  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };
  const reset = () => {
    dict = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 12) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
    } else {
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clearCode);
        reset();
      }
      prefix = k;
    }
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  // Sub-blocks (max 255 bytes each)
  const out = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0x00);
  return Buffer.from(out);
}

function encodeGif(width, height, pal, framesIndices, delayCs) {
  const parts = [];
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 'ascii');
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  const gctFlag = 0x80 | ((pal.bits - 1) << 4) | (pal.bits - 1);
  header[10] = gctFlag;
  header[11] = 0;
  header[12] = 0;
  parts.push(header);

  const gct = Buffer.alloc(pal.colors.length * 3);
  for (let i = 0; i < pal.colors.length; i++) {
    gct[i * 3] = pal.colors[i][0];
    gct[i * 3 + 1] = pal.colors[i][1];
    gct[i * 3 + 2] = pal.colors[i][2];
  }
  parts.push(gct);

  // NETSCAPE2.0 무한 루프 확장
  parts.push(Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00]));

  const minCodeSize = Math.max(2, pal.bits);
  for (const idxBuf of framesIndices) {
    const gce = Buffer.alloc(8);
    gce[0] = 0x21; gce[1] = 0xf9; gce[2] = 0x04;
    gce[3] = 0x04; // disposal=1 (do not dispose)
    gce.writeUInt16LE(delayCs, 4);
    gce[6] = 0; gce[7] = 0;
    parts.push(gce);

    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0;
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
    for (let gy = 0; gy < g.length; gy++) {
      for (let gx = 0; gx < g[gy].length; gx++) {
        if (g[gy][gx] !== '#') continue;
        for (let dy = 0; dy < sc; dy++) {
          for (let dx = 0; dx < sc; dx++) {
            const x = cx + gx * sc + dx;
            const y = y0 + gy * sc + dy;
            if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = colorIdx;
          }
        }
      }
    }
    cx += 4 * sc;
  }
}

function drawShadow(buf, w, h, cx, footY, dy, sq, shadowIdx) {
  const scale = sq ? 1.12 : Math.max(0.62, 1.0 + (dy * 0.5) * 0.045);
  const rx = Math.max(12, Math.round(32 * scale));
  const ry = 3;
  for (let oy = -ry; oy <= ry; oy++) {
    for (let ox = -rx; ox <= rx; ox++) {
      if ((ox * ox) / (rx * rx) + (oy * oy) / ((ry + 1) * (ry + 1)) <= 1.0) {
        const x = cx + ox;
        const y = footY + oy;
        if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = shadowIdx;
      }
    }
  }
}

function blitSprite(buf, bw, bh, sprite, pal, dstX, dstY, flip, sq) {
  const sw = sprite.width;
  const sh = sprite.height;
  // 발목 고정 2px 스쿼시
  const ankleY = sh - 18;
  for (let y = 0; y < sh; y++) {
    const sy = sq ? (y > ankleY ? y : y - 2) : y;
    if (sy < 0 || sy >= sh) continue;
    const ty = dstY + y;
    if (ty < 0 || ty >= bh) continue;
    for (let x = 0; x < sw; x++) {
      const sx = flip ? sw - 1 - x : x;
      const so = (sy * sw + sx) * 4;
      if (sprite.data[so + 3] < 128) continue;
      const tx = dstX + x;
      if (tx < 0 || tx >= bw) continue;
      buf[ty * bw + tx] = nearestIndex(pal, sprite.data[so], sprite.data[so + 1], sprite.data[so + 2]);
    }
  }
}

function buildShowcaseGif(p, formId, pal, outPath) {
  const atlasPath = path.join(p.game, 'assets', 'images', `hab_${formId}.png`);
  const atlas = decodePng(readFileSync(atlasPath));
  // 30개 셀 미리 크롭
  const cells = [];
  for (let r = 0; r < 5; r++) {
    cells[r] = [];
    for (let c = 0; c < 6; c++) {
      cells[r][c] = crop(atlas, { x: c * CELL, y: r * CELL, width: CELL, height: CELL });
    }
  }

  const cols = 5, rows = 2;
  const pad = 8, headH = 26;
  const w = cols * STAGE_W + (cols + 1) * pad;
  const h = headH + rows * STAGE_H + (rows + 1) * pad;
  const framesIndices = [];

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const buf = new Uint8Array(w * h);
    buf.fill(0); // outer dark navy
    drawText(buf, w, h, `${formId.replace(/_/g, ' ')}  10 HABITS LIVE`, 10, 8, 2, 6);

    for (let i = 0; i < HABIT_LOOPS.length; i++) {
      const habit = HABIT_LOOPS[i];
      const gx = i % cols;
      const gy = Math.floor(i / cols);
      const x0 = pad + gx * (STAGE_W + pad);
      const y0 = headH + pad + gy * (STAGE_H + pad);
      const bgIdx = ((gx + gy) % 2 === 0) ? 1 : 2;
      for (let y = y0; y < y0 + STAGE_H; y++) {
        buf.fill(bgIdx, y * w + x0, y * w + x0 + STAGE_W);
      }
      // 바닥선
      const footY = y0 + STAGE_H - 12;
      buf.fill(3, footY * w + x0 + 6, footY * w + x0 + STAGE_W - 6);
      // 라벨
      drawText(buf, w, h, habit.label, x0 + 8, y0 + 6, 2, 5);

      const step = habit.frames[f % habit.frames.length];
      const sp = cells[step.r][step.c];
      const baseX = x0 + Math.floor((STAGE_W - CELL) / 2) + (step.dx ?? 0);
      const baseY = footY - CELL + 3 + (step.dy ?? 0);
      drawShadow(buf, w, h, baseX + Math.floor(CELL / 2), footY, step.dy ?? 0, Boolean(step.sq), 4);
      blitSprite(buf, w, h, sp, pal, baseX, baseY, Boolean(step.flip), Boolean(step.sq));
    }
    framesIndices.push(buf);
  }

  mkdirSync(path.dirname(outPath), { recursive: true });
  const gif = encodeGif(w, h, pal, framesIndices, FRAME_DELAY_CS);
  writeFileSync(outPath, gif);
  return { formId, outPath, width: w, height: h, frames: TOTAL_FRAMES, bytes: gif.length };
}

const p = requireProject(SLUG);
const paletteHex = parsePalette(readFileSync(path.join(p.gdd, 'art', 'palette.hex'), 'utf8'));
const pal = buildGifPalette(paletteHex);
const forms = process.argv.slice(2).length ? process.argv.slice(2) : ['evo_01_crow', 't3_oracle'];
const outDir = path.join(p.studio, 'evidence', 'habits');
const results = forms.map((f) => buildShowcaseGif(p, f, pal, path.join(outDir, `pilot_${f}_live.gif`)));
console.log(JSON.stringify(results, null, 2));
