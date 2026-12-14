import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';

import {
  cellColors,
  cellDoubt,
  commonRun,
  coverRect,
  crop,
  edgeProfile,
  extractPalette,
  findCell,
  gridLines,
  makeImage,
  mapToPalette,
  medianCut,
  oklab,
  parseCell,
  parseKinds,
  parsePalette,
  prepImage,
  shrinkGrid,
  thresholdAlpha,
  usedRect,
} from '../tools/lib/pixelgrid.mjs';
import { decodePng, encodePng } from '../tools/lib/png.mjs';

const PALETTE = ['1a1626', 'e8622c', 'f6d7a8', '4a5ab0', '3f8f4f', 'fafafa'];
const rgb = (hex) => [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];

function seeded(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function setPixel(img, x, y, [r, g, b], a = 255) {
  img.data.set([r, g, b, a], (y * img.width + x) * 4);
}

function pixel(img, x, y) {
  return [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
}

// 팔레트 색을 무작위로 채운 칸 격자. null 은 투명한 칸이다
function logicalGrid(width, height, seed = 7, colors = PALETTE) {
  const random = seeded(seed);
  return Array.from({ length: height }, () => Array.from({ length: width }, () => colors[Math.floor(random() * colors.length)]));
}

// 칸 크기가 소수인 그림으로 키운다. 화소는 그 화소의 가운데가 든 칸의 색이다
function render(grid, cellX, cellY) {
  const img = makeImage(Math.round(grid[0].length * cellX), Math.round(grid.length * cellY));
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const hex = grid[Math.min(grid.length - 1, Math.floor((y + 0.5) / cellY))][Math.min(grid[0].length - 1, Math.floor((x + 0.5) / cellX))];
      if (hex) setPixel(img, x, y, rgb(hex));
    }
  }
  return img;
}

// 가장자리가 번지게 3x3 평균을 낸다. 알파도 같이 번진다
function blur(img) {
  const out = makeImage(img.width, img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
          const p = pixel(img, nx, ny);
          for (let c = 0; c < 3; c++) sum[c] += p[c] * p[3];
          sum[3] += p[3];
          count++;
        }
      }
      if (sum[3] > 0) setPixel(out, x, y, [0, 1, 2].map((c) => Math.round(sum[c] / sum[3])), Math.round(sum[3] / count));
    }
  }
  return out;
}

function gridOf(img) {
  return Array.from({ length: img.height }, (_, y) =>
    Array.from({ length: img.width }, (_, x) => {
      const p = pixel(img, x, y);
      return p[3] === 0 ? null : p.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('');
    }),
  );
}

// 큰 격자를 통째로 비교하면 실패 출력이 수천 줄이 된다. 어긋난 칸만 센다
function assertSameGrid(image, expected) {
  const actual = gridOf(image);
  assert.equal(`${image.width}x${image.height}`, `${expected[0].length}x${expected.length}`);
  const wrong = [];
  expected.forEach((row, y) => row.forEach((hex, x) => hex !== actual[y][x] && wrong.push(`(${x},${y}) ${actual[y][x]} != ${hex}`)));
  assert.equal(wrong.length, 0, `어긋난 칸 ${wrong.length}개: ${wrong.slice(0, 5).join(', ')}`);
}

