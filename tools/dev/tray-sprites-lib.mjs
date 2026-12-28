// 사용법: node tools/dev/tray-sprites-lib.mjs (gen-tray-mbti-sprites.mjs 공용 픽셀 캔버스 라이브러리)
import fs from 'node:fs';
import path from 'node:path';
import { encodePng, decodePng } from '../lib/png.mjs';

export const FRAME_W = 112;
export const FRAME_H = 64;
export const FRAMES = 6;
export const SHEET_W = FRAME_W * FRAMES; // 672
export const SHEET_H = FRAME_H * 2;      // 128 (row 0 = back stage, row 1 = front props)

// Strictly locked to project design/gdd/art/palette.hex (v2 64-color Neon City Master Palette)
export const PAL = {
  // Original 38 Neon City colors (rows 1..38)
  OUTLINE:  [0x0d, 0x0c, 0x27], // #0d0c27 deepest midnight indigo outline
  DARK1:    [0x1c, 0x1b, 0x37], // #1c1b37 panel shadow
  DARK2:    [0x24, 0x22, 0x51], // #242251 night sky
  DARK3:    [0x2c, 0x27, 0x49], // #2c2749 wall shadow
  DARK4:    [0x3a, 0x2d, 0x55], // #3a2d55 roof dark
  MID1:     [0x4e, 0x3e, 0x72], // #4e3e72 roof mid
  MID2:     [0x63, 0x44, 0x71], // #634471 warm purple mid
  WOOD0:    [0x36, 0x1d, 0x33], // #361d33 dark wood
  WOOD1:    [0x4c, 0x25, 0x3e], // #4c253e maroon wood
  WOOD2:    [0x79, 0x3c, 0x4a], // #793c4a warm brown
  WOOD3:    [0xa7, 0x57, 0x47], // #a75747 bright terracotta wood
  PINK0:    [0x77, 0x1e, 0x5a], // #771e5a dark magenta
  PINK1:    [0xaa, 0x25, 0x6d], // #aa256d mid magenta
  PINK2:    [0xf5, 0x5b, 0xa6], // #f55ba6 neon pink
  PINK3:    [0xfd, 0xc7, 0xd8], // #fdc7d8 pastel pink highlight
  CYAN0:    [0x0b, 0x66, 0x6c], // #0b666c deep teal
  CYAN1:    [0x0c, 0x8a, 0x82], // #0c8a82 mid teal
  CYAN2:    [0x1f, 0xb3, 0xa8], // #1fb3a8 bright emerald-teal
  CYAN3:    [0x47, 0xf4, 0xe9], // #47f4e9 electric neon cyan
  CYAN4:    [0xae, 0xfb, 0xf3], // #aefbf3 ice cyan highlight
  AMBER:    [0xc0, 0x88, 0x48], // #c08848 warm brass-amber
  PURP1:    [0xa0, 0x70, 0xe0], // #a070e0 neon violet
  PURP2:    [0xcd, 0xac, 0xfa], // #cdacfa soft lavender
  GOLD1:    [0xf3, 0xa7, 0x0c], // #f3a70c deep gold
  GOLD2:    [0xfd, 0xd6, 0x36], // #fdd636 bright star gold
  SILV1:    [0x87, 0x86, 0x9a], // #87869a steel gray
  SILV2:    [0xb9, 0xb8, 0xc6], // #b9b8c6 bright silver
  WHITE:    [0xf5, 0xf3, 0xf0], // #f5f3f0 warm cream white
  ROSE:     [0xf7, 0x77, 0xbb], // #f777bb jewel rose pink
  RED:      [0xd6, 0x3b, 0x3d], // #d63b3d alert crimson
  PEACH:    [0xed, 0xaa, 0x78], // #edaa78 soft warm peach
  ORANGE:   [0xd8, 0x6b, 0x38], // #d86b38 flame orange
  RUST:     [0xa3, 0x44, 0x37], // #a34437 deep crimson-orange
  CORAL:    [0xdd, 0x69, 0x6b], // #dd696b warm coral
  CREAM:    [0xf9, 0xd7, 0xa9], // #f9d7a9 warm parchment cream
  CROW0:    [0x3a, 0x38, 0x74], // #3a3874 crow dark indigo
  CROW1:    [0x4d, 0x4b, 0x94], // #4d4b94 crow mid indigo
  CROW2:    [0x67, 0x72, 0xb6], // #6772b6 crow blue-violet highlight
  // v2 26 curated ramp colors (rows 39..64)
  SKIN0:    [0xfd, 0xe6, 0xc8], // #fde6c8 bright warm skin / Siamese cream
  SKIN1:    [0xf2, 0xbc, 0x94], // #f2bc94 soft peach skin mid
  SKIN2:    [0xd6, 0x8e, 0x6b], // #d68e6b warm skin shadow
  FAWN1:    [0xba, 0x9a, 0x82], // #ba9a82 warm fawn fur mid
  FAWN0:    [0x91, 0x70, 0x5e], // #91705e warm seal-taupe fur shade
  CHOC0:    [0x24, 0x17, 0x1c], // #24171c espresso chocolate dark
  CHOC1:    [0x3d, 0x26, 0x24], // #3d2624 dark roast mahogany
  CHOC2:    [0x57, 0x38, 0x2e], // #57382e rich walnut brown
  CHOC3:    [0x73, 0x4b, 0x36], // #734b36 warm chestnut leather
  BRASS0:   [0x96, 0x64, 0x3c], // #96643c bronze ochre mid
  BRASS1:   [0xb8, 0x82, 0x40], // #b88240 antique brass bright
  OLIVEBR:  [0x7b, 0x5e, 0x2e], // #7b5e2e tarnished antique brass
  BURG0:    [0x59, 0x19, 0x28], // #591928 deep burgundy shadow
  BURG1:    [0x8c, 0x23, 0x38], // #8c2338 velvet burgundy vest
  BURG2:    [0xbd, 0x36, 0x4a], // #bd364a bright ruby crimson
  CHAR0:    [0x1d, 0x1e, 0x28], // #1d1e28 charcoal ink
  CHAR1:    [0x34, 0x36, 0x42], // #343642 dark charcoal fur
  CHAR2:    [0x50, 0x52, 0x5e], // #50525e mid slate gray fur
  CHAR3:    [0x6c, 0x71, 0x82], // #6c7182 bright pewter gray
  NAVY0:    [0x22, 0x34, 0x4d], // #22344d deep maritime navy
  NAVY1:    [0x39, 0x55, 0x78], // #395578 steel sea-blue highlight
  EMER0:    [0x18, 0x4a, 0x3d], // #184a3d deep botanical emerald
  EMER1:    [0x2b, 0x78, 0x5c], // #2b785c mid botanical emerald
  EMER2:    [0x52, 0xb8, 0x8a], // #52b88a bright mint emerald
  BLUSH:    [0xf0, 0x8c, 0xb4], // #f08cb4 soft rose cheek blush
  SKY:      [0x62, 0xc4, 0xe8], // #62c4e8 sapphire sky cyan highlight
};

