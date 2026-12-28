// 사용법: node tools/dev/bake-tray-threejs.mjs <slug> [--only <id1,id2>] [--preview <outPngPath>]
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { fail } from '../lib/cli.mjs';
import { fromRoot } from '../lib/env.mjs';
import { ensureDir, requireProject } from '../lib/project.mjs';

const FRAME_W = 256;
const FRAME_H = 160;
const FRAMES = 6;
const ROWS = 2;
const SHEET_W = FRAME_W * FRAMES; // 1536
const SHEET_H = FRAME_H * ROWS;   // 320
const SAFE = { x0: 76, x1: 180, y0: 40, y1: 148 };

const MBTIS = [
  'intj', 'intp', 'entj', 'entp',
  'infj', 'infp', 'enfp', 'enfj',
  'istj', 'isfj', 'estj', 'esfj',
  'istp', 'isfp', 'estp', 'esfp',
];
const STAGES = [1, 2, 3];

const DEFAULT_PALETTE = [
  '0d0c27', '1c1b37', '242251', '2c2749', '3a2d55', '4e3e72', '634471',
  '361d33', '4c253e', '793c4a', 'a75747', '771e5a', 'aa256d', 'f55ba6', 'fdc7d8',
  '0b666c', '0c8a82', '1fb3a8', '47f4e9', 'aefbf3', 'c08848', 'a070e0', 'cdacfa',
  'f3a70c', 'fdd636', '87869a', 'b9b8c6', 'f5f3f0', 'f777bb', 'd63b3d',
  'edaa78', 'd86b38', 'a34437', 'dd696b', 'f9d7a9', '3a3874', '4d4b94', '6772b6',
  'fde6c8', 'f2bc94', 'd68e6b', 'ba9a82', '91705e', '24171c', '3d2624', '57382e',
  '734b36', '96643c', 'b88240', '7b5e2e', '591928', '8c2338', 'bd364a',
  '1d1e28', '343642', '50525e', '6c7182', '22344d', '395578',
  '184a3d', '2b785c', '52b88a', 'f08cb4', '62c4e8',
];

function parseCli(argv) {
  let slug = '';
  let only = null;
  let preview = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only' && i + 1 < argv.length) {
      only = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    } else if (a === '--preview' && i + 1 < argv.length) {
      preview = argv[++i];
    } else if (!a.startsWith('--') && !slug) {
      slug = a;
    }
  }
  if (!slug) {
    fail('사용법: node tools/dev/bake-tray-threejs.mjs <slug> [--only <id1,id2>] [--preview <outPngPath>]');
  }
  return { slug, only, preview };
}

function hexToRgb(hex) {
  const h = hex.replace(/^#/, '').trim();
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function loadPalette(proj) {
  const palPath = path.join(proj.gdd, 'art', 'palette.hex');
  let hexes = DEFAULT_PALETTE;
  if (fs.existsSync(palPath)) {
    const lines = fs.readFileSync(palPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^[0-9a-fA-F]{6}$/.test(l));
    if (lines.length >= 16) hexes = lines;
  }
  return hexes.map(hexToRgb);
}

async function ensureThreeJs() {
  const dir = fromRoot('.cache', 'three');
  const file = path.join(dir, 'three.module.min.js');
  if (fs.existsSync(file) && fs.statSync(file).size > 100000) return file;
  ensureDir(dir);
  const urls = [
    'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js',
    'https://unpkg.com/three@0.170.0/build/three.module.min.js',
  ];
  let lastErr = null;
  for (const url of urls) {
    try {
      console.log(`[three] downloading ${url} ...`);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100000) throw new Error(`unexpectedly small bundle: ${buf.length}`);
      fs.writeFileSync(file, buf);
      console.log(`[three] cached ${file} (${buf.length} bytes)`);
      return file;
    } catch (e) {
      lastErr = e;
    }
  }
  fail(`Three.js 다운로드 실패: ${lastErr?.message ?? 'unknown'}`);
}

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  fail('Headless Edge/Chrome 실행 파일을 찾을 수 없습니다.');
}

// Minimal pure-Node PNG decoder (supports 8-bit RGBA / RGB, filter types 0-4)
function decodePng(buf) {
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rowIn + x];
      const a = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const b = y > 0 ? recon[rowOut - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[rowOut - stride + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = (v + a) & 0xff;
      else if (filter === 2) out = (v + b) & 0xff;
      else if (filter === 3) out = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (v + paeth(a, b, c)) & 0xff;
      recon[rowOut + x] = out;
    }
  }
  if (colorType === 6) return { width, height, data: recon };
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

// Minimal pure-Node PNG encoder (8-bit RGBA)
function encodePng(width, height, rgba) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function auditSheet(id, pngBuf) {
  const { width, height, data } = decodePng(pngBuf);
  const errors = [];
  if (width !== SHEET_W || height !== SHEET_H) {
    errors.push(`size ${width}x${height} !== ${SHEET_W}x${SHEET_H}`);
    return { id, ok: false, errors, hash: '' };
  }
  let semiAlpha = 0;
  let safeZoneHits = 0;
  const rowOpaque = [0, 0];
  const rowHashes = [new Set(), new Set()];
  const combinedHashes = new Set();

  for (let f = 0; f < FRAMES; f++) {
    const comb = crypto.createHash('sha256');
    for (let r = 0; r < ROWS; r++) {
      const h = crypto.createHash('sha256');
      for (let ly = 0; ly < FRAME_H; ly++) {
        const y = r * FRAME_H + ly;
        const rowStart = (y * SHEET_W + f * FRAME_W) * 4;
        const slice = data.subarray(rowStart, rowStart + FRAME_W * 4);
        h.update(slice);
        comb.update(slice);
        for (let lx = 0; lx < FRAME_W; lx++) {
          const a = slice[lx * 4 + 3];
          if (a !== 0 && a !== 255) semiAlpha++;
          if (a === 255) {
            rowOpaque[r]++;
            if (r === 1 && lx >= SAFE.x0 && lx <= SAFE.x1 && ly >= SAFE.y0 && ly <= SAFE.y1) {
              safeZoneHits++;
            }
          }
        }
      }
      rowHashes[r].add(h.digest('hex'));
    }
    combinedHashes.add(comb.digest('hex'));
  }

  if (semiAlpha > 0) errors.push(`semiAlpha=${semiAlpha}`);
  if (safeZoneHits > 0) errors.push(`safeZoneHits=${safeZoneHits}`);
  if (rowOpaque[0] === 0) errors.push('row0 blank');
  if (rowOpaque[1] === 0) errors.push('row1 blank');
  if (rowHashes[0].size < 4) errors.push(`row0 distinct=${rowHashes[0].size}<4`);
  if (rowHashes[1].size < 4) errors.push(`row1 distinct=${rowHashes[1].size}<4`);
  if (combinedHashes.size < FRAMES) errors.push(`combined distinct=${combinedHashes.size}<${FRAMES}`);

  const sheetHash = crypto.createHash('sha256').update(data).digest('hex');
  return {
    id,
    ok: errors.length === 0,
    errors,
    hash: sheetHash,
    rowOpaque,
    distinct: [rowHashes[0].size, rowHashes[1].size, combinedHashes.size],
  };
}

