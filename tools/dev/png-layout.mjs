// 사용법: node tools/dev/png-layout.mjs <배치 json> <낼 png> [배율] 생성한 조각 그림들을 칸 격자로 줄인 뒤 한 장으로 이어 붙인다. 배경처럼 한 장으로 격자가 안 맞는 그림을 조각으로 뽑았을 때 쓴다. 낸 그림은 npm run art -- prep <slug> <id> --kind <종류> --src <낼 png> --cell <배율> 로 넣는다
// 배치 json: { "size": [w, h], "palette": "<palette.hex 경로, 없어도 된다>", "sources": { "<이름>": { "file": "<png>", "cell": "17.3x20.1" } }, "ops": [ ... ] }
// ops 의 항목: { "fill": "rrggbb", "to": [x, y, w, h] } 또는 { "src": "<이름>", "from": [x, y, w, h], "to": [x, y], "width": 가로로 채울 폭, "height": 세로로 늘릴 높이(줄을 되풀이한다), "mirror": 가로로 되풀이할 때 번갈아 뒤집기, "shift": 가로 시작 자리, "flip": 좌우 뒤집기, "key": "rrggbb"(이 색은 안 그린다) }. from 과 to 는 칸 격자의 좌표다
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeImage, mapToPalette, parseCell, parsePalette, prepImage } from '../lib/pixelgrid.mjs';
import { decodePng, encodePng } from '../lib/png.mjs';

const [specFile, to, scaleArg] = process.argv.slice(2);
if (!specFile || !to) {
  console.error('사용법: node tools/dev/png-layout.mjs <배치 json> <낼 png> [배율]');
  process.exit(2);
}
const scale = scaleArg ? Number(scaleArg) : 1;
if (!Number.isInteger(scale) || scale < 1) {
  console.error('배율은 1 이상의 정수다');
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specFile, 'utf8'));
const palette = spec.palette ? parsePalette(readFileSync(spec.palette, 'utf8'), spec.palette) : null;
const whole = { kind: 'piece', width: 1e6, height: 1e6, mode: 'sprite', anchor: 'center' };
const sources = {};
const report = {};
for (const [name, source] of Object.entries(spec.sources ?? {})) {
  const result = prepImage(decodePng(readFileSync(source.file), source.file), { kind: whole, palette, cell: source.cell ? parseCell(source.cell) : null });
  sources[name] = result.image;
  report[name] = { cell: result.cell, grid: { width: result.image.width, height: result.image.height } };
}

const [width, height] = spec.size;
const out = makeImage(width, height);
const put = (x, y, r, g, b) => {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const at = (y * width + x) * 4;
  out.data[at] = r;
  out.data[at + 1] = g;
  out.data[at + 2] = b;
  out.data[at + 3] = 255;
};
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

spec.ops.forEach((op, index) => {
  if (op.fill) {
    const [r, g, b] = rgb(op.fill);
    const [x0, y0, w, h] = op.to;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) put(x, y, r, g, b);
    return;
  }
  const src = sources[op.src];
  if (!src) {
    console.error(`ops[${index}]: sources 에 ${op.src} 가 없다`);
    process.exit(2);
  }
  const [fx, fy, fw, fh] = op.from ?? [0, 0, src.width, src.height];
  if (fx < 0 || fy < 0 || fw < 1 || fh < 1 || fx + fw > src.width || fy + fh > src.height) {
    console.error(`ops[${index}]: from 이 ${op.src}(${src.width}x${src.height}) 밖이다: ${[fx, fy, fw, fh]}`);
    process.exit(2);
  }
  const [tx, ty] = op.to;
  const tw = op.width ?? fw;
  const th = op.height ?? fh;
  const key = op.key ? rgb(op.key) : null;
  for (let j = 0; j < th; j++) {
    const sy = fy + Math.min(fh - 1, Math.floor((j * fh) / th));
    for (let i = 0; i < tw; i++) {
      let u = (((i + (op.shift ?? 0)) % (fw * 2)) + fw * 2) % (fw * 2);
      if (u >= fw) u = op.mirror ? fw * 2 - 1 - u : u - fw;
      if (op.flip) u = fw - 1 - u;
      const at = (sy * src.width + fx + u) * 4;
      if (src.data[at + 3] === 0) continue;
      const [r, g, b] = [src.data[at], src.data[at + 1], src.data[at + 2]];
      if (key && r === key[0] && g === key[1] && b === key[2]) continue;
      put(tx + i, ty + j, r, g, b);
    }
  }
});

const mapped = palette ? mapToPalette(out, palette) : out;
const big = makeImage(width * scale, height * scale);
for (let y = 0; y < big.height; y++) {
  for (let x = 0; x < big.width; x++) {
    const at = (Math.floor(y / scale) * width + Math.floor(x / scale)) * 4;
    big.data.set(mapped.data.subarray(at, at + 4), (y * big.width + x) * 4);
  }
}
mkdirSync(path.dirname(path.resolve(to)), { recursive: true });
writeFileSync(to, encodePng(big));
console.log(JSON.stringify({ file: to, size: { width: big.width, height: big.height }, sources: report }));
