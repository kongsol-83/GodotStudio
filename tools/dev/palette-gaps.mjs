// 사용법: node tools/dev/palette-gaps.mjs <slug> [png] [개수] [칸 크기] 그림의 칸 격자 색 가운데 팔레트(design/gdd/art/palette.hex)에서 먼 색을 칸 수와 함께 낸다. 팔레트에 손으로 더할 소수 색을 찾을 때 쓴다. png 를 안 주면 기준 이미지다
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cellColors, edgeProfile, findCell, gridLines, oklab, parseCell, parsePalette, thresholdAlpha } from '../lib/pixelgrid.mjs';
import { decodePng } from '../lib/png.mjs';
import { requireProject } from '../lib/project.mjs';

const [slug, fromArg, countArg, cellArg] = process.argv.slice(2);
if (!slug) {
  console.error('사용법: node tools/dev/palette-gaps.mjs <slug> [png] [개수] [칸 크기]');
  process.exit(2);
}
const p = requireProject(slug);
const paletteFile = path.join(p.gdd, 'art', 'palette.hex');
const from = fromArg && fromArg !== '-' ? path.resolve(fromArg) : path.join(p.gdd, 'art', 'style-anchor.png');
for (const file of [paletteFile, from]) {
  if (!existsSync(file)) {
    console.error(`파일이 없다: ${file}`);
    process.exit(2);
  }
}
const top = countArg ? Number(countArg) : 12;
const palette = parsePalette(readFileSync(paletteFile, 'utf8'), paletteFile);
const labs = palette.map((hex) => oklab(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)));
const img = thresholdAlpha(decodePng(readFileSync(from), from));
const cell = cellArg ? parseCell(cellArg) : findCell(img);
const grid = cellColors(img, gridLines(edgeProfile(img, 'x'), cell.x), gridLines(edgeProfile(img, 'y'), cell.y));

const buckets = new Map();
for (let i = 0; i < grid.data.length; i += 4) {
  if (grid.data[i + 3] === 0) continue;
  const key = ((grid.data[i] >> 4) << 8) | ((grid.data[i + 1] >> 4) << 4) | (grid.data[i + 2] >> 4);
  const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
  bucket.count++;
  for (let c = 0; c < 3; c++) bucket.sum[c] += grid.data[i + c];
  buckets.set(key, bucket);
}
const rows = [];
for (const bucket of buckets.values()) {
  const rgb = bucket.sum.map((v) => Math.round(v / bucket.count));
  const lab = oklab(...rgb);
  let nearest = 0;
  let least = Infinity;
  labs.forEach((q, index) => {
    const d = (q[0] - lab[0]) ** 2 + (q[1] - lab[1]) ** 2 + (q[2] - lab[2]) ** 2;
    if (d < least) {
      least = d;
      nearest = index;
    }
  });
  rows.push({ color: rgb.map((c) => c.toString(16).padStart(2, '0')).join(''), cells: bucket.count, nearest: palette[nearest], distance: Math.round(Math.sqrt(least) * 1000) / 1000 });
}
rows.sort((a, b) => b.distance * Math.sqrt(b.cells) - a.distance * Math.sqrt(a.cells));
console.log(JSON.stringify({ from, grid: { width: grid.width, height: grid.height }, palette: palette.length, gaps: rows.slice(0, top) }, null, 2));