export function loadPaletteHexSet(projectSlug = 'crow-hoard') {
  const palPath = path.resolve(import.meta.dirname, '..', '..', 'projects', projectSlug, 'design', 'gdd', 'art', 'palette.hex');
  if (fs.existsSync(palPath)) {
    const hexes = fs.readFileSync(palPath, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim().toLowerCase())
      .filter((line) => /^[0-9a-f]{6}$/.test(line))
      .map((hex) => parseInt(hex, 16));
    if (hexes.length > 0) return new Set(hexes);
  }
  return new Set(Object.values(PAL).map(([r, g, b]) => ((r << 16) | (g << 8) | b)));
}

export const VALID_HEX_SET = loadPaletteHexSet();

export class PixelCanvas {
  constructor(w = FRAME_W, h = FRAME_H) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  px(x, y, col) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!col || !this.inBounds(ix, iy)) return;
    const i = (iy * this.w + ix) * 4;
    this.data[i] = col[0];
    this.data[i + 1] = col[1];
    this.data[i + 2] = col[2];
    this.data[i + 3] = 255;
  }

  pxIfEmpty(x, y, col) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!col || !this.inBounds(ix, iy)) return;
    const i = (iy * this.w + ix) * 4;
    if (this.data[i + 3] === 0) {
      this.data[i] = col[0];
      this.data[i + 1] = col[1];
      this.data[i + 2] = col[2];
      this.data[i + 3] = 255;
    }
  }

  clearPx(x, y) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return;
    const i = (iy * this.w + ix) * 4;
    this.data[i] = 0;
    this.data[i + 1] = 0;
    this.data[i + 2] = 0;
    this.data[i + 3] = 0;
  }

  isOpaque(x, y) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (!this.inBounds(ix, iy)) return false;
    return this.data[(iy * this.w + ix) * 4 + 3] >= 128;
  }

  fillRect(x, y, w, h, col) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.px(x + dx, y + dy, col);
      }
    }
  }

  strokeRect(x, y, w, h, col, thick = 1) {
    for (let t = 0; t < thick; t++) {
      for (let dx = 0; dx < w; dx++) {
        this.px(x + dx, y + t, col);
        this.px(x + dx, y + h - 1 - t, col);
      }
      for (let dy = 0; dy < h; dy++) {
        this.px(x + t, y + dy, col);
        this.px(x + w - 1 - t, y + dy, col);
      }
    }
  }

  line(x0, y0, x1, y1, col, thickness = 1) {
    let ix0 = Math.round(x0), iy0 = Math.round(y0);
    const ix1 = Math.round(x1), iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    const half = Math.floor(thickness / 2);
    while (true) {
      if (thickness <= 1) {
        this.px(ix0, iy0, col);
      } else {
        this.fillRect(ix0 - half, iy0 - half, thickness, thickness, col);
      }
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; ix0 += sx; }
      if (e2 < dx) { err += dx; iy0 += sy; }
    }
  }

  fillCircle(cx, cy, r, col) {
    const r2 = r * r;
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
        if (dx * dx + dy * dy <= r2 + 0.25) {
          this.px(cx + dx, cy + dy, col);
        }
      }
    }
  }

  strokeCircle(cx, cy, r, col, thick = 1.1) {
    const rOuter = (r + thick * 0.5) * (r + thick * 0.5);
    const rInner = Math.max(0, r - thick * 0.65) * Math.max(0, r - thick * 0.65);
    for (let dy = -Math.ceil(r) - 2; dy <= Math.ceil(r) + 2; dy++) {
      for (let dx = -Math.ceil(r) - 2; dx <= Math.ceil(r) + 2; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= rOuter && d2 >= rInner) {
          this.px(cx + dx, cy + dy, col);
        }
      }
    }
  }

  fillEllipse(cx, cy, rx, ry, col) {
    for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
      for (let dx = -Math.ceil(rx); dx <= Math.ceil(rx); dx++) {
        const v = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (v <= 1.04) {
          this.px(cx + dx, cy + dy, col);
        }
      }
    }
  }

  // Solid 2-color dithered ellipse (ZERO transparent holes -> 1 clean SetWindowRgn polygon & crisp on white desktops!)
  fillColorDitherEllipse(cx, cy, rx, ry, colBase, colHi, phase = 0) {
    for (let dy = -Math.ceil(ry); dy <= Math.ceil(ry); dy++) {
      for (let dx = -Math.ceil(rx); dx <= Math.ceil(rx); dx++) {
        const v = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (v <= 1.04) {
          const hi = (((cx + dx + cy + dy + phase) & 1) === 0);
          this.px(cx + dx, cy + dy, hi ? colHi : colBase);
        }
      }
    }
  }

  strokeEllipse(cx, cy, rx, ry, col, thick = 0.42) {
    for (let dy = -Math.ceil(ry) - 2; dy <= Math.ceil(ry) + 2; dy++) {
      for (let dx = -Math.ceil(rx) - 2; dx <= Math.ceil(rx) + 2; dx++) {
        const v = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
        if (v <= 1.0 + thick && v >= 1.0 - thick) {
          this.px(cx + dx, cy + dy, col);
        }
      }
    }
  }

  fillTri(x0, y0, x1, y1, x2, y2, col) {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1, y2)));
    const edge = (ax, ay, bx, by, px, py) => (px - ax) * (by - ay) - (py - ay) * (bx - ax);
    const area = edge(x0, y0, x1, y1, x2, y2);
    if (Math.abs(area) < 0.01) return;
    const s = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = edge(x1, y1, x2, y2, x + 0.5, y + 0.5) * s;
        const w1 = edge(x2, y2, x0, y0, x + 0.5, y + 0.5) * s;
        const w2 = edge(x0, y0, x1, y1, x + 0.5, y + 0.5) * s;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          this.px(x, y, col);
        }
      }
    }
  }

  // Solid 2-color dithered triangle (ZERO transparent holes -> 1 clean polygon & luminous on BOTH light & dark desktops!)
  fillColorDitherTri(x0, y0, x1, y1, x2, y2, colBase, colHi, phase = 0) {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(this.w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(this.h - 1, Math.ceil(Math.max(y0, y1, y2)));
    const edge = (ax, ay, bx, by, px, py) => (px - ax) * (by - ay) - (py - ay) * (bx - ax);
    const area = edge(x0, y0, x1, y1, x2, y2);
    if (Math.abs(area) < 0.01) return;
    const s = area > 0 ? 1 : -1;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = edge(x1, y1, x2, y2, x + 0.5, y + 0.5) * s;
        const w1 = edge(x2, y2, x0, y0, x + 0.5, y + 0.5) * s;
        const w2 = edge(x0, y0, x1, y1, x + 0.5, y + 0.5) * s;
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          this.px(x, y, (((x + y + phase) & 1) === 0) ? colHi : colBase);
        }
      }
    }
  }

  stamp(rows, x, y, colorMap, addOutline = true, scale = 1) {
    const h = rows.length;
    const w = rows[0].length;
    if (addOutline) {
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      for (let ry = 0; ry < h; ry++) {
        for (let rx = 0; rx < w; rx++) {
          const ch = rows[ry][rx];
          if (!colorMap[ch]) continue;
          for (const [dx, dy] of dirs) {
            const nx = rx + dx;
            const ny = ry + dy;
            const nch = (ny >= 0 && ny < h && nx >= 0 && nx < w) ? rows[ny][nx] : '.';
            if (!colorMap[nch]) {
              for (let sy = 0; sy < scale; sy++) {
                for (let sx = 0; sx < scale; sx++) {
                  this.pxIfEmpty(x + rx * scale + dx + sx, y + ry * scale + dy + sy, PAL.OUTLINE);
                }
              }
            }
          }
        }
      }
    }
    for (let ry = 0; ry < h; ry++) {
      for (let rx = 0; rx < w; rx++) {
        const col = colorMap[rows[ry][rx]];
        if (!col) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            this.px(x + rx * scale + sx, y + ry * scale + sy, col);
          }
        }
      }
    }
  }

  outlineAll(outlineCol = PAL.OUTLINE) {
    const snap = new Uint8Array(this.data);
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (snap[(y * this.w + x) * 4 + 3] >= 128) continue;
        for (const [dx, dy] of dirs) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < this.w && ny < this.h) {
            if (snap[(ny * this.w + nx) * 4 + 3] >= 128) {
              this.px(x, y, outlineCol);
              break;
            }
          }
        }
      }
    }
  }

  blit(src, ox = 0, oy = 0) {
    for (let y = 0; y < src.h; y++) {
      for (let x = 0; x < src.w; x++) {
        const si = (y * src.w + x) * 4;
        if (src.data[si + 3] < 128) continue;
        const dx = x + ox, dy = y + oy;
        if (!this.inBounds(dx, dy)) continue;
        const di = (dy * this.w + dx) * 4;
        this.data[di] = src.data[si];
        this.data[di + 1] = src.data[si + 1];
        this.data[di + 2] = src.data[si + 2];
        this.data[di + 3] = 255;
      }
    }
  }

  // Find all 4-connected opaque islands and return their pixel lists
  connectedIslands() {
    const visited = new Uint8Array(this.w * this.h);
    const islands = [];
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const idx = y * this.w + x;
        if (visited[idx] || this.data[idx * 4 + 3] < 128) continue;
        const q = [[x, y]];
        visited[idx] = 1;
        const comp = [];
        while (q.length > 0) {
          const [cx, cy] = q.pop();
          comp.push([cx, cy]);
          for (const [dx, dy] of dirs) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) continue;
            const nIdx = ny * this.w + nx;
            if (!visited[nIdx] && this.data[nIdx * 4 + 3] >= 128) {
              visited[nIdx] = 1;
              q.push([nx, ny]);
            }
          }
        }
        islands.push(comp);
      }
    }
    return islands;
  }

  clearRect(x, y, w, h) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.clearPx(x + dx, y + dy);
      }
    }
  }
}