function chunk(type, body) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(typed) >>> 0);
  return Buffer.concat([head, typed, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// 줄마다 필터를 바꿔 가며 쓴 PNG. 도구의 쓰기는 필터 0 만 쓰므로 읽기의 복원은 이것으로 본다
function rawPng(img, { bpp = 4, filters = [0], depth = 8, colorType = bpp === 4 ? 6 : 2, interlace = 0, extra = [] } = {}) {
  const stride = img.width * bpp;
  const rows = [];
  for (let y = 0; y < img.height; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < img.width; x++) for (let c = 0; c < bpp; c++) row[x * bpp + c] = img.data[(y * img.width + x) * 4 + c];
    rows.push(row);
  }
  const raw = Buffer.alloc((stride + 1) * img.height);
  rows.forEach((row, y) => {
    const filter = filters[y % filters.length];
    raw[y * (stride + 1)] = filter;
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = y > 0 ? rows[y - 1][i] : 0;
      const upLeft = y > 0 && i >= bpp ? rows[y - 1][i - bpp] : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      raw[y * (stride + 1) + 1 + i] = (row[i] - predicted) & 255;
    }
  });
  const header = Buffer.alloc(13);
  header.writeUInt32BE(img.width, 0);
  header.writeUInt32BE(img.height, 4);
  header[8] = depth;
  header[9] = colorType;
  header[12] = interlace;
  const packed = zlib.deflateSync(raw);
  const half = packed.length >> 1;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', packed.subarray(0, half)),
    chunk('IDAT', packed.subarray(half)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function noisy(width, height, alpha) {
  const random = seeded(3);
  const img = makeImage(width, height);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = Math.floor(random() * 256);
    img.data[i + 1] = Math.floor(random() * 256);
    img.data[i + 2] = Math.floor(random() * 256);
    img.data[i + 3] = alpha ? Math.floor(random() * 256) : 255;
  }
  return img;
}

test('PNG 를 쓰고 다시 읽으면 화소가 같다', () => {
  for (const alpha of [true, false]) {
    const img = noisy(13, 9, alpha);
    const back = decodePng(encodePng(img));
    assert.equal(back.width, 13);
    assert.equal(back.height, 9);
    assert.equal(back.alpha, alpha);
    assert.deepEqual([...back.data], [...img.data]);
  }
});

test('필터 다섯 가지와 나뉜 IDAT, 모르는 청크를 읽는다', () => {
  const img = noisy(11, 10, true);
  const extra = [chunk('caBX', Buffer.from('모르는 보조 청크'))];
  assert.deepEqual([...decodePng(rawPng(img, { filters: [0, 1, 2, 3, 4], extra })).data], [...img.data]);
  const opaque = noisy(11, 10, false);
  const back = decodePng(rawPng(opaque, { bpp: 3, filters: [4, 3, 2, 1, 0] }));
  assert.equal(back.alpha, false);
  assert.deepEqual([...back.data], [...opaque.data]);
});

test('못 읽는 PNG 는 이유를 말한다', () => {
  const img = noisy(4, 4, false);
  assert.throws(() => decodePng(Buffer.from('not a png'), 'a.png'), /a\.png: PNG 파일이 아닙니다/);
  assert.throws(() => decodePng(rawPng(img, { colorType: 3 })), /팔레트 PNG 는 못 읽습니다/);
  assert.throws(() => decodePng(rawPng(img, { colorType: 0 })), /회색조 PNG 는 못 읽습니다/);
  assert.throws(() => decodePng(rawPng(img, { depth: 16 })), /16비트 PNG 는 못 읽습니다/);
  assert.throws(() => decodePng(rawPng(img, { interlace: 1 })), /인터레이스 PNG 는 못 읽습니다/);
  assert.throws(() => decodePng(encodePng(img).subarray(0, 60)), /잘렸습니다|IDAT 청크가 없습니다|압축을 풀지 못했습니다/);
});

test('소수 크기의 칸을 축마다 찾는다', () => {
  const sharp = render(logicalGrid(40, 30), 5.75, 5.57);
  const found = findCell(sharp);
  assert.ok(Math.abs(found.x - 5.75) < 0.08, `가로 ${found.x}`);
  assert.ok(Math.abs(found.y - 5.57) < 0.08, `세로 ${found.y}`);
  const soft = findCell(blur(sharp));
  assert.ok(Math.abs(soft.x - 5.75) < 0.08, `번진 가로 ${soft.x}`);
  assert.ok(Math.abs(soft.y - 5.57) < 0.08, `번진 세로 ${soft.y}`);
  const wide = findCell(render(logicalGrid(24, 20, 11), 8, 8));
  assert.ok(Math.abs(wide.x - 8) < 0.1 && Math.abs(wide.y - 8) < 0.1, `정수 칸 ${wide.x} ${wide.y}`);
});

test('두 축이 5% 넘게 갈리면 한 값으로 맞춰 그림의 비율을 지킨다', () => {
  const grid = logicalGrid(30, 24, 17);
  const src = blur(render(grid, 8, 8.7));
  const found = findCell(src);
  assert.equal(found.reliable, true);
  assert.equal(found.x, found.y);
  assert.ok(Math.abs(found.x - Math.sqrt(8 * 8.7)) < 0.1, `칸 ${found.x}`);
  assert.deepEqual([found.measured.x, found.measured.y].map(Math.round), [8, 9]);
  const result = prepImage(src, { kind: { width: 64, height: 64, mode: 'sprite', anchor: 'center' }, palette: PALETTE });
  assertSameGrid(result.image, grid);
});

test('반쪽마다 칸이 다르게 나오면 후보를 내고 멈춘다', () => {
  const top = render(logicalGrid(30, 10, 31), 6, 6);
  const bottom = render(logicalGrid(20, 7, 32), 9, 9);
  const src = makeImage(180, top.height + bottom.height);
  src.data.set(top.data, 0);
  src.data.set(bottom.data, top.data.length);
  const found = findCell(src);
  assert.equal(found.reliable, false);
  assert.ok(found.candidates.length >= 2);
  assert.ok(found.candidates.some((v) => Math.abs(v - 6) < 0.3) && found.candidates.some((v) => Math.abs(v - 9) < 0.3), `후보 ${found.candidates}`);
  assert.match(cellDoubt(found), /칸 크기를 믿을 만하게 못 찾았습니다.*--cell <화소> 로 주세요\. 후보: /);
  const kind = { width: 64, height: 64, mode: 'sprite', anchor: 'center' };
  assert.throws(() => prepImage(src, { kind }), /칸 크기를 믿을 만하게 못 찾았습니다/);
  assert.throws(() => prepImage(src, { kind: { ...kind, mode: 'cover' } }), /칸 크기를 믿을 만하게 못 찾았습니다/);
  assert.deepEqual(prepImage(src, { kind, cell: parseCell('6') }).cell, { x: 6, y: 6 });
  const palette = extractPalette(src, 4);
  assert.equal(palette.cell.reliable, false);
  assert.ok(palette.colors.length > 0);
});

test('가장 흔한 선 굵기를 낸다', () => {
  const img = makeImage(120, 40);
  for (let y = 0; y < 40; y++) for (let x = 0; x < 120; x++) setPixel(img, x, y, x % 30 < 14 ? [26, 22, 38] : [246, 215, 168]);
  assert.ok([14, 15, 16].includes(commonRun(img, 'x')));
  assert.equal(commonRun(img, 'y'), null);
});

test('색이 한 가지면 칸을 못 찾았다고 알린다', () => {
  const flat = render([['e8622c']], 40, 40);
  assert.throws(() => findCell(flat), /--cell <화소> 로 주세요/);
});

test('경계선은 색이 바뀌는 자리에 붙는다', () => {
  const img = render(logicalGrid(20, 4, 5), 5.75, 6);
  const lines = gridLines(edgeProfile(img, 'x'), 5.6);
  assert.equal(lines.length, 21);
  lines.forEach((line, i) => assert.ok(Math.abs(line - i * 5.75) <= 0.5, `${i}번째 선 ${line}`));
  assert.deepEqual(gridLines(edgeProfile(img, 'x'), 1).length, img.width + 1);
});

test('번진 그림이 칸 격자와 팔레트로 그대로 돌아온다', () => {
  const grid = logicalGrid(32, 24, 21);
  const result = prepImage(blur(render(grid, 5.75, 5.57)), { kind: { width: 64, height: 64, mode: 'sprite', anchor: 'center' }, palette: PALETTE });
  assert.deepEqual(result.size, { width: 32, height: 24 });
  assert.deepEqual(result.grid, { width: 32, height: 24 });
  assertSameGrid(result.image, grid);
  assert.ok(result.colors <= PALETTE.length);
  assert.ok(Math.abs(result.cell.x - 5.75) < 0.08 && Math.abs(result.cell.y - 5.57) < 0.08);
});

test('--cell 로 준 칸 크기는 찾지 않고 쓴다', () => {
  const grid = logicalGrid(10, 8, 2);
  const result = prepImage(render(grid, 6, 6), { kind: { width: 64, height: 64, mode: 'sprite', anchor: 'center' }, cell: parseCell('6') });
  assertSameGrid(result.image, grid);
  assert.deepEqual(result.cell, { x: 6, y: 6 });
  assert.deepEqual(parseCell('5.75x5.57'), { x: 5.75, y: 5.57 });
  assert.throws(() => parseCell('abc'), /--cell 은 1 이상의 화소 수/);
  assert.throws(() => parseCell('0.5'), /--cell 은 1 이상의 화소 수/);
});

test('칸의 대표색은 가장 많은 색이고 투명은 과반으로 정한다', () => {
  const img = makeImage(10, 5);
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) setPixel(img, x, y, y < 3 ? [232, 98, 44] : [20 + x * 9, 22, 38]);
    for (let x = 5; x < 10; x++) if (y < 2) setPixel(img, x, y, [250, 250, 250]);
  }
  const cells = cellColors(img, [0, 5, 10], [0, 5]);
  assert.deepEqual(pixel(cells, 0, 0), [232, 98, 44, 255]);
  assert.deepEqual(pixel(cells, 1, 0), [0, 0, 0, 0]);
});