function buildPreviewPng(imgDir, outPath) {
  const sampleIds = [
    'tray_act_intj_s1',
    'tray_act_intp_s2',
    'tray_act_enfp_s1',
    'tray_act_enfp_s2',
    'tray_act_estj_s1',
    'tray_act_esfp_s1',
  ];
  const pad = 10;
  const cols = 4; // 4 frames shown per sheet (f = 0, 2, 3, 5)
  const sampleFrames = [0, 2, 3, 5];
  const bgVariants = [
    { name: 'dark', rgb: [0x18, 0x16, 0x2c], box: [0x3a, 0x38, 0x74] },
    { name: 'light', rgb: [0xe8, 0xec, 0xf4], box: [0x67, 0x72, 0xb6] },
  ];
  const halfW = pad + cols * (FRAME_W + pad);
  const totalW = halfW * 2;
  const totalH = pad + sampleIds.length * (FRAME_H + pad);
  const out = Buffer.alloc(totalW * totalH * 4);

  // Fill dark left half, light right half
  for (let y = 0; y < totalH; y++) {
    for (let x = 0; x < totalW; x++) {
      const bg = x < halfW ? bgVariants[0].rgb : bgVariants[1].rgb;
      const i = (y * totalW + x) * 4;
      out[i] = bg[0];
      out[i + 1] = bg[1];
      out[i + 2] = bg[2];
      out[i + 3] = 255;
    }
  }

  const blitPixel = (dx, dy, r, g, b, a) => {
    if (dx < 0 || dx >= totalW || dy < 0 || dy >= totalH || a === 0) return;
    const i = (dy * totalW + dx) * 4;
    if (a === 255) {
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 255;
    } else {
      const t = a / 255;
      out[i] = Math.round(out[i] * (1 - t) + r * t);
      out[i + 1] = Math.round(out[i + 1] * (1 - t) + g * t);
      out[i + 2] = Math.round(out[i + 2] * (1 - t) + b * t);
    }
  };

  for (let sIdx = 0; sIdx < sampleIds.length; sIdx++) {
    const id = sampleIds[sIdx];
    const file = path.join(imgDir, `${id}.png`);
    if (!fs.existsSync(file)) continue;
    const sheet = decodePng(fs.readFileSync(file));
    const baseY = pad + sIdx * (FRAME_H + pad);

    for (let v = 0; v < 2; v++) {
      const offsetX = v * halfW;
      const boxRgb = bgVariants[v].box;
      for (let c = 0; c < cols; c++) {
        const f = sampleFrames[c];
        const baseX = offsetX + pad + c * (FRAME_W + pad);
        // 1. Row 0 (Back layer)
        for (let ly = 0; ly < FRAME_H; ly++) {
          for (let lx = 0; lx < FRAME_W; lx++) {
            const si = (ly * SHEET_W + f * FRAME_W + lx) * 4;
            blitPixel(baseX + lx, baseY + ly, sheet.data[si], sheet.data[si + 1], sheet.data[si + 2], sheet.data[si + 3]);
          }
        }
        // 2. Subtle translucent central 128x128 character stand-in silhouette (so safe-zone framing is crystal clear)
        for (let ly = 44; ly <= 144; ly++) {
          for (let lx = 80; lx <= 176; lx++) {
            const border = lx === 80 || lx === 176 || ly === 44 || ly === 144;
            if (border) {
              blitPixel(baseX + lx, baseY + ly, boxRgb[0], boxRgb[1], boxRgb[2], 140);
            } else {
              // Soft crow silhouette oval
              const nx = (lx - 128) / 34;
              const ny = (ly - 98) / 38;
              if (nx * nx + ny * ny <= 1.0) {
                blitPixel(baseX + lx, baseY + ly, boxRgb[0], boxRgb[1], boxRgb[2], 80);
              }
            }
          }
        }
        // 3. Row 1 (Front layer)
        for (let ly = 0; ly < FRAME_H; ly++) {
          for (let lx = 0; lx < FRAME_W; lx++) {
            const si = ((FRAME_H + ly) * SHEET_W + f * FRAME_W + lx) * 4;
            blitPixel(baseX + lx, baseY + ly, sheet.data[si], sheet.data[si + 1], sheet.data[si + 2], sheet.data[si + 3]);
          }
        }
      }
    }
  }

  ensureDir(path.dirname(outPath));
  fs.writeFileSync(outPath, encodePng(totalW, totalH, out));
}

function buildBakerHtml() {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Three.js 3D Pixel Baker</title></head>
<body style="margin:0;background:#111;color:#eee;font-family:monospace">
<pre id="status">Booting Three.js WebGL2 Baker...</pre>
<script type="module">
import * as THREE from '/three.module.min.js';

const logEl = document.getElementById('status');
async function rlog(msg) {
  logEl.textContent = msg;
  try { await fetch('/log', { method: 'POST', body: String(msg) }); } catch {}
}

window.onerror = (m, s, l) => { rlog('WINDOW ERROR: ' + m + ' @ ' + l); };

const cfg = await (await fetch('/config.json')).json();
const palData = await (await fetch('/palette.json')).json();
const PALETTE = palData.palette; // [[r,g,b], ...]
const OUTLINE = palData.outline; // [r,g,b]
const FILL_PALETTE = PALETTE.slice(1); // exclude #0d0c27 from fills

const W = cfg.width;
const H = cfg.height;
const FRAMES = cfg.frames;
const SAFE = cfg.safeZone;

// 4-band crisp toon gradient texture
const gradData = new Uint8Array([
  55, 55, 55, 255,
  125, 125, 125, 255,
  200, 200, 200, 255,
  255, 255, 255, 255,
]);
const gradientMap = new THREE.DataTexture(gradData, 4, 1, THREE.RGBAFormat);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.generateMipmaps = false;
gradientMap.needsUpdate = true;

// Color helpers matching project palette
const C = {
  DARK: 0x1c1b37, NAVY: 0x242251, INDIGO: 0x3a2d55, PLUM: 0x4e3e72,
  WOOD_D: 0x3d2624, WOOD: 0x734b36, WOOD_L: 0x96643c, BRASS: 0xb88240, BRASS_D: 0x7b5e2e,
  PINK_D: 0xaa256d, PINK: 0xf55ba6, PINK_L: 0xfdc7d8, ROSE: 0xf777bb, BLUSH: 0xf08cb4,
  CYAN_D: 0x0c8a82, CYAN_M: 0x1fb3a8, CYAN: 0x47f4e9, CYAN_L: 0xaefbf3, SKY: 0x62c4e8,
  AMBER: 0xc08848, PURPLE: 0xa070e0, LAVENDER: 0xcdacfa,
  GOLD_D: 0xf3a70c, GOLD: 0xfdd636, SILVER_D: 0x87869a, SILVER: 0xb9b8c6, WHITE: 0xf5f3f0,
  RED: 0xd63b3d, CRIMSON: 0x8c2338, RUBY: 0xbd364a,
  PEACH: 0xedaa78, ORANGE: 0xd86b38, CREAM: 0xf9d7a9,
  STEEL_D: 0x343642, STEEL: 0x50525e, STEEL_L: 0x6c7182, BLUE_D: 0x22344d, BLUE: 0x395578,
  EMERALD_D: 0x184a3d, EMERALD: 0x2b785c, EMERALD_L: 0x52b88a,
};

function mat(hex, emissiveHex = 0x000000, emissiveIntensity = 0.0) {
  return new THREE.MeshToonMaterial({
    color: hex,
    gradientMap,
    emissive: emissiveHex,
    emissiveIntensity,
    side: THREE.DoubleSide,
  });
}

function glow(hex, intensity = 0.45) {
  return mat(hex, hex, intensity);
}

// Reusable 3D shape builders
function makeHeartGeo(scale = 1, depth = 4) {
  const s = new THREE.Shape();
  s.moveTo(0, -6 * scale);
  s.bezierCurveTo(10 * scale, 1 * scale, 10 * scale, 10 * scale, 0, 5 * scale);
  s.bezierCurveTo(-10 * scale, 10 * scale, -10 * scale, 1 * scale, 0, -6 * scale);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1.5, bevelSize: 1.2, bevelSegments: 2 });
  g.center();
  return g;
}

function makeStarGeo(outerR = 10, innerR = 4.5, points = 4, depth = 3) {
  const s = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1, bevelSize: 0.8, bevelSegments: 1 });
  g.center();
  return g;
}

function makeGearGeo(outerR = 26, innerR = 19, holeR = 7, teeth = 10, depth = 6) {
  const s = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.32;
    const a3 = a0 + step * 0.68;
    const a4 = a0 + step * 0.78;
    const pts = [
      [Math.cos(a0) * innerR, Math.sin(a0) * innerR],
      [Math.cos(a1) * innerR, Math.sin(a1) * innerR],
      [Math.cos(a2) * outerR, Math.sin(a2) * outerR],
      [Math.cos(a3) * outerR, Math.sin(a3) * outerR],
      [Math.cos(a4) * innerR, Math.sin(a4) * innerR],
    ];
    for (let j = 0; j < pts.length; j++) {
      if (i === 0 && j === 0) s.moveTo(pts[j][0], pts[j][1]);
      else s.lineTo(pts[j][0], pts[j][1]);
    }
  }
  s.closePath();
  if (holeR > 0) {
    const h = new THREE.Path();
    h.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1.0, bevelSegments: 1 });
  g.center();
  return g;
}

function makeCrescentGeo(r = 38, depth = 7) {
  const s = new THREE.Shape();
  const segs = 28;
  for (let i = 0; i <= segs; i++) {
    const a = -Math.PI * 0.65 + (i / segs) * Math.PI * 1.3;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = -Math.PI * 0.65 + (i / segs) * Math.PI * 1.3;
    const x = Math.cos(a) * (r * 0.72) + r * 0.34;
    const y = Math.sin(a) * (r * 0.72);
    s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 2, bevelSize: 1.5, bevelSegments: 2 });
  g.center();
  return g;
}

function makeChevronGeo(scale = 1, depth = 4) {
  const s = new THREE.Shape();
  s.moveTo(-10 * scale, 10 * scale);
  s.lineTo(2 * scale, 10 * scale);
  s.lineTo(12 * scale, 0);
  s.lineTo(2 * scale, -10 * scale);
  s.lineTo(-10 * scale, -10 * scale);
  s.lineTo(0, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1, bevelSegments: 1 });
  g.center();
  return g;
}

function makeCheckGeo(scale = 1, depth = 5) {
  const s = new THREE.Shape();
  s.moveTo(-12 * scale, 1 * scale);
  s.lineTo(-4 * scale, -8 * scale);
  s.lineTo(14 * scale, 11 * scale);
  s.lineTo(9 * scale, 15 * scale);
  s.lineTo(-4 * scale, 1 * scale);
  s.lineTo(-8 * scale, 5 * scale);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1, bevelSegments: 1 });
  g.center();
  return g;
}