// Chunky outlined 4-point sparkle star (>= 5x5 solid island, zero 1px debris, 100% readable on both backgrounds)
export function drawSparkle(cv, cx, cy, colCore, colTip, big = false) {
  const tmp = new PixelCanvas(cv.w, cv.h);
  if (big) {
    tmp.fillRect(cx - 1, cy - 1, 3, 3, colCore);
    tmp.px(cx, cy, PAL.WHITE);
    tmp.px(cx - 2, cy, colTip); tmp.px(cx + 2, cy, colTip);
    tmp.px(cx, cy - 2, colTip); tmp.px(cx, cy + 2, colTip);
    tmp.px(cx - 3, cy, colTip); tmp.px(cx + 3, cy, colTip);
    tmp.px(cx, cy - 3, colTip); tmp.px(cx, cy + 3, colTip);
  } else {
    tmp.fillRect(cx - 1, cy - 1, 3, 3, colTip);
    tmp.px(cx, cy, PAL.WHITE);
    tmp.px(cx - 2, cy, colCore); tmp.px(cx + 2, cy, colCore);
    tmp.px(cx, cy - 2, colCore); tmp.px(cx, cy + 2, colCore);
  }
  tmp.outlineAll();
  cv.blit(tmp);
}

// Chunky outlined heart (small 7x6 or medium 13x11)
export function drawHeart(cv, x, y, cMain, cHi, cShade, big = false) {
  const rows = big ? [
    '..111...111..',
    '.12211.11111.',
    '1221111111131',
    '1211111111131',
    '1111111111331',
    '.11111111331.',
    '..111111331..',
    '...1111331...',
    '....11331....',
    '.....131.....',
    '......3......',
  ] : [
    '.11.11.',
    '1211131',
    '1111131',
    '.11131.',
    '..131..',
    '...3...',
  ];
  cv.stamp(rows, x, y, { '1': cMain, '2': cHi, '3': cShade }, true);
}

