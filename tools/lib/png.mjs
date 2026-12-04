import zlib from 'node:zlib';

import { fail } from './cli.mjs';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const UNSUPPORTED = { 0: '회색조', 3: '팔레트', 4: '회색조와 알파' };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function unfilter(raw, width, height, bpp, name) {
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) fail(`${name}: 화소 데이터가 모자랍니다`);
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? out[dst + i - bpp] : 0;
      const up = y > 0 ? out[dst + i - stride] : 0;
      const upLeft = y > 0 && i >= bpp ? out[dst + i - stride - bpp] : 0;
      let add;
      if (filter === 0) add = 0;
      else if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) add = paeth(left, up, upLeft);
      else fail(`${name}: ${y}번째 줄의 필터(${filter})를 모릅니다`);
      out[dst + i] = (raw[src + i] + add) & 255;
    }
  }
  return out;
}

export function decodePng(buf, name = 'PNG') {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) fail(`${name}: PNG 파일이 아닙니다`);
  let header = null;
  const idat = [];
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + length);
    if (body.length < length) fail(`${name}: 파일이 중간에 잘렸습니다`);
    pos += 12 + length;
    if (type === 'IHDR') {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], colorType: body[9], interlace: body[12] };
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
  }
  if (!header) fail(`${name}: IHDR 청크가 없습니다`);
  if (header.colorType in UNSUPPORTED) fail(`${name}: ${UNSUPPORTED[header.colorType]} PNG 는 못 읽습니다. 8비트 RGB 나 RGBA 로 저장하세요`);
  if (header.colorType !== 2 && header.colorType !== 6) fail(`${name}: 색 유형(${header.colorType})을 모릅니다`);
  if (header.depth !== 8) fail(`${name}: ${header.depth}비트 PNG 는 못 읽습니다. 8비트 RGB 나 RGBA 로 저장하세요`);
  if (header.interlace !== 0) fail(`${name}: 인터레이스 PNG 는 못 읽습니다. 인터레이스 없이 저장하세요`);
  if (!idat.length) fail(`${name}: IDAT 청크가 없습니다`);
  const { width, height } = header;
  const bpp = header.colorType === 6 ? 4 : 3;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch (e) {
    fail(`${name}: 압축을 풀지 못했습니다(${e.message})`);
  }
  const pixels = unfilter(raw, width, height, bpp, name);
  if (bpp === 4) return { width, height, data: pixels, alpha: true };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    data[j] = pixels[i];
    data[j + 1] = pixels[i + 1];
    data[j + 2] = pixels[i + 2];
    data[j + 3] = 255;
  }
  return { width, height, data, alpha: false };
}

function chunk(type, body) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(typed) >>> 0);
  return Buffer.concat([head, typed, crc]);
}

export function encodePng({ width, height, data }) {
  let alpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) {
      alpha = true;
      break;
    }
  }
  const bpp = alpha ? 4 : 3;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    let dst = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4;
      raw[dst++] = data[src];
      raw[dst++] = data[src + 1];
      raw[dst++] = data[src + 2];
      if (alpha) raw[dst++] = data[src + 3];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = alpha ? 6 : 2;
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