function makeHexShieldGeo(r = 19, depth = 6) {
  const s = new THREE.Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r * 1.12;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1.8, bevelSize: 1.4, bevelSegments: 2 });
  g.center();
  return g;
}

function makeBoltGeo(scale = 1, depth = 4) {
  const s = new THREE.Shape();
  s.moveTo(4 * scale, 22 * scale);
  s.lineTo(-10 * scale, 2 * scale);
  s.lineTo(0, 2 * scale);
  s.lineTo(-6 * scale, -22 * scale);
  s.lineTo(10 * scale, -2 * scale);
  s.lineTo(0, -2 * scale);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1, bevelSize: 0.8, bevelSegments: 1 });
  g.center();
  return g;
}

function makeWrenchGeo(scale = 1, depth = 4) {
  const s = new THREE.Shape();
  s.moveTo(-4 * scale, -20 * scale);
  s.lineTo(4 * scale, -20 * scale);
  s.lineTo(4 * scale, 6 * scale);
  s.lineTo(11 * scale, 12 * scale);
  s.lineTo(10 * scale, 20 * scale);
  s.lineTo(5 * scale, 20 * scale);
  s.lineTo(4 * scale, 13 * scale);
  s.lineTo(-4 * scale, 13 * scale);
  s.lineTo(-5 * scale, 20 * scale);
  s.lineTo(-10 * scale, 20 * scale);
  s.lineTo(-11 * scale, 12 * scale);
  s.lineTo(-4 * scale, 6 * scale);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 1, bevelSize: 0.8, bevelSegments: 1 });
  g.center();
  return g;
}

function makeNoteGeo(scale = 1) {
  const g = new THREE.Group();
  const head = new THREE.Mesh(new THREE.SphereGeometry(5.5 * scale, 10, 8), glow(C.PINK, 0.35));
  head.scale.set(1.2, 0.9, 0.8);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(1.4 * scale, 1.4 * scale, 18 * scale, 8), mat(C.PINK_L));
  stem.position.set(4.5 * scale, 9 * scale, 0);
  const flag = new THREE.Mesh(new THREE.BoxGeometry(8 * scale, 4 * scale, 3 * scale), glow(C.CYAN, 0.35));
  flag.position.set(8 * scale, 16 * scale, 0);
  flag.rotation.z = -0.35;
  g.add(head, stem, flag);
  return g;
}

function makeCrownGroup(scale = 1, accentHex = C.RUBY) {
  const g = new THREE.Group();
  const band = new THREE.Mesh(new THREE.CylinderGeometry(14 * scale, 12 * scale, 7 * scale, 12), mat(C.GOLD, C.GOLD_D, 0.25));
  g.add(band);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(4.2 * scale, 10 * scale, 6), mat(C.GOLD, C.GOLD_D, 0.2));
    spike.position.set(Math.cos(a) * 11.5 * scale, 7.5 * scale, Math.sin(a) * 11.5 * scale);
    g.add(spike);
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(2.6 * scale, 0), glow(accentHex, 0.45));
    gem.position.set(Math.cos(a) * 13.5 * scale, 0, Math.sin(a) * 13.5 * scale);
    g.add(gem);
  }
  return g;
}

function makeLanternGroup(coreHex = C.GOLD, frameHex = C.WOOD) {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.CylinderGeometry(9, 8, 18, 8), glow(coreHex, 0.55));
  const topCap = new THREE.Mesh(new THREE.ConeGeometry(11, 6, 8), mat(frameHex));
  topCap.position.y = 11.5;
  const botCap = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 7, 4, 8), mat(frameHex));
  botCap.position.y = -10.5;
  const tassel = new THREE.Mesh(new THREE.ConeGeometry(3, 8, 6), mat(C.RUBY));
  tassel.position.y = -16;
  tassel.rotation.x = Math.PI;
  g.add(core, topCap, botCap, tassel);
  return g;
}

function makeCompassGroup(needleAngle) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(14, 3.2, 8, 18), mat(C.BRASS, C.GOLD_D, 0.2));
  const face = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.5, 3, 18), mat(C.CREAM));
  face.rotation.x = Math.PI / 2;
  const nNorth = new THREE.Mesh(new THREE.ConeGeometry(3.2, 10, 4), glow(C.RED, 0.35));
  nNorth.position.set(0, 4.5, 3);
  const nSouth = new THREE.Mesh(new THREE.ConeGeometry(3.2, 10, 4), mat(C.BLUE));
  nSouth.position.set(0, -4.5, 3);
  nSouth.rotation.z = Math.PI;
  const pivot = new THREE.Group();
  pivot.add(nNorth, nSouth);
  pivot.rotation.z = needleAngle;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(2.5, 8, 6), mat(C.GOLD));
  knob.position.z = 3.5;
  g.add(ring, face, pivot, knob);
  return g;
}

// =========================================================================
// 16 MBTI x 3 STAGES 3D SCENE CHOREOGRAPHIES
// World coords: X in [-128, 128], Y in [-80, 80] (Y+ is UP)
// Row 1 SAFE ZONE to keep 100% CLEAR: X in [-54, 54], Y in [-70, 42]
// Safe Row 1 zones:
//   Left flank:  X in [-118, -62], Y in [-62, 62]
//   Right flank: X in [  62, 118], Y in [-62, 62]
//   Top crest:   X in [ -65,  65], Y in [ 48, 72]
// =========================================================================