test('알파는 절반에서 갈리고 투명 여백은 잘려 나간다', () => {
  const img = makeImage(4, 1);
  [0, 127, 128, 255].forEach((a, x) => setPixel(img, x, 0, [10, 20, 30], a));
  const cut = thresholdAlpha(img);
  assert.deepEqual([0, 1, 2, 3].map((x) => pixel(cut, x, 0)[3]), [0, 0, 255, 255]);
  assert.deepEqual(usedRect(cut), { x: 2, y: 0, width: 2, height: 1 });
  assert.equal(usedRect(makeImage(3, 3)), null);

  const shape = logicalGrid(12, 10, 9);
  shape[0][0] = null;
  shape[9][11] = null;
  const padded = [...Array.from({ length: 3 }, () => new Array(18).fill(null)), ...shape.map((row) => [null, null, ...row, null, null, null, null]), ...Array.from({ length: 2 }, () => new Array(18).fill(null))];
  const result = prepImage(blur(render(padded, 5.75, 5.57)), { kind: { width: 32, height: 32, mode: 'sprite', anchor: 'bottom' }, palette: PALETTE });
  assert.deepEqual(result.size, { width: 12, height: 10 });
  assertSameGrid(result.image, shape);
  assert.throws(() => prepImage(makeImage(8, 8), { kind: { width: 4, height: 4, mode: 'sprite', anchor: 'center' } }), /보이는 화소가 없습니다/);
});