// Continuous outlined 2px-3px ribbon arc along polyline points (ZERO dashed 1px fragments!)
export function drawRibbonArc(cv, pts, colMain, colHi = null, thickness = 2) {
  const tmp = new PixelCanvas(cv.w, cv.h);
  for (let i = 0; i < pts.length - 1; i++) {
    tmp.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], colMain, thickness);
  }
  if (colHi) {
    for (let i = 0; i < pts.length - 1; i++) {
      tmp.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], colHi, 1);
    }
  }
  tmp.outlineAll();
  cv.blit(tmp);
}

// Solid color-dithered luminous beam cone framed with crisp #0d0c27 perimeter (100% readable on white & dark, 1 clean polygon!)
export function drawBeamCone(cv, x0, y0, x1, y1, x2, y2, colBase, colHi, colRim, phase = 0) {
  const tmp = new PixelCanvas(cv.w, cv.h);
  tmp.fillColorDitherTri(x0, y0, x1, y1, x2, y2, colBase, colHi, phase);
  tmp.line(x0, y0, x1, y1, colRim, 1);
  tmp.line(x0, y0, x2, y2, colRim, 1);
  tmp.outlineAll(PAL.OUTLINE);
  cv.blit(tmp);
}

// =========================================================================
// HAND-CRAFTED MULTI-TONE NEON-NOIR PIXEL PROP BITMAPS (13x13 ~ 34x24)
// =========================================================================