function buildScene(mbti, stage, row, frame) {
  const scene = new THREE.Scene();
  const t = frame / FRAMES; // 0 .. 5/6
  const tau = t * Math.PI * 2;
  const bob = Math.sin(tau);
  const bob2 = Math.cos(tau);
  const sScale = stage === 1 ? 0.88 : stage === 2 ? 1.08 : 0.96;

  // Crisp studio lighting
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-120, 180, 200);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xaefbf3, 0.85);
  rim.position.set(140, -90, 120);
  scene.add(rim);
  scene.add(new THREE.AmbientLight(0xd8d8ff, 0.65));

  const root = new THREE.Group();
  scene.add(root);

  // ---------------- 1. INTJ: Tactical Radar + Holo Rings + Telemetry Prisms ----------------
  if (mbti === 'intj') {
    if (row === 0) {
      const dish = new THREE.Group();
      const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(14, 3), new THREE.Vector2(28, 10), new THREE.Vector2(38, 22)];
      const cup = new THREE.Mesh(new THREE.LatheGeometry(pts, 16), mat(C.BLUE, C.CYAN_D, 0.15));
      cup.rotation.x = Math.PI / 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(3, 22, 8), glow(C.CYAN, 0.5));
      spike.rotation.x = Math.PI / 2;
      spike.position.z = 12;
      dish.add(cup, spike);
      dish.position.set(0, 8, -40);
      dish.rotation.set(0.35 + bob * 0.15, Math.sin(tau) * 0.65 + (stage - 1) * 0.35, 0);
      root.add(dish);

      const ringCol = stage === 2 ? C.PINK : stage === 3 ? C.GOLD : C.CYAN;
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(62 * sScale, 3.2, 8, 32), glow(ringCol, 0.45));
      r1.rotation.set(0.95 + stage * 0.12, tau * 0.5, tau);
      r1.position.set(0, 2, -20);
      root.add(r1);
      if (stage >= 2) {
        const r2 = new THREE.Mesh(new THREE.TorusGeometry(48 * sScale, 2.5, 8, 28), glow(C.CYAN, 0.45));
        r2.rotation.set(-0.85, -tau, 0.4);
        r2.position.set(0, 6, -15);
        root.add(r2);
      }
    } else {
      // Left: 3D telemetry prism bars
      for (let i = 0; i < 4; i++) {
        const h = 14 + ((Math.sin(tau + i * 1.4 + stage) + 1) * 0.5) * (stage === 2 ? 32 : 20);
        const col = i === 3 && stage >= 2 ? C.PINK : (stage === 3 ? C.GOLD : C.CYAN);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(8, h, 8), glow(col, 0.4));
        bar.position.set(-108 + i * 12, -30 + h * 0.5, 20);
        bar.rotation.y = tau * 0.5 + i * 0.3;
        root.add(bar);
      }
      // Right: rotating tactical octahedron reticle
      const oct = new THREE.Mesh(new THREE.OctahedronGeometry(14 * sScale, 0), glow(stage === 2 ? C.PINK : C.CYAN, 0.45));
      oct.position.set(92, 6 + bob * 10, 25);
      oct.rotation.set(tau, tau * 1.5, 0.3);
      const rRing = new THREE.Mesh(new THREE.TorusGeometry(20, 2.2, 6, 20), mat(C.SILVER, C.CYAN, 0.25));
      rRing.position.copy(oct.position);
      rRing.rotation.set(1.1, -tau, 0.4);
      root.add(oct, rRing);
      // Top: target lock chevron
      const topStar = new THREE.Mesh(makeStarGeo(11, 5, 4, 3), glow(stage === 3 ? C.GOLD : C.CYAN_L, 0.5));
      topStar.position.set(bob * 12, 60, 20);
      topStar.rotation.y = tau;
      root.add(topStar);
    }
  }

  // ---------------- 2. INTP: Torus Wormhole Portal + Orbiting Polyhedra ----------------
  else if (mbti === 'intp') {
    if (row === 0) {
      const knot = new THREE.Mesh(
        new THREE.TorusKnotGeometry(36 * sScale, stage === 2 ? 6.5 : 5, 48, 8, 2, 3),
        glow(stage === 2 ? C.CYAN : stage === 3 ? C.LAVENDER : C.PURPLE, 0.45)
      );
      knot.position.set(0, 6, -30);
      knot.rotation.set(0.35 + bob * 0.2, tau, tau * 0.5);
      root.add(knot);
      const portalRing = new THREE.Mesh(new THREE.TorusGeometry(58 * sScale, 4, 8, 28), glow(stage === 3 ? C.GOLD : C.PURPLE, 0.4));
      portalRing.position.set(0, 6, -45);
      portalRing.rotation.set(0.2, 0.25 * bob, -tau);
      root.add(portalRing);
    } else {
      // Left: orbiting icosahedron + ring
      const ico = new THREE.Mesh(new THREE.IcosahedronGeometry(15 * sScale, 0), glow(stage === 2 ? C.CYAN : C.PURPLE, 0.4));
      ico.position.set(-90, 4 + bob * 14, 20);
      ico.rotation.set(tau, tau * 0.5, 0);
      const orb = new THREE.Mesh(new THREE.TorusGeometry(21, 2.2, 6, 20), glow(C.CYAN_L, 0.4));
      orb.position.copy(ico.position);
      orb.rotation.set(1.2, tau, 0.5);
      root.add(ico, orb);
      // Right: dodecahedron + orbiting satellites
      const dod = new THREE.Mesh(new THREE.DodecahedronGeometry(14 * sScale, 0), glow(stage === 3 ? C.GOLD : C.LAVENDER, 0.4));
      dod.position.set(92, -4 + bob2 * 14, 20);
      dod.rotation.set(-tau, tau, 0.2);
      root.add(dod);
      for (let i = 0; i < 2; i++) {
        const a = tau + i * Math.PI;
        const sat = new THREE.Mesh(new THREE.OctahedronGeometry(5.5, 0), glow(C.PINK, 0.5));
        sat.position.set(92 + Math.cos(a) * 22, -4 + bob2 * 14 + Math.sin(a) * 14, 26);
        root.add(sat);
      }
      // Top: floating atom core
      const topOrb = new THREE.Mesh(new THREE.TorusGeometry(11, 2.2, 6, 18), glow(C.CYAN, 0.5));
      topOrb.position.set(0, 61 + bob * 4, 20);
      topOrb.rotation.set(1.1, tau, 0);
      root.add(topOrb);
    }
  }

  // ---------------- 3. ENTJ: Golden Chess Crown + Gavel + Command Podium ----------------
  else if (mbti === 'entj') {
    if (row === 0) {
      // Command podium rings + royal pillars
      for (let i = 0; i < 2; i++) {
        const r = new THREE.Mesh(new THREE.TorusGeometry((56 - i * 14) * sScale, 4.2, 8, 28), mat(i === 0 ? C.GOLD : C.CRIMSON, C.GOLD_D, 0.25));
        r.position.set(0, -18 + i * 16 + bob * 3, -35);
        r.rotation.set(1.18, 0, tau * (i === 0 ? 1 : -1));
        root.add(r);
      }
      for (const side of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(8, 10, 76 * sScale, 8), mat(stage === 2 ? C.CRIMSON : C.INDIGO));
        pil.position.set(side * 78, -6, -45);
        const cap = new THREE.Mesh(new THREE.OctahedronGeometry(11, 0), glow(C.GOLD, 0.4));
        cap.position.set(side * 78, 38 * sScale + bob * 4, -40);
        cap.rotation.y = tau;
        root.add(pil, cap);
      }
    } else {
      // Top: golden chess crown
      const crown = makeCrownGroup(stage === 2 ? 1.05 : 0.9, stage === 2 ? C.RED : C.CYAN);
      crown.position.set(0, 57 + bob * 5, 25);
      crown.rotation.set(0.28, tau, Math.sin(tau) * 0.12);
      root.add(crown);
      // Right: floating striking gavel
      const gavel = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 3.2, 34, 8), mat(C.WOOD));
      const head = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.5, 20, 10), mat(C.WOOD_D));
      head.rotation.z = Math.PI / 2;
      head.position.y = 14;
      const band1 = new THREE.Mesh(new THREE.TorusGeometry(7.8, 1.5, 6, 14), mat(C.GOLD));
      band1.rotation.y = Math.PI / 2;
      band1.position.set(-7, 14, 0);
      const band2 = band1.clone();
      band2.position.x = 7;
      gavel.add(handle, head, band1, band2);
      gavel.position.set(92, -4, 25);
      const swing = stage === 2 ? -0.9 + Math.abs(Math.sin(tau)) * 1.4 : -0.3 + bob * 0.55;
      gavel.rotation.set(0.2, 0.3, swing);
      root.add(gavel);
      // Left: golden chess rook
      const rook = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(11, 13, 8, 8), mat(C.GOLD));
      const body = new THREE.Mesh(new THREE.CylinderGeometry(8, 10, 22, 8), mat(C.GOLD_D));
      body.position.y = 14;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(11, 9, 8, 8), mat(C.GOLD));
      top.position.y = 28;
      rook.add(base, body, top);
      rook.position.set(-92, -18 + bob2 * 8, 25);
      rook.rotation.set(0.2, tau, 0);
      root.add(rook);
    }
  }

  // ---------------- 4. ENTP: Tumbling 20-Sided Dice + Zigzag Lightning Bolts ----------------
  else if (mbti === 'entp') {
    if (row === 0) {
      const boltCount = stage === 2 ? 4 : 2;
      for (let i = 0; i < boltCount; i++) {
        const a = (i / boltCount) * Math.PI * 2 + tau * 0.5;
        const bolt = new THREE.Mesh(makeBoltGeo(stage === 2 ? 1.35 : 1.1, 5), glow(i % 2 === 0 ? C.GOLD : C.PINK, 0.55));
        bolt.position.set(Math.cos(a) * 58, Math.sin(a) * 34 + 6, -30);
        bolt.rotation.set(0.2, tau + i, a * 0.3);
        root.add(bolt);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(54 * sScale, 3.5, 6, 18), glow(C.CYAN, 0.45));
      ring.position.set(0, 4, -40);
      ring.rotation.set(0.6, -tau, 0.4);
      root.add(ring);
    } else {
      // Left & right tumbling 3D D20 dice
      for (const side of [-1, 1]) {
        const die = new THREE.Group();
        const col = side < 0 ? (stage === 2 ? C.PINK : C.CYAN) : (stage === 3 ? C.GOLD : C.PURPLE);
        const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(16 * sScale, 0), glow(col, 0.35));
        const wire = new THREE.Mesh(new THREE.IcosahedronGeometry(16.8 * sScale, 0), mat(C.WHITE));
        wire.material.wireframe = true;
        die.add(mesh);
        // Add corner pips for rich 3D readability
        for (let k = 0; k < 3; k++) {
          const pip = new THREE.Mesh(new THREE.OctahedronGeometry(4, 0), glow(C.GOLD, 0.5));
          pip.position.set(k === 0 ? 15 : 0, k === 1 ? 15 : 0, k === 2 ? 15 : 0);
          die.add(pip);
        }
        die.position.set(side * 92, (side < 0 ? bob : bob2) * 18, 25);
        die.rotation.set(tau * (stage === 2 ? 2 : 1), tau * side, tau * 0.5);
        root.add(die);
      }
      // Top: crackling spark tetrahedron
      const spark = new THREE.Mesh(makeBoltGeo(0.75, 4), glow(C.GOLD, 0.6));
      spark.position.set(bob * 16, 61, 20);
      spark.rotation.set(0.2, tau, bob * 0.4);
      root.add(spark);
    }
  }

  // ---------------- 5. INFJ: Sculpted Crescent Moon + Paper Lanterns + Star Halo ----------------
  else if (mbti === 'infj') {
    if (row === 0) {
      const moon = new THREE.Mesh(makeCrescentGeo(44 * sScale, 8), glow(stage === 3 ? C.GOLD : C.LAVENDER, 0.4));
      moon.position.set(-8, 12 + bob * 5, -35);
      moon.rotation.set(0.15, Math.sin(tau) * 0.45, -0.25 + bob2 * 0.12);
      root.add(moon);
      const halo = new THREE.Mesh(new THREE.TorusGeometry(62 * sScale, 2.5, 8, 32), glow(C.SKY, 0.4));
      halo.position.set(0, 8, -45);
      halo.rotation.set(0.8, 0.2, tau);
      root.add(halo);
    } else {
      // Left & right drifting glowing paper lanterns
      const l1 = makeLanternGroup(stage === 2 ? C.PINK : C.GOLD, C.WOOD);
      l1.position.set(-92, -6 + bob * 14, 22);
      l1.rotation.set(0.12, tau * 0.5, Math.sin(tau) * 0.15);
      const l2 = makeLanternGroup(stage === 3 ? C.CYAN : C.PEACH, C.WOOD_D);
      l2.scale.setScalar(0.88);
      l2.position.set(94, 4 + bob2 * 14, 22);
      l2.rotation.set(0.12, -tau * 0.5, -Math.sin(tau) * 0.15);
      root.add(l1, l2);
      // Top: 3 twinkling 3D stars
      for (let i = -1; i <= 1; i++) {
        const st = new THREE.Mesh(makeStarGeo(i === 0 ? 11 : 7, i === 0 ? 4.5 : 3, 4, 3), glow(i === 0 ? C.GOLD : C.LAVENDER, 0.55));
        st.position.set(i * 28, 60 + Math.sin(tau + i) * 5, 22);
        st.rotation.y = tau + i;
        root.add(st);
      }
    }
  }

  // ---------------- 6. INFP: Fluttering Diary Pages + Faceted Hearts + Stardust ----------------
  else if (mbti === 'infp') {
    if (row === 0) {
      // Giant open fluttering 3D diary
      const book = new THREE.Group();
      const spine = new THREE.Mesh(new THREE.BoxGeometry(8, 52, 8), mat(C.WOOD));
      const pL = new THREE.Mesh(new THREE.BoxGeometry(46, 48, 3), mat(C.CREAM));
      pL.position.set(-23, 0, 4);
      pL.rotation.y = 0.35 + bob * 0.22;
      const pR = new THREE.Mesh(new THREE.BoxGeometry(46, 48, 3), mat(C.WHITE));
      pR.position.set(23, 0, 4);
      pR.rotation.y = -0.35 - bob * 0.22;
      const flutter = new THREE.Mesh(new THREE.BoxGeometry(42, 44, 2), mat(C.PINK_L));
      flutter.position.set(Math.sin(tau) * 14, 2, 10);
      flutter.rotation.y = -Math.PI * 0.4 + Math.cos(tau) * 0.8;
      book.add(spine, pL, pR, flutter);
      book.position.set(0, 6 + bob2 * 6, -35);
      book.rotation.set(0.28, Math.sin(tau) * 0.2, 0);
      book.scale.setScalar(sScale);
      root.add(book);
    } else {
      // Left & right floating faceted 3D hearts
      const h1 = new THREE.Mesh(makeHeartGeo(1.7 * sScale, 5), glow(C.PINK, 0.4));
      h1.position.set(-90, 4 + bob * 14, 24);
      h1.rotation.set(0.15, tau, 0.15);
      const h2 = new THREE.Mesh(makeHeartGeo(1.45 * sScale, 5), glow(stage === 3 ? C.GOLD : C.BLUSH, 0.45));
      h2.position.set(92, -4 + bob2 * 14, 24);
      h2.rotation.set(-0.15, -tau, -0.15);
      root.add(h1, h2);
      // Top stardust gems
      for (let i = -1; i <= 1; i++) {
        const g = new THREE.Mesh(new THREE.OctahedronGeometry(6.5, 0), glow(i === 0 ? C.GOLD : C.LAVENDER, 0.55));
        g.position.set(i * 26, 61 + Math.cos(tau + i * 1.3) * 5, 22);
        g.rotation.set(tau, tau * 0.5, 0);
        root.add(g);
      }
    }
  }

  // ---------------- 7. ENFP: Brass Compass + Treasure Map + Radial Firework Starbursts ----------------
  else if (mbti === 'enfp') {
    if (row === 0) {
      // Radial 3D firework starbursts behind stage
      const burst = new THREE.Group();
      const rays = stage === 2 ? 12 : 8;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + tau * 0.5;
        const col = i % 3 === 0 ? C.GOLD : i % 3 === 1 ? C.PINK : C.CYAN;
        const ray = new THREE.Mesh(new THREE.ConeGeometry(4.5, 34 * sScale, 6), glow(col, 0.5));
        const dist = (stage === 2 ? 46 : 38) + bob * 7;
        ray.position.set(Math.cos(a) * dist, Math.sin(a) * dist, 0);
        ray.rotation.z = a - Math.PI / 2;
        burst.add(ray);
      }
      const coreRing = new THREE.Mesh(new THREE.TorusGeometry(32 * sScale, 3.5, 8, 24), glow(C.GOLD, 0.5));
      burst.add(coreRing);
      burst.position.set(0, 8, -35);
      burst.rotation.set(0.25, Math.sin(tau) * 0.25, 0);
      root.add(burst);
    } else {
      // Left: rotating 3D brass compass
      const compass = makeCompassGroup(tau * (stage === 2 ? 2 : 1));
      compass.position.set(-92, 2 + bob * 10, 24);
      compass.rotation.set(0.25, Math.sin(tau) * 0.55, 0);
      compass.scale.setScalar(sScale);
      root.add(compass);
      // Right: floating treasure map scroll + confetti ribbons
      const scroll = new THREE.Group();
      const paper = new THREE.Mesh(new THREE.BoxGeometry(24, 28, 3), mat(C.CREAM));
      const rTop = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 28, 10), mat(C.WOOD_L));
      rTop.rotation.z = Math.PI / 2;
      rTop.position.y = 14;
      const rBot = rTop.clone();
      rBot.position.y = -14;
      const xMark = new THREE.Mesh(makeStarGeo(6.5, 2.5, 4, 2), glow(C.RED, 0.45));
      xMark.position.z = 2.5;
      xMark.rotation.z = Math.PI / 4;
      scroll.add(paper, rTop, rBot, xMark);
      scroll.position.set(94, -2 + bob2 * 10, 24);
      scroll.rotation.set(0.2, -0.35 + Math.cos(tau) * 0.4, 0.15);
      root.add(scroll);
      // Top: festive 3D confetti ribbons + starburst
      const cols = [C.PINK, C.GOLD, C.CYAN];
      for (let i = -1; i <= 1; i++) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 4), glow(cols[i + 1], 0.5));
        rib.position.set(i * 26, 61 + Math.sin(tau + i * 2) * 5, 22);
        rib.rotation.set(tau, tau * 1.5, i * 0.5);
        root.add(rib);
      }
    }
  }

  // ---------------- 8. ENFJ: Warm Sun Medallion + Twin Orbiting Hearts + Ribbon Arcs ----------------
  else if (mbti === 'enfj') {
    if (row === 0) {
      const sun = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(30 * sScale, 30 * sScale, 7, 20), glow(C.GOLD, 0.4));
      disc.rotation.x = Math.PI / 2;
      sun.add(disc);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const ray = new THREE.Mesh(new THREE.ConeGeometry(5.5, 22 * sScale, 5), glow(i % 2 === 0 ? C.GOLD : C.ORANGE, 0.45));
        ray.position.set(Math.cos(a) * 42 * sScale, Math.sin(a) * 42 * sScale, 0);
        ray.rotation.z = a - Math.PI / 2;
        sun.add(ray);
      }
      sun.position.set(0, 8, -35);
      sun.rotation.set(0.18, Math.sin(tau) * 0.25, tau * 0.5);
      root.add(sun);
    } else {
      // Left & right twin orbiting faceted hearts
      for (const side of [-1, 1]) {
        const h = new THREE.Mesh(makeHeartGeo(1.75 * sScale, 5), glow(side < 0 ? C.PINK : C.PEACH, 0.4));
        h.position.set(side * 92, (side < 0 ? bob : -bob) * 14, 24);
        h.rotation.set(0.15, tau * side, 0);
        const halo = new THREE.Mesh(new THREE.TorusGeometry(20, 2.2, 6, 18), glow(C.GOLD, 0.45));
        halo.position.copy(h.position);
        halo.rotation.set(1.1, tau, 0.3 * side);
        root.add(h, halo);
      }
      // Top: golden sunbeam crest
      const crest = new THREE.Mesh(makeStarGeo(12, 5.5, 6, 4), glow(C.GOLD, 0.5));
      crest.position.set(0, 61 + bob * 4, 22);
      crest.rotation.set(0.2, tau, 0);
      root.add(crest);
    }
  }

  // ---------------- 9. ISTJ: Beveled Hexagonal Shield + Isometric Audit Grid + Checkmark Prism ----------------
  else if (mbti === 'istj') {
    if (row === 0) {
      // Rotating isometric 3D audit grid
      const grid = new THREE.Group();
      const barMat = glow(stage === 2 ? C.EMERALD_L : C.SKY, 0.35);
      for (let i = -2; i <= 2; i++) {
        const hBar = new THREE.Mesh(new THREE.BoxGeometry(92, 3.2, 3.2), barMat);
        hBar.position.y = i * 20;
        const vBar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 92, 3.2), barMat);
        vBar.position.x = i * 20;
        grid.add(hBar, vBar);
      }
      grid.position.set(0, 4 + bob * 4, -40);
      grid.rotation.set(0.42 + bob * 0.14, 0.35 + bob2 * 0.32, (stage === 2 ? 0.25 : 0.12) * tau + 0.15);
      grid.scale.setScalar(sScale * 0.92);
      root.add(grid);
    } else {
      // Left: beveled hexagonal shield
      const shield = new THREE.Group();
      const outer = new THREE.Mesh(makeHexShieldGeo(19 * sScale, 5), mat(C.STEEL_L));
      const inner = new THREE.Mesh(makeHexShieldGeo(13 * sScale, 6), glow(stage === 3 ? C.GOLD : C.BLUE, 0.35));
      inner.position.z = 1.5;
      shield.add(outer, inner);
      shield.position.set(-92, 2 + bob * 8, 24);
      shield.rotation.set(0.15, Math.sin(tau) * 0.75, 0);
      root.add(shield);
      // Right: 3D checkmark prism
      const chk = new THREE.Mesh(makeCheckGeo(1.25 * sScale, 6), glow(stage === 3 ? C.GOLD : C.EMERALD_L, 0.45));
      chk.position.set(92, 2 + bob2 * 8, 24);
      chk.rotation.set(0.15, tau, 0);
      root.add(chk);
      // Top: crisp precision status bar
      for (let i = -1; i <= 1; i++) {
        const pip = new THREE.Mesh(new THREE.BoxGeometry(16, 7, 5), glow(i <= stage - 2 ? C.EMERALD_L : C.SKY, 0.4));
        pip.position.set(i * 22, 61 + (i === 0 ? bob * 3 : 0), 22);
        pip.rotation.x = tau * 0.5;
        root.add(pip);
      }
    }
  }

  // ---------------- 10. ISFJ: Glowing Glass Lantern + Steaming Teacup + Comfort Stars ----------------
  else if (mbti === 'isfj') {
    if (row === 0) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(56 * sScale, 5.5, 8, 28, Math.PI), mat(C.BRASS, C.GOLD_D, 0.25));
      arch.position.set(0, -10 + bob * 3, -40);
      arch.rotation.y = Math.sin(tau) * 0.25;
      root.add(arch);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + tau * 0.5;
        const orb = new THREE.Mesh(new THREE.SphereGeometry(7.5, 10, 8), glow(i % 2 === 0 ? C.GOLD : C.PEACH, 0.45));
        orb.position.set(Math.cos(a) * 52, Math.sin(a) * 30 + 10, -32);
        root.add(orb);
      }
    } else {
      // Left: warm glass lantern
      const lan = makeLanternGroup(C.GOLD, C.BRASS_D);
      lan.position.set(-92, 2 + bob * 9, 24);
      lan.rotation.set(0.15, tau * 0.5, Math.sin(tau) * 0.14);
      lan.scale.setScalar(sScale);
      root.add(lan);
      // Right: 3D steaming teacup
      const cupGrp = new THREE.Group();
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(13, 9, 14, 14), mat(C.CREAM));
      const saucer = new THREE.Mesh(new THREE.CylinderGeometry(17, 13, 3.5, 16), mat(C.PEACH));
      saucer.position.y = -8;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(5.5, 2, 6, 12), mat(C.CREAM));
      handle.position.set(13, 0, 0);
      cupGrp.add(cup, saucer, handle);
      for (let i = 0; i < 3; i++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(3.8 - i * 0.5, 8, 6), glow(C.WHITE, 0.4));
        const phase = (t + i / 3) % 1;
        puff.position.set(Math.sin(phase * Math.PI * 2) * 5, 10 + phase * 22, 0);
        cupGrp.add(puff);
      }
      cupGrp.position.set(92, -10 + bob2 * 6, 24);
      cupGrp.rotation.set(0.28, -0.35 + bob * 0.25, 0);
      root.add(cupGrp);
      // Top: comfort stars
      for (let i = -1; i <= 1; i++) {
        const st = new THREE.Mesh(makeStarGeo(9, 4, 5, 3), glow(i === 0 ? C.GOLD : C.PEACH, 0.5));
        st.position.set(i * 26, 61 + Math.sin(tau + i) * 4, 22);
        st.rotation.y = tau;
        root.add(st);
      }
    }
  }

  // ---------------- 11. ESTJ: Interlocking Brass Clockwork Gears + Clock Face + Clipboard ----------------
  else if (mbti === 'estj') {
    if (row === 0) {
      // Interlocking brass clockwork gears (smooth sub-tooth stepping for seamless 6-frame loop)
      const g1 = new THREE.Mesh(makeGearGeo(40 * sScale, 31 * sScale, 11, 12, 7), mat(C.BRASS, C.GOLD_D, 0.2));
      g1.position.set(-28, 12, -38);
      g1.rotation.set(0.2 + bob2 * 0.06, 0.15 + bob * 0.06, (tau / 12) * (stage === 2 ? 2 : 1));
      const g2 = new THREE.Mesh(makeGearGeo(30 * sScale, 23 * sScale, 8, 10, 7), mat(C.GOLD, C.GOLD_D, 0.2));
      g2.position.set(34, -8, -32);
      g2.rotation.set(0.2 - bob2 * 0.06, -0.15 - bob * 0.06, -(tau / 10) * (stage === 2 ? 2 : 1) + 0.3);
      root.add(g1, g2);
    } else {
      // Left: 3D clock face with spinning hands
      const clock = new THREE.Group();
      const rimM = new THREE.Mesh(new THREE.TorusGeometry(16, 3.2, 8, 20), mat(C.BRASS));
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 3, 20), mat(C.CREAM));
      dial.rotation.x = Math.PI / 2;
      const hHand = new THREE.Mesh(new THREE.BoxGeometry(2.8, 10, 2.5), mat(C.WOOD_D));
      hHand.position.set(0, 4, 3);
      const hPiv = new THREE.Group(); hPiv.add(hHand); hPiv.rotation.z = -tau;
      const mHand = new THREE.Mesh(new THREE.BoxGeometry(2.2, 13, 2.5), glow(C.RED, 0.3));
      mHand.position.set(0, 5.5, 4);
      const mPiv = new THREE.Group(); mPiv.add(mHand); mPiv.rotation.z = -tau * (stage === 2 ? 3 : 2);
      clock.add(rimM, dial, hPiv, mPiv);
      clock.position.set(-92, 4 + bob * 8, 24);
      clock.rotation.set(0.2, 0.35, 0);
      root.add(clock);
      // Right: 3D clipboard
      const board = new THREE.Group();
      const wood = new THREE.Mesh(new THREE.BoxGeometry(24, 32, 4), mat(C.WOOD));
      const paper = new THREE.Mesh(new THREE.BoxGeometry(19, 25, 2), mat(C.WHITE));
      paper.position.set(0, -1, 2.5);
      const clip = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 4), mat(C.GOLD));
      clip.position.set(0, 14, 3);
      for (let i = 0; i < 3; i++) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(13, 2.5, 1.5), glow(i < stage ? C.EMERALD_L : C.STEEL, 0.3));
        line.position.set(0, 6 - i * 7, 4);
        board.add(line);
      }
      board.add(wood, paper, clip);
      board.position.set(92, 0 + bob2 * 8, 24);
      board.rotation.set(0.18, -0.35 + Math.sin(tau) * 0.35, 0);
      root.add(board);
      // Top: mini brass cog
      const topGear = new THREE.Mesh(makeGearGeo(12, 8.5, 3, 8, 4), mat(C.GOLD));
      topGear.position.set(0, 61, 22);
      topGear.rotation.set(0.25, 0, tau);
      root.add(topGear);
    }
  }

  // ---------------- 12. ESFJ: Festive Ribbon Wreath + Bell + Orbiting Sparkles ----------------
  else if (mbti === 'esfj') {
    if (row === 0) {
      const wreath = new THREE.Group();
      const ring = new THREE.Mesh(new THREE.TorusGeometry(50 * sScale, 9, 10, 24), mat(C.EMERALD, C.EMERALD_D, 0.15));
      wreath.add(ring);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const berry = new THREE.Mesh(new THREE.SphereGeometry(5, 8, 6), glow(i % 2 === 0 ? C.RED : C.GOLD, 0.45));
        berry.position.set(Math.cos(a) * 50 * sScale, Math.sin(a) * 50 * sScale, 7);
        wreath.add(berry);
      }
      wreath.position.set(0, 6 + bob * 4, -38);
      wreath.rotation.set(0.18 + bob2 * 0.12, bob * 0.28, bob2 * 0.14);
      root.add(wreath);
    } else {
      // Left: swinging 3D golden bell
      const bell = new THREE.Group();
      const pts = [new THREE.Vector2(1, 14), new THREE.Vector2(8, 10), new THREE.Vector2(10, 0), new THREE.Vector2(15, -10)];
      const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 14), mat(C.GOLD, C.GOLD_D, 0.25));
      const clapper = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), mat(C.BRASS_D));
      clapper.position.y = -11;
      bell.add(body, clapper);
      bell.position.set(-92, 6, 24);
      bell.rotation.set(0.15, tau * 0.5, Math.sin(tau) * (stage === 2 ? 0.55 : 0.3));
      root.add(bell);
      // Right: festive 3D gift box with ribbon
      const gift = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(22, 22, 22), mat(stage === 2 ? C.PINK : C.RUBY));
      const rib1 = new THREE.Mesh(new THREE.BoxGeometry(23.5, 5, 23.5), glow(C.GOLD, 0.35));
      const rib2 = new THREE.Mesh(new THREE.BoxGeometry(5, 23.5, 23.5), glow(C.GOLD, 0.35));
      gift.add(box, rib1, rib2);
      gift.position.set(92, -4 + bob2 * 10, 24);
      gift.rotation.set(0.25, tau, 0.1);
      root.add(gift);
      // Top: festive bow + orbiting sparkles
      for (let i = -1; i <= 1; i++) {
        const sp = new THREE.Mesh(makeStarGeo(i === 0 ? 11 : 7.5, 4, 4, 3), glow(i === 0 ? C.PINK : C.GOLD, 0.55));
        sp.position.set(i * 26, 61 + Math.cos(tau + i) * 4, 22);
        sp.rotation.y = tau;
        root.add(sp);
      }
    }
  }

  // ---------------- 13. ISTP: Rotating Wrench + Precision Cogwheels + Spark Cubes ----------------
  else if (mbti === 'istp') {
    if (row === 0) {
      const c1 = new THREE.Mesh(makeGearGeo(38 * sScale, 30 * sScale, 10, 12, 6), mat(C.STEEL_L, C.BLUE, 0.15));
      c1.position.set(22, 10, -38);
      c1.rotation.set(0.25, -0.2, -tau);
      const c2 = new THREE.Mesh(makeGearGeo(26 * sScale, 20 * sScale, 7, 9, 6), mat(C.BLUE, C.CYAN_D, 0.2));
      c2.position.set(-34, -8, -32);
      c2.rotation.set(0.25, 0.2, tau * 1.33);
      root.add(c1, c2);
    } else {
      // Left: rotating 3D steel wrench
      const wrench = new THREE.Mesh(makeWrenchGeo(1.15 * sScale, 5), mat(C.SILVER, C.SKY, 0.15));
      wrench.position.set(-92, 4 + bob * 8, 24);
      wrench.rotation.set(0.2, tau * 0.5, Math.sin(tau) * (stage === 2 ? 0.9 : 0.45));
      root.add(wrench);
      // Right: tumbling 3D spark cubes
      for (let i = 0; i < 3; i++) {
        const a = tau + (i * Math.PI * 2) / 3;
        const col = i === 0 ? C.GOLD : i === 1 ? C.ORANGE : C.CYAN;
        const cube = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), glow(col, 0.5));
        cube.position.set(92 + Math.cos(a) * 16, Math.sin(a) * 18, 24);
        cube.rotation.set(tau + i, tau * 1.5, 0);
        root.add(cube);
      }
      // Top: rotating hex nut
      const nut = new THREE.Mesh(new THREE.TorusGeometry(10, 4, 6, 6), mat(C.SILVER));
      nut.position.set(0, 61 + bob * 4, 22);
      nut.rotation.set(0.35, tau, 0);
      root.add(nut);
    }
  }

  // ---------------- 14. ISFP: Wooden Easel/Palette + Paint Blobs + Musical Notes ----------------
  else if (mbti === 'isfp') {
    if (row === 0) {
      // Floating 3D wooden easel & colorful canvas
      const easel = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(74, 58, 5), mat(C.WOOD));
      const canvas = new THREE.Mesh(new THREE.BoxGeometry(64, 48, 3), mat(C.CREAM));
      canvas.position.z = 2.5;
      const swatch1 = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), glow(C.PINK, 0.35));
      swatch1.scale.set(1.4, 0.9, 0.4); swatch1.position.set(-14, 6, 5);
      const swatch2 = new THREE.Mesh(new THREE.SphereGeometry(12, 10, 8), glow(C.CYAN, 0.35));
      swatch2.scale.set(1.3, 0.9, 0.4); swatch2.position.set(14, -6, 5);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(5, 86, 5), mat(C.WOOD_D));
      legL.position.set(-22, -16, -4); legL.rotation.z = -0.15;
      const legR = legL.clone(); legR.position.x = 22; legR.rotation.z = 0.15;
      easel.add(frame, canvas, swatch1, swatch2, legL, legR);
      easel.position.set(0, 6 + bob * 5, -40);
      easel.rotation.set(0.15 + bob2 * 0.12, bob * 0.32, bob2 * 0.08);
      easel.scale.setScalar(sScale * 0.92);
      root.add(easel);
    } else {
      // Left: 3D painter's palette with colorful blobs
      const pal = new THREE.Group();
      const board = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 3.5, 16), mat(C.WOOD_L));
      board.rotation.x = Math.PI / 2;
      board.scale.set(1.15, 0.9, 1);
      pal.add(board);
      const bCols = [C.PINK, C.GOLD, C.CYAN, C.EMERALD_L, C.PURPLE];
      for (let i = 0; i < bCols.length; i++) {
        const a = (i / bCols.length) * Math.PI * 1.5 - 0.5;
        const blob = new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 6), glow(bCols[i], 0.4));
        blob.position.set(Math.cos(a) * 11, Math.sin(a) * 9, 3);
        pal.add(blob);
      }
      pal.position.set(-92, 2 + bob * 10, 24);
      pal.rotation.set(0.2, Math.sin(tau) * 0.5, 0.2);
      root.add(pal);
      // Right: floating 3D musical note
      const note = makeNoteGeo(1.15 * sScale);
      note.position.set(92, -6 + bob2 * 12, 24);
      note.rotation.set(0.15, tau, Math.sin(tau) * 0.2);
      root.add(note);
      // Top: orbiting paint droplets
      const dCols = [C.PINK, C.CYAN, C.GOLD];
      for (let i = -1; i <= 1; i++) {
        const drop = new THREE.Mesh(new THREE.SphereGeometry(5.5, 8, 6), glow(dCols[i + 1], 0.5));
        drop.position.set(i * 24, 61 + Math.sin(tau + i * 1.7) * 5, 22);
        root.add(drop);
      }
    }
  }

  // ---------------- 15. ESTP: Angled Neon Turbo Rings + High-Speed Chevron Arrows ----------------
  else if (mbti === 'estp') {
    if (row === 0) {
      // Stacked angled neon turbo rings zooming
      const rCols = [C.CYAN, C.PINK, C.GOLD];
      for (let i = 0; i < 3; i++) {
        const phase = (t + i / 3) % 1;
        const radius = (32 + phase * 38) * sScale;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 3.8, 8, 24), glow(rCols[i], 0.55));
        ring.position.set(0, 4, -55 + phase * 35);
        ring.rotation.set(0.55, -0.45 + stage * 0.1, tau * (i % 2 === 0 ? 1 : -1));
        root.add(ring);
      }
    } else {
      // Left & right high-speed 3D chevron arrows
      for (const side of [-1, 1]) {
        const grp = new THREE.Group();
        for (let k = 0; k < 2; k++) {
          const ch = new THREE.Mesh(makeChevronGeo(1.05 * sScale, 5), glow(k === 0 ? C.CYAN : C.GOLD, 0.5));
          ch.position.x = (k - 0.5) * 14 * side;
          if (side < 0) ch.rotation.y = Math.PI;
          grp.add(ch);
        }
        const thrust = Math.sin(tau) * (stage === 2 ? 10 : 6) * side;
        grp.position.set(side * 90 + thrust, bob * 8, 24);
        grp.rotation.set(0.2, side * 0.25, 0);
        root.add(grp);
      }
      // Top: turbo lightning crest
      const bolt = new THREE.Mesh(makeBoltGeo(0.85, 4), glow(stage === 2 ? C.PINK : C.GOLD, 0.55));
      bolt.position.set(0, 61 + bob * 4, 22);
      bolt.rotation.set(0.15, tau, -0.35);
      root.add(bolt);
    }
  }

  // ---------------- 16. ESFP: Faceted Mirror Disco Ball + Dancing Equalizer Bars + Confetti ----------------
  else if (mbti === 'esfp') {
    if (row === 0) {
      // Giant 3D dancing equalizer bars across stage back
      const eqCols = [C.PINK, C.PURPLE, C.CYAN, C.GOLD, C.CYAN, C.PURPLE, C.PINK];
      for (let i = 0; i < 7; i++) {
        const wave = (Math.sin(tau + i * 1.1) + 1) * 0.5;
        const beat = stage === 2 ? (Math.cos(tau * 2 + i * 0.8) + 1) * 14 : 0;
        const h = 24 + wave * (stage === 2 ? 64 : 54) + beat;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(16, h, 12), glow(eqCols[i], 0.45));
        bar.position.set((i - 3) * 26, -54 + h * 0.5, -42);
        bar.rotation.y = 0.2 + bob2 * 0.08;
        root.add(bar);
      }
    } else {
      // Left: rotating 3D faceted mirror disco ball
      const disco = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(17 * sScale, 1), mat(C.SILVER, C.CYAN, 0.25));
      const band = new THREE.Mesh(new THREE.TorusGeometry(18.5 * sScale, 1.8, 6, 18), glow(C.PINK, 0.5));
      band.rotation.x = Math.PI / 2;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 16, 6), mat(C.SILVER_D));
      rod.position.y = 22;
      disco.add(ball, band, rod);
      disco.position.set(-92, 10 + bob * 8, 24);
      disco.rotation.set(0.25, tau, 0);
      root.add(disco);
      // Right: festive star balloon + confetti ribbons
      const star = new THREE.Mesh(makeStarGeo(15 * sScale, 7 * sScale, 5, 5), glow(stage === 2 ? C.PINK : C.GOLD, 0.5));
      star.position.set(92, 6 + bob2 * 12, 24);
      star.rotation.set(0.2, -tau, 0);
      root.add(star);
      // Top: dancing party confetti
      const pCols = [C.PINK, C.CYAN, C.GOLD];
      for (let i = -1; i <= 1; i++) {
        const cf = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 4), glow(pCols[i + 1], 0.55));
        cf.position.set(i * 26, 61 + Math.sin(tau + i * 2) * 5, 22);
        cf.rotation.set(tau * 1.5, tau, i);
        root.add(cf);
      }
    }
  }

  return scene;
}