test('팔레트에서 Oklab 으로 가장 가까운 색을 고르고 알파는 그대로 둔다', () => {
  const img = makeImage(4, 1);
  setPixel(img, 0, 0, [236, 104, 50]);
  setPixel(img, 1, 0, [30, 28, 44]);
  setPixel(img, 2, 0, [70, 150, 90]);
  const mapped = mapToPalette(img, PALETTE);
  assert.deepEqual(gridOf(mapped)[0], ['e8622c', '1a1626', '3f8f4f', null]);
  const [l, a, b] = oklab(255, 255, 255);
  assert.ok(Math.abs(l - 1) < 1e-3 && Math.abs(a) < 1e-3 && Math.abs(b) < 1e-3);
  // sRGB 거리로는 회색(808080)이 가깝지만 눈에는 같은 색상의 어두운 파랑이 가깝다
  const blue = makeImage(1, 1);
  setPixel(blue, 0, 0, [60, 60, 200]);
  assert.deepEqual(gridOf(mapToPalette(blue, ['808080', '202090']))[0], ['202090']);
});

test('종류의 상자에 맞춘다', () => {
  const src = render(logicalGrid(40, 20, 4), 6, 6);
  const sprite = (width, height) => prepImage(src, { kind: { width, height, mode: 'sprite', anchor: 'center' }, palette: PALETTE });
  assert.deepEqual(sprite(64, 64).size, { width: 40, height: 20 });
  assert.deepEqual(sprite(16, 16).size, { width: 16, height: 8 });
  assert.deepEqual(sprite(16, 16).shrink, { x: 2.5, y: 2.5 });
  assert.deepEqual(sprite(30, 5).size, { width: 10, height: 5 });
  const cover = (width, height) => prepImage(src, { kind: { width, height, mode: 'cover', anchor: 'center' }, palette: PALETTE });
  assert.deepEqual(cover(10, 10).size, { width: 10, height: 10 });
  assert.deepEqual(cover(10, 10).grid, { width: 20, height: 20 });
  assert.deepEqual(cover(640, 360).size, { width: 36, height: 20 });
  assert.deepEqual(coverRect(1024, 1024, 16, 9), { x: 0, y: 224, width: 1024, height: 576 });
  assert.deepEqual(coverRect(100, 40, 1, 1), { x: 30, y: 0, width: 40, height: 40 });
  assertSameGrid(cover(640, 360).image, gridOf(prepImage(crop(src, { x: 12, y: 0, width: 216, height: 120 }), { kind: { width: 64, height: 64, mode: 'sprite', anchor: 'center' }, palette: PALETTE }).image));
});