export const PROPS = {
  // INTJ: Brass-Cyan Magnifying Lens (15x14)
  MAGNIFIER: [
    '....22222......',
    '..224443322....',
    '.24443333122...',
    '.24433311112...',
    '2443311111112..',
    '2433111111112..',
    '2331111111112..',
    '.21111111112...',
    '.2211111122....',
    '..222222255....',
    '........5655...',
    '.........5655..',
    '..........5655.',
    '...........555.',
  ],
  // ENTJ: Crimson-Gold Handheld Megaphone (18x14)
  MEGAPHONE: [
    '............222...',
    '..........221132..',
    '........22111132..',
    '......2211144132..',
    '....221114411132..',
    '..55111111111132..',
    '.565111111111132..',
    '.565111111111132..',
    '..55111111111132..',
    '....221113311132..',
    '.....56223331132..',
    '.....565..223332..',
    '.....565....222...',
    '.....555..........',
  ],
  // ENTJ: Royal Golden Crown (17x10)
  CROWN: [
    '........4........',
    '.4.....242.....4.',
    '242....222....242',
    '222...22322...222',
    '2222.2234322.2222',
    '22222222322222222',
    '21222222222222212',
    '21131223432213112',
    '.211111111111112.',
    '.111111111111111.',
  ],
  // ENTP s1/s3: Crisp Joker Playing Card (13x16)
  JOKER_CARD: [
    '.22222222222.',
    '2111111111112',
    '2131111111112',
    '2133114111112',
    '2111143411112',
    '2111434341112',
    '2111333331112',
    '2111133311112',
    '2111113111112',
    '2111411141112',
    '2111111111112',
    '2111111113312',
    '2111111111312',
    '2111111111112',
    '.22222222222.',
  ],
  // ENTP s2: Neon Trickster Chess Knight (15x17)
  CHESS_KNIGHT: [
    '.....2222......',
    '....2344322....',
    '...234333322...',
    '..23335333332..',
    '.2333333322332.',
    '.233322222.232.',
    '..222..233222..',
    '......234332...',
    '.....2343322...',
    '....2343332....',
    '....2333332....',
    '...233333322...',
    '...222222222...',
    '..24444444442..',
    '.2111111111112.',
    '.2222222222222.',
  ],
  // INFJ s3: Large Ornate Crystal Fortune Orb on Gold Cradle (19x20)
  CRYSTAL_ORB: [
    '.....222222222.....',
    '...2233455433322...',
    '..233455543331132..',
    '.23345543333111332.',
    '.23454333343111132.',
    '2334333334543111132',
    '2333333333433111132',
    '2333333333331111132',
    '2333333333111111132',
    '.23333331111111132.',
    '.23333111111111332.',
    '..231111111111132..',
    '...2211111111122...',
    '..666222222222666..',
    '.67777666666677776.',
    '..667777777777766..',
    '....66677777666....',
    '...6777777777776...',
    '..666666666666666..',
  ],
  // INFP: Open Cream Pixel Diary (20x11)
  DIARY: [
    '..3333333..3333333..',
    '.311111113311111113.',
    '31122221133114441113',
    '31111111133111111113',
    '31122211133114444113',
    '31111111133111111113',
    '31122221133114411113',
    '31111111133111111113',
    '31111111133111111113',
    '35555555533555555553',
    '.333333333333333333.',
  ],
  // INFP: Neon Magenta Feather Quill (11x12)
  QUILL: [
    '.......222.',
    '......23322',
    '.....23322.',
    '....23322..',
    '...23222...',
    '...2221....',
    '..2221.....',
    '..221......',
    '.211.......',
    '.11........',
    '14.........',
    '4..........',
  ],
  // ENFP s1: Striped Conical Party Popper (15x14)
  POPPER: [
    '.........2222..',
    '........244322.',
    '.......24322322',
    '......232211232',
    '.....221122322.',
    '....211224222..',
    '...212244222...',
    '..22244222.....',
    '.2124222.......',
    '.21122.........',
    '21122..........',
    '2222...........',
    '22.............',
  ],
  // ENFP s2: Unfurling Parchment Treasure Map (24x20)
  TREASURE_MAP: [
    '.3333333333333333333333.',
    '322222222222222222222223',
    '321111111111111111111123',
    '.3111111111111111111113.',
    '.3114411111111111111113.',
    '.3144441111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111111113.',
    '.3111111111111111441113.',
    '.3111111111111114444113.',
    '.3111111111111111111113.',
    '321111111111111111111123',
    '322222222222222222222223',
    '.3333333333333333333333.',
  ],
  // ENFJ s3: Golden Inspiration Beacon Torch Staff (13x24)
  TORCH: [
    '......4......',
    '.....454.....',
    '....34543....',
    '...3455543...',
    '...3345433...',
    '....33433....',
    '..222222222..',
    '.23333333332.',
    '..222333222..',
    '....23332....',
    '.....232.....',
    '.....212.....',
    '.....232.....',
    '.....212.....',
    '.....232.....',
    '.....212.....',
    '.....232.....',
    '.....212.....',
    '.....232.....',
    '.....212.....',
    '....23332....',
    '....22222....',
  ],
  // ISTJ s1: Heavy Brass-Steel Vault Padlock Body (20x16) - shackle drawn dynamically!
  VAULT_LOCK: [
    '.222222222222222222.',
    '23333333333333333332',
    '23444444444444444432',
    '23433333555533333432',
    '23433355666655333432',
    '23433566111166533432',
    '23433561177116533432',
    '23433561177116533432',
    '23433566111166533432',
    '23433355666655333432',
    '23433333555533333432',
    '23333333333333333332',
    '22222222222222222222',
    '.222222222222222222.',
  ],
  // ISTJ s3 f0: Small Pointed Shield Core (11x12)
  MINI_SHIELD: [
    '..2222222..',
    '.233433132.',
    '23443311132',
    '23433311132',
    '23333311132',
    '.233331132.',
    '.233311132.',
    '..2331132..',
    '...23132...',
    '....232....',
    '.....2.....',
  ],
  // ISTJ s3 f1: Medium Hexagonal Shield (15x17)
  MED_SHIELD: [
    '....2222222....',
    '..22333333322..',
    '.2334433311332.',
    '233443333111332',
    '234433333111132',
    '234333333111132',
    '233333333111132',
    '233333333111132',
    '.2333333311132.',
    '.2333333111132.',
    '..23333311132..',
    '...233311132...',
    '....2331132....',
    '.....23132.....',
    '......232......',
    '.......2.......',
  ],
  // ISTJ s3 f2-f5: Large Heroic Hexagonal Fortress Shield (21x23)
  AEGIS_SHIELD: [
    '......222222222......',
    '....2233333333322....',
    '..22334433333113322..',
    '.2334443333331111332.',
    '233443333333311111332',
    '234433333333311111132',
    '234333333333311111132',
    '233333333333311111132',
    '233333333333311111132',
    '233333333333311111132',
    '233333333333311111132',
    '233333333333311111132',
    '.2333333333331111132.',
    '.2333333333311111132.',
    '..23333333311111132..',
    '...233333311111132...',
    '....2333311111132....',
    '.....23311111132.....',
    '......231111132......',
    '.......2311132.......',
    '........23132........',
    '.........232.........',
    '..........2..........',
  ],
  // ISFJ s1: Cozy Heart-Marked Folded Blanket & Care Basket (21x15)
  COMFORT_KIT: [
    '....4444444444444....',
    '..44555555555555544..',
    '.4555555555555555554.',
    '455555555555555555554',
    '222222222222222222222',
    '211111111111111111112',
    '211111331113311111112',
    '211113333133331111112',
    '211113333333331111112',
    '211111333333311111112',
    '211111133333111111112',
    '211111113331111111112',
    '211111111311111111112',
    '222222222222222222222',
  ],
  // ISFJ s3: Steaming Warm Porcelain Mug (15x11) - steam drawn dynamically!
  TEACUP: [
    '.2222222222....',
    '21133333311222.',
    '211111111112..2',
    '211155511112..2',
    '21115551111222.',
    '211115111112...',
    '.2111111112....',
    '..22222222.....',
    '333333333333...',
  ],
  // ISFJ: Warm Vintage Oil Lantern (13x14)
  OIL_LANTERN: [
    '.....222.....',
    '....2...2....',
    '...2222222...',
    '..233333332..',
    '..244555442..',
    '..245666542..',
    '..245666542..',
    '..245565542..',
    '..244555442..',
    '..233444332..',
    '..222222222..',
    '...2111112...',
    '..221111122..',
    '..222222222..',
  ],
  // ESTJ: Oversized Brass-Crimson Pocket Watch / Stopwatch (17x14)
  POCKET_WATCH: [
    '......22222......',
    '.....2.....2.....',
    '.......222.......',
    '....222333222....',
    '..2233111113322..',
    '.231111151111132.',
    '.231111151111132.',
    '23111111511111132',
    '23111111555111132',
    '23111111511111132',
    '.231111111111132.',
    '.231111111111132.',
    '..2233111113322..',
    '....222333222....',
  ],
  // ESTJ s3: Heavy Crimson-Gold Executive Approval Stamp (19x16)
  APPROVAL_STAMP: [
    '......3333333......',
    '.....344444443.....',
    '.....344222443.....',
    '......3444443......',
    '.......32223.......',
    '.......32223.......',
    '......3222223......',
    '....33222222233....',
    '..334444444444433..',
    '.34444444444444443.',
    '3111111111111111113',
    '3155555555555555513',
    '3111111111111111113',
    '.33333333333333333.',
  ],
  // ESFJ s2/s3: Pink-Ribboned Treat / Gift Box (17x15)
  GIFT_BOX: [
    '...444.....444...',
    '..45554...45554..',
    '...45544444554...',
    '....445555544....',
    '.222224555422222.',
    '23333345554333332',
    '22222245554222222',
    '.211114555411112.',
    '.211114555411112.',
    '.211114555411112.',
    '.211114555411112.',
    '.211114555411112.',
    '.211114555411112.',
    '.222222222222222.',
  ],
  // ESFJ s1: Golden Welcome Bell (13x11)
  BELL: [
    '.....222.....',
    '....23332....',
    '...2344332...',
    '...2343332...',
    '..234333332..',
    '..233333332..',
    '.23333333332.',
    '2333333333332',
    '2222222222222',
    '.....232.....',
    '......2......',
  ],
  // ISTP s1/s2: Crisp Pixel-Symmetric Clean Gear Templates (0 deg & 45 deg - ZERO broken rotation pixels!)
  GEAR_L_0: [
    '......333......',
    '......232......',
    '..22.22322.22..',
    '.2322223222232.',
    '.2223322233222.',
    '..22344444322..',
    '322244555442223',
    '333345565543333',
    '322244555442223',
    '..22344444322..',
    '.2223322233222.',
    '.2322223222232.',
    '..22.22322.22..',
    '......232......',
    '......333......',
  ],
  GEAR_L_45: [
    '....32...23....',
    '...332...233...',
    '...222222222...',
    '.3222333332223.',
    '332234444432233',
    '..23445554432..',
    '..23455655432..',
    '..23456665432..',
    '..23455655432..',
    '..23445554432..',
    '332234444432233',
    '.3222333332223.',
    '...222222222...',
    '...332...233...',
    '....32...23....',
  ],
  GEAR_S_0: [
    '....333....',
    '....232....',
    '.222232222.',
    '.223444322.',
    '32345654323',
    '33346664333',
    '32345654323',
    '.223444322.',
    '.222232222.',
    '....232....',
    '....333....',
  ],
  GEAR_S_45: [
    '..32...23..',
    '.332222233.',
    '..2233322..',
    '.223444322.',
    '.234565432.',
    '.234666432.',
    '.234565432.',
    '.223444322.',
    '..2233322..',
    '.332222233.',
    '..32...23..',
  ],
  // ISTP: Steel Mechanic Wrench (17x14)
  WRENCH: [
    '..........2222...',
    '.........233322..',
    '........233..22..',
    '........233......',
    '........233222...',
    '.......2333332...',
    '......2333222....',
    '.....23322.......',
    '....23322........',
    '...23322.........',
    '..23322..........',
    '.23322...........',
    '23422............',
    '222..............',
  ],
  // ISTP: Cool Reflective Pixel Shades (16x5)
  SHADES: [
    '1111111111111111',
    '1234221112342211',
    '1223221112232211',
    '.12221....12221.',
    '..111......111..',
  ],
  // ISTP s3: Master Mechanic's Cyan-Gold Hover Drone Gadget (21x13)
  HOVER_DRONE: [
    '.4444...........4444.',
    '...2.............2...',
    '..222..2222222..222..',
    '.2333223355533223332.',
    '233113335666533311332',
    '233113356777653311332',
    '233333335666533333332',
    '.2222222355532222222.',
    '....232..222..232....',
    '...25552.....25552...',
  ],
  // ISFP: Wooden Artist Palette with Neon Paint Dabs (18x11)
  PALETTE: [
    '....22222222......',
    '..221111111122....',
    '.21133114411112...',
    '2113331444155112..',
    '2111111111155512..',
    '2116611111111112..',
    '2166611111..1112..',
    '211111111....112..',
    '.21111111111112...',
    '..221111111122....',
    '....22222222......',
  ],
  // ISFP s2: Standing Wooden Pixel Easel (26x24)
  EASEL_FRAME: [
    '............22............',
    '...........2112...........',
    '..2222222222222222222222..',
    '..2333333333333333333332..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..23..................32..',
    '..2333333333333333333332..',
    '.222222222222222222222222.',
    '......212...22...212......',
    '.....212....22....212.....',
    '....212.....22.....212....',
    '...212......22......212...',
    '..212................212..',
    '.212..................212.',
  ],
  // ESTP s3: Neon Turbo Hoverboard Deck (34x8)
  HOVERBOARD: [
    '....22222222222222222222222222....',
    '..22333444444444444444444433322...',
    '22334455555555555555555555443322..',
    '233111111111111111111111111111332.',
    '.2233333333333333333333333333322..',
    '...222444222..........222444222...',
    '.....25552..............25552.....',
  ],
  // ESFP: Glowing Handheld Stage Microphone (11x13)
  STAGE_MIC: [
    '...22222...',
    '..2344332..',
    '.234433332.',
    '.234333332.',
    '.233333332.',
    '..2555552..',
    '...21112...',
    '...21612...',
    '...21112...',
    '....212....',
    '....212....',
    '....212....',
    '....222....',
  ],
  // ESFP: Overhead Spinning Disco Mirrorball (15x13)
  DISCO_BALL: [
    '.......5.......',
    '.......5.......',
    '.....11111.....',
    '...112343211...',
    '..12342124321..',
    '.1242143412421.',
    '.1321421241231.',
    '.1214324234121.',
    '.1321421241231.',
    '.1242143412421.',
    '..12342124321..',
    '...112343211...',
    '.....11111.....',
  ],
  // EUREKA Lightbulb (13x12)
  LIGHTBULB: [
    '....22222....',
    '..223343322..',
    '.23344443332.',
    '.23443344332.',
    '.23432223432.',
    '.23333233332.',
    '..233323332..',
    '...2333332...',
    '...2555552...',
    '....56665....',
    '....55555....',
    '.....555.....',
  ],
};