// Nearest palette color (perceptual weighted Euclidean RGB)
function nearestColor(r, g, b) {
  let best = FILL_PALETTE[0];
  let bestDist = Infinity;
  for (let i = 0; i < FILL_PALETTE.length; i++) {
    const p = FILL_PALETTE[i];
    const dr = r - p[0];
    const dg = g - p[1];
    const db = b - p[2];
    const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

// Setup WebGL2 renderer & OrthographicCamera
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  alpha: true,
  premultipliedAlpha: false,
  preserveDrawingBuffer: true,
});
renderer.setSize(W, H, false);
renderer.setClearColor(0x000000, 0);

const camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 1, 1000);
camera.position.set(0, 0, 400);
camera.lookAt(0, 0, 0);

const gl = renderer.getContext();
const rawBuf = new Uint8Array(W * H * 4);

const sheetCanvas = document.createElement('canvas');
sheetCanvas.width = W * FRAMES;
sheetCanvas.height = H * 2;
const sheetCtx = sheetCanvas.getContext('2d');

function bakeFrameToImageData(scene, row) {
  renderer.clear();
  renderer.render(scene, camera);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, rawBuf);

  const img = sheetCtx.createImageData(W, H);
  const dst = img.data;
  const mask = new Uint8Array(W * H);

  // 1. Flip Y, binary alpha, palette quantization, safe-zone guard
  for (let y = 0; y < H; y++) {
    const srcRow = (H - 1 - y) * W * 4;
    const dstRow = y * W * 4;
    for (let x = 0; x < W; x++) {
      const si = srcRow + x * 4;
      const a = rawBuf[si + 3];
      if (a < 128) continue;
      if (row === 1 && x >= SAFE.x0 && x <= SAFE.x1 && y >= SAFE.y0 && y <= SAFE.y1) continue;
      const col = nearestColor(rawBuf[si], rawBuf[si + 1], rawBuf[si + 2]);
      const di = dstRow + x * 4;
      dst[di] = col[0];
      dst[di + 1] = col[1];
      dst[di + 2] = col[2];
      dst[di + 3] = 255;
      mask[y * W + x] = 1;
    }
  }

  // 2. Crisp 1px #0d0c27 outer silhouette outline (4-connected)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (mask[y * W + x]) continue;
      if (row === 1 && x >= SAFE.x0 && x <= SAFE.x1 && y >= SAFE.y0 && y <= SAFE.y1) continue;
      const hasN =
        (x > 0 && mask[y * W + x - 1]) ||
        (x < W - 1 && mask[y * W + x + 1]) ||
        (y > 0 && mask[(y - 1) * W + x]) ||
        (y < H - 1 && mask[(y + 1) * W + x]);
      if (hasN) {
        const di = (y * W + x) * 4;
        dst[di] = OUTLINE[0];
        dst[di + 1] = OUTLINE[1];
        dst[di + 2] = OUTLINE[2];
        dst[di + 3] = 255;
      }
    }
  }
  return img;
}