test('정수배가 아닌 축소에서 한 칸 굵기의 외곽선이 끊기지 않는다', () => {
  const grid = makeImage(30, 12);
  for (let y = 0; y < 12; y++) for (let x = 0; x < 30; x++) setPixel(grid, x, y, x === 13 || y === 5 ? [26, 22, 38] : [246, 215, 168]);
  const small = shrinkGrid(grid, 20, 8);
  assert.equal(small.width, 20);
  assert.equal(small.height, 8);
  const dark = gridOf(small).map((row) => row.map((hex) => hex === '1a1626'));
  assert.ok(dark.every((row) => row.some(Boolean)), '세로 선이 끊겼다');
  for (let x = 0; x < 20; x++) assert.ok(dark.some((row) => row[x]), `가로 선이 ${x} 에서 끊겼다`);
  assert.ok(dark.flat().filter(Boolean).length < 20 * 8 * 0.4, '어두운 색이 면을 덮었다');
});

test('팔레트는 칸 격자에서 뽑고 가장 어두운 색이 첫 줄이다', () => {
  const colors = ['f6d7a8', '1a1626', 'e8622c', '4a5ab0'];
  const result = extractPalette(render(logicalGrid(30, 30, 13, colors), 5.75, 5.57), 4);
  assert.deepEqual(result.grid, { width: 30, height: 30 });
  assert.deepEqual(result.colors, ['1a1626', '4a5ab0', 'e8622c', 'f6d7a8']);
  assert.deepEqual(medianCut([[0, 0, 0], [255, 255, 255], [0, 0, 0]], 8), ['000000', 'ffffff']);
  assert.equal(medianCut(Array.from({ length: 200 }, (_, i) => [i, 255 - i, 40]), 6).length, 6);
});

test('팔레트 파일과 종류 표를 읽는다', () => {
  assert.deepEqual(parsePalette('# 바깥 외곽선\n1A1626\n\n  e8622c  \r\n'), ['1a1626', 'e8622c']);
  assert.throws(() => parsePalette('1a1626\nred\n', 'p.hex'), /p\.hex 2번째 줄이 rrggbb 가 아닙니다: red/);
  assert.throws(() => parsePalette('# 설명만\n#1a1626\n'), /색이 없습니다/);
  const kinds = parseKinds('\ufeffkind,width,height,mode,anchor\nmold,48,40,sprite,center\nbg,640,360,cover,center\n');
  assert.deepEqual(kinds[1], { kind: 'bg', width: 640, height: 360, mode: 'cover', anchor: 'center' });
  assert.throws(() => parseKinds('kind,width,height\nmold,48,40\n'), /열이 kind,width,height,mode,anchor 가 아닙니다/);
  assert.throws(() => parseKinds('kind,width,height,mode,anchor\nmold,48,40,stretch,center\n'), /2번째 줄: mode 는 sprite, cover/);
  assert.throws(() => parseKinds('kind,width,height,mode,anchor\nmold,4.5,40,sprite,center\n'), /width 와 height 는 1 이상의 정수/);
  assert.throws(() => parseKinds('kind,width,height,mode,anchor\nmold,48,40,sprite,top\n'), /anchor 는 center, bottom/);
});
