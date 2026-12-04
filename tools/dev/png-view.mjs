// 사용법: node tools/dev/png-view.mjs <png> <낼 png> [배율] [x,y,w,h] PNG 의 한 자리를 잘라 최근접으로 정수배 키운 그림을 낸다. 정리한 작은 그림을 눈으로 볼 때와 원본에서 시험용 조각을 떼어 낼 때 쓴다. 넷째 인자가 없으면 그림 전체다
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crop, makeImage } from '../lib/pixelgrid.mjs';
import { decodePng, encodePng } from '../lib/png.mjs';

const [from, to, scaleArg, rectArg] = process.argv.slice(2);
if (!from || !to) {
  console.error('사용법: node tools/dev/png-view.mjs <png> <낼 png> [배율] [x,y,w,h]');
  process.exit(2);
}
const scale = scaleArg ? Number(scaleArg) : 1;
if (!Number.isInteger(scale) || scale < 1) {
  console.error('배율은 1 이상의 정수다');
  process.exit(2);
}
let img = decodePng(readFileSync(from), from);
if (rectArg) {
  const [x, y, width, height] = rectArg.split(',').map(Number);
  if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > img.width || y + height > img.height) {
    console.error(`자를 자리가 그림(${img.width}x${img.height}) 밖이다: ${rectArg}`);
    process.exit(2);
  }
  img = crop(img, { x, y, width, height });
}
const out = makeImage(img.width * scale, img.height * scale);
for (let y = 0; y < out.height; y++) {
  for (let x = 0; x < out.width; x++) {
    const at = (Math.floor(y / scale) * img.width + Math.floor(x / scale)) * 4;
    out.data.set(img.data.subarray(at, at + 4), (y * out.width + x) * 4);
  }
}
mkdirSync(path.dirname(path.resolve(to)), { recursive: true });
writeFileSync(to, encodePng(out));
console.log(JSON.stringify({ file: to, from: { width: img.width, height: img.height }, size: { width: out.width, height: out.height } }));