function disposeScene(scene) {
  scene.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material.dispose();
    }
  });
}

async function run() {
  const t0 = performance.now();
  await rlog('Starting bake for ' + cfg.ids.length + ' sheets...');
  for (let idx = 0; idx < cfg.ids.length; idx++) {
    const id = cfg.ids[idx];
    const m = id.match(/^tray_act_([a-z]{4})_s([123])$/);
    if (!m) continue;
    const mbti = m[1];
    const stage = Number(m[2]);

    sheetCtx.clearRect(0, 0, sheetCanvas.width, sheetCanvas.height);
    for (let row = 0; row < 2; row++) {
      for (let f = 0; f < FRAMES; f++) {
        const sc = buildScene(mbti, stage, row, f);
        const img = bakeFrameToImageData(sc, row);
        sheetCtx.putImageData(img, f * W, row * H);
        disposeScene(sc);
      }
    }

    const blob = await new Promise((res) => sheetCanvas.toBlob(res, 'image/png'));
    const resp = await fetch('/save?id=' + encodeURIComponent(id), {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: blob,
    });
    if (!resp.ok) throw new Error('Save failed for ' + id);
    if ((idx + 1) % 8 === 0 || idx === cfg.ids.length - 1) {
      await rlog('Baked ' + (idx + 1) + '/' + cfg.ids.length + ' (' + id + ')');
    }
  }
  const elapsedMs = Math.round(performance.now() - t0);
  await fetch('/done', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: cfg.ids.length, elapsedMs }),
  });
}