// Save a 2-row x 6-frame sheet (672x128) with STRICT pixel, margin, and SetWindowRgn connected-island audits!
export function saveSpriteSheet(outPath, bgFrames, fgFrames) {
  const sheet = new PixelCanvas(SHEET_W, SHEET_H);
  const name = path.basename(outPath);
  let maxIslands = 0;

  for (let f = 0; f < FRAMES; f++) {
    for (const [layerName, cv] of [['bg', bgFrames[f]], ['fg', fgFrames[f]]]) {
      // 1. Safe margin audit: x in [3..108], y in [3..63] (strictly zero edge clipping!)
      for (let y = 0; y < cv.h; y++) {
        for (let x = 0; x < cv.w; x++) {
          if (cv.data[(y * cv.w + x) * 4 + 3] < 128) continue;
          if (x < 3 || x > FRAME_W - 4 || y < 3) {
            throw new Error(`${name} f${f} ${layerName}: safe-margin violation at (${x},${y})! Keep x in [3..108], y in [3..63].`);
          }
        }
      }
      // 2. Connected-island audit: ZERO tiny isolated <6px dust fragments (SetWindowRgn clean!)
      const islands = cv.connectedIslands();
      if (islands.length > maxIslands) maxIslands = islands.length;
      for (const comp of islands) {
        if (comp.length < 6) {
          const [ix, iy] = comp[0];
          throw new Error(`${name} f${f} ${layerName}: isolated ${comp.length}px debris at (${ix},${iy})! Minimum island size is 6px.`);
        }
      }
    }
    sheet.blit(bgFrames[f], f * FRAME_W, 0);
    sheet.blit(fgFrames[f], f * FRAME_W, FRAME_H);
  }

  // 3. Binary alpha (0 or 255) & 100% 38-color palette.hex compliance audit
  let offPalette = 0;
  let semiAlpha = 0;
  for (let i = 0; i < sheet.data.length; i += 4) {
    const a = sheet.data[i + 3];
    if (a === 0) continue;
    if (a !== 255) semiAlpha++;
    const hex = (sheet.data[i] << 16) | (sheet.data[i + 1] << 8) | sheet.data[i + 2];
    if (!VALID_HEX_SET.has(hex)) offPalette++;
  }
  if (offPalette > 0 || semiAlpha > 0) {
    throw new Error(`${name} failed pixel audit: offPalette=${offPalette}, semiAlpha=${semiAlpha}`);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, encodePng({ width: SHEET_W, height: SHEET_H, data: sheet.data }));
  return { width: SHEET_W, height: SHEET_H, maxIslands };
}

export function loadSpriteCanvas(pngPath) {
  const { width, height, data } = decodePng(fs.readFileSync(pngPath), pngPath);
  const cv = new PixelCanvas(width, height);
  cv.data.set(data);
  return cv;
}

export function writeUpscaledPng(outPath, srcCanvas, scale = 2) {
  const w = srcCanvas.w * scale;
  const h = srcCanvas.h * scale;
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < srcCanvas.h; y++) {
    for (let x = 0; x < srcCanvas.w; x++) {
      const si = (y * srcCanvas.w + x) * 4;
      for (let sy = 0; sy < scale; sy++) {
        for (let sx = 0; sx < scale; sx++) {
          const di = ((y * scale + sy) * w + (x * scale + sx)) * 4;
          out[di] = srcCanvas.data[si];
          out[di + 1] = srcCanvas.data[si + 1];
          out[di + 2] = srcCanvas.data[si + 2];
          out[di + 3] = srcCanvas.data[si + 3];
        }
      }
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, encodePng({ width: w, height: h, data: out }));
}