run().catch(async (err) => {
  await rlog('FATAL: ' + (err?.stack || err));
  await fetch('/done', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: String(err) }),
  });
});
</script>
</body>
</html>`;
}

async function main() {
  const cli = parseCli(process.argv.slice(2));
  const proj = requireProject(cli.slug);
  const imgDir = path.join(proj.game, 'assets', 'images');
  ensureDir(imgDir);

  const palette = loadPalette(proj);
  const threeFile = await ensureThreeJs();
  const browserExe = findBrowserExecutable();

  let ids = [];
  for (const m of MBTIS) {
    for (const s of STAGES) ids.push(`tray_act_${m}_s${s}`);
  }
  if (cli.only) {
    const allow = new Set(cli.only);
    ids = ids.filter((id) => allow.has(id));
  }

  const savedBuffers = new Map();
  let doneResolve;
  const donePromise = new Promise((res) => { doneResolve = res; });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/three.module.min.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      fs.createReadStream(threeFile).pipe(res);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/palette.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ outline: palette[0], palette }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/config.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ids, width: FRAME_W, height: FRAME_H, frames: FRAMES, rows: ROWS, safeZone: SAFE }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/baker.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildBakerHtml());
      return;
    }
    if (req.method === 'POST' && url.pathname === '/log') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        console.log('[edge]', Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200);
        res.end('ok');
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/save') {
      const id = url.searchParams.get('id') || '';
      if (!/^tray_act_[a-z]{4}_s[123]$/.test(id)) {
        res.writeHead(400);
        res.end('bad id');
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        fs.writeFileSync(path.join(imgDir, `${id}.png`), buf);
        savedBuffers.set(id, buf);
        res.writeHead(200);
        res.end('ok');
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/done') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        res.writeHead(200);
        res.end('ok');
        doneResolve(payload);
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const { port } = server.address();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'threejs-baker-'));

  const edgeArgs = [
    '--headless=new',
    '--disable-gpu-sandbox',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1600,400',
    `--user-data-dir=${userDataDir}`,
    `http://127.0.0.1:${port}/baker.html`,
  ];

  console.log(`[bake] launching headless Edge WebGL2 on http://127.0.0.1:${port}/baker.html`);
  const child = spawn(browserExe, edgeArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderrTail = '';
  child.stderr.on('data', (d) => {
    stderrTail = (stderrTail + d.toString('utf8')).slice(-2000);
  });

  const timeout = setTimeout(() => {
    doneResolve({ error: 'Timeout after 120s' });
  }, 120000);

  const result = await donePromise;
  clearTimeout(timeout);

  try { child.kill(); } catch {}
  server.close();
  setTimeout(() => {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }, 500);

  if (result.error) {
    console.error('[bake] browser stderr tail:\n', stderrTail);
    fail(`Three.js 베이킹 실패: ${result.error}`);
  }

  // Strict Node-side pixel audit of every baked PNG
  const audits = [];
  const hashSet = new Set();
  const failed = [];
  for (const id of ids) {
    const buf = savedBuffers.get(id);
    if (!buf) {
      failed.push(`${id}: missing`);
      continue;
    }
    const a = auditSheet(id, buf);
    audits.push(a);
    hashSet.add(a.hash);
    if (!a.ok) failed.push(`${id}: ${a.errors.join(', ')}`);
  }

  if (hashSet.size !== ids.length) {
    failed.push(`duplicate sheets detected: ${hashSet.size}/${ids.length} unique`);
  }

  if (cli.preview) {
    buildPreviewPng(imgDir, cli.preview);
    console.log(`[preview] wrote ${cli.preview}`);
  }

  console.log(JSON.stringify({
    ok: failed.length === 0,
    baked: savedBuffers.size,
    expected: ids.length,
    uniqueSheets: hashSet.size,
    elapsedMs: result.elapsedMs,
    failed,
  }, null, 2));

  if (failed.length > 0) process.exit(1);
}

main().catch((err) => fail(err?.stack || String(err)));
