// 소리 합성·분석 공용 수학 도구. 순수 함수와 작은 클래스뿐이며 외부 의존이 없다.
// FFT(기수 2), RBJ 쌍2차 필터, ITU-R BS.1770 K 가중 라우드니스, 4배 오버샘플 참 피크, WAV 입출력, 결정론적 난수를 담는다.
import { readFileSync, writeFileSync } from 'node:fs';

export const TAU = Math.PI * 2;
export const PHI = (1 + Math.sqrt(5)) / 2;
export const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
export const lin = (d) => 10 ** (d / 20);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const smoothstep = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
export const cents = (ratio) => 1200 * Math.log2(ratio);

// 음 높이 식: 숫자 Hz 이거나 "A4*3/2" 처럼 12평균율 기준음(A4=440Hz)에 정수비를 곱하고 나눈 식
const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function hz(spec) {
  if (typeof spec === 'number') {
    if (!(spec > 0)) throw new Error(`음 높이는 0 보다 커야 합니다: ${spec}`);
    return spec;
  }
  const parts = String(spec).split(/([*/])/).map((s) => s.trim());
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(parts[0]);
  let v;
  if (m) v = 440 * 2 ** (((Number(m[3]) + 1) * 12 + SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) - 69) / 12);
  else {
    v = parts[0] === '' ? NaN : Number(parts[0]);
    if (!Number.isFinite(v)) throw new Error(`음 높이 식을 읽지 못했습니다: ${spec}`);
  }
  for (let i = 1; i < parts.length; i += 2) {
    const x = parts[i + 1] === undefined || parts[i + 1] === '' ? NaN : Number(parts[i + 1]);
    if (!Number.isFinite(x) || x <= 0) throw new Error(`음 높이 식을 읽지 못했습니다: ${spec}`);
    v = parts[i] === '*' ? v * x : v / x;
  }
  if (!(v > 0) || !Number.isFinite(v)) throw new Error(`음 높이 식의 결과가 올바르지 않습니다: ${spec}`);
  return v;
}

// 문자열을 32비트 해시(FNV-1a)로. 소리 하나의 시드를 소리 ID 에서 도출해 레시피의 키 순서와 --only 에 영향받지 않게 한다
export function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 가우스 난수(Box-Muller). 로그정규 알갱이 크기에 쓴다
export function gaussian(rand) {
  const u = Math.max(1e-12, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * rand());
}

// ---------- FFT ----------
export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-TAU) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k];
        const ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

export const hann = (n) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / n));

// 한 구간의 크기 스펙트럼(dB, 한 변 N/2+1). 창 보정으로 정현파 진폭 1 이 0 dB 에 오도록 맞춘다
export function magnitudeSpectrumDb(samples, start, size, zeroPad = 4) {
  const n = nextPow2(size * zeroPad);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const w = hann(size);
  let wsum = 0;
  for (let i = 0; i < size; i++) {
    const v = start + i < samples.length ? samples[start + i] : 0;
    re[i] = v * w[i];
    wsum += w[i];
  }
  fft(re, im);
  const out = new Float64Array(n / 2 + 1);
  for (let k = 0; k < out.length; k++) out[k] = db((2 * Math.hypot(re[k], im[k])) / wsum);
  return { db: out, n };
}

// 스펙트럼 봉우리를 포물선 보간으로 정밀하게 찾아 [{f, db}] 로 준다(높은 순)
export function spectralPeaks(samples, rate, start, size, { floorDb = -60, count = 8, minSepHz = 25, fMin = 30 } = {}) {
  const { db: spec, n } = magnitudeSpectrumDb(samples, start, size);
  const binHz = rate / n;
  const peaks = [];
  for (let k = 2; k < spec.length - 2; k++) {
    if (spec[k] > floorDb && spec[k] > spec[k - 1] && spec[k] >= spec[k + 1] && spec[k] > spec[k - 2] && spec[k] >= spec[k + 2]) {
      const a = spec[k - 1];
      const b = spec[k];
      const c = spec[k + 1];
      const d = a - 2 * b + c;
      const off = d === 0 ? 0 : (0.5 * (a - c)) / d;
      const f = (k + off) * binHz;
      if (f >= fMin) peaks.push({ f, db: b - 0.25 * (a - c) * off });
    }
  }
  peaks.sort((x, y) => y.db - x.db);
  const kept = [];
  for (const p of peaks) {
    if (kept.every((q) => Math.abs(q.f - p.f) >= minSepHz)) kept.push(p);
    if (kept.length >= count) break;
  }
  return kept;
}

// ---------- RBJ 쌍2차 필터 ----------
export function biquadCoefs(type, f, q, gainDb, rate) {
  const fc = clamp(f, 5, rate * 0.46);
  const w0 = (TAU * fc) / rate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(0.05, q));
  const A = 10 ** ((gainDb ?? 0) / 40);
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;
  switch (type) {
    case 'lp':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'hp':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'bp':
      b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1; b1 = -2 * cos; b2 = 1; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peak':
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cos + s);
      b1 = -2 * A * ((A - 1) + (A + 1) * cos);
      b2 = A * ((A + 1) + (A - 1) * cos - s);
      a0 = (A + 1) - (A - 1) * cos + s;
      a1 = 2 * ((A - 1) - (A + 1) * cos);
      a2 = (A + 1) - (A - 1) * cos - s;
      break;
    }
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cos + s);
      b1 = 2 * A * ((A - 1) - (A + 1) * cos);
      b2 = A * ((A + 1) - (A - 1) * cos - s);
      a0 = (A + 1) + (A - 1) * cos + s;
      a1 = -2 * ((A - 1) + (A + 1) * cos);
      a2 = (A + 1) + (A - 1) * cos - s;
      break;
    }
    default:
      throw new Error(`모르는 필터 종류: ${type}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export class Biquad {
  constructor(type, f, q, gainDb, rate) {
    this.rate = rate;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.set(type, f, q, gainDb);
  }

  set(type, f, q, gainDb = 0) {
    Object.assign(this, biquadCoefs(type, f, q, gainDb, this.rate));
  }

  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

export function filterInPlace(samples, rate, type, f, q = Math.SQRT1_2, gainDb = 0) {
  const bq = new Biquad(type, f, q, gainDb, rate);
  for (let i = 0; i < samples.length; i++) samples[i] = bq.process(samples[i]);
}

// ---------- ITU-R BS.1770 K 가중 라우드니스 ----------
// libebur128 과 같은 식: 아날로그 원형을 쌍선형 변환해 어떤 표본율에서도 BS.1770 의 응답에 맞춘다
function kStages(rate) {
  const f1 = 1681.974450955533;
  const g1 = 3.999843853973347;
  const q1 = 0.7071752369554196;
  const k1 = Math.tan((Math.PI * f1) / rate);
  const vh = 10 ** (g1 / 20);
  const vb = vh ** 0.4996667741545416;
  const a0 = 1 + k1 / q1 + k1 * k1;
  const shelf = {
    b0: (vh + (vb * k1) / q1 + k1 * k1) / a0,
    b1: (2 * (k1 * k1 - vh)) / a0,
    b2: (vh - (vb * k1) / q1 + k1 * k1) / a0,
    a1: (2 * (k1 * k1 - 1)) / a0,
    a2: (1 - k1 / q1 + k1 * k1) / a0,
  };
  const f2 = 38.13547087602444;
  const q2 = 0.5003270373238773;
  const k2 = Math.tan((Math.PI * f2) / rate);
  const c0 = 1 + k2 / q2 + k2 * k2;
  const hp = { b0: 1, b1: -2, b2: 1, a1: (2 * (k2 * k2 - 1)) / c0, a2: (1 - k2 / q2 + k2 * k2) / c0 };
  return [shelf, hp];
}

export function kWeight(samples, rate) {
  let x = Float64Array.from(samples);
  for (const c of kStages(rate)) {
    const y = new Float64Array(x.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
      y[i] = v;
    }
    x = y;
  }
  return x;
}

// 소형 스피커의 저역 감쇠 모델: 120Hz 2차 고역 통과(노트북·데스크톱 스피커는 그 아래를 거의 못 낸다)
const SPEAKER_HP_HZ = 120;

// 귀가 200ms 안의 에너지를 적분한다는 점을 반영해, 가장 센 200ms 창의 K 가중 평균 제곱(LUFS)을 잰다. 짧은 소리는 영으로 채운다
// opts.speaker 가 참이면 K 가중 뒤에 소형 스피커 모델을 더 곱한다(들리지 않는 저역으로 라우드니스를 속이지 않게 한다)
export function loudness200(channels, rate, windowMs = 200, opts = {}) {
  const weighted = channels.map((c) => {
    const k = kWeight(c, rate);
    if (opts.speaker) filterInPlace(k, rate, 'hp', SPEAKER_HP_HZ, Math.SQRT1_2);
    return k;
  });
  return -0.691 + 10 * Math.log10(Math.max(1e-20, loudestMeanSquare(weighted, rate, windowMs)));
}

function loudestMeanSquare(weighted, rate, windowMs) {
  const win = Math.round((windowMs / 1000) * rate);
  const len = weighted[0].length;
  const sq = new Float64Array(len);
  for (const w of weighted) for (let i = 0; i < len; i++) sq[i] += w[i] * w[i];
  let acc = 0;
  let best = 0;
  for (let i = 0; i < len; i++) {
    acc += sq[i];
    if (i >= win) acc -= sq[i - win];
    if (acc > best) best = acc;
  }
  return best / win;
}

// ---------- IEC 61672 A 가중(쌍선형 변환한 3단 쌍2차, 1kHz 이득 1 로 정규화) ----------
function bilinear2(b2, b1, b0, a2, a1, a0, rate) {
  const c = 2 * rate;
  const n0 = b2 * c * c + b1 * c + b0;
  const n1 = -2 * b2 * c * c + 2 * b0;
  const n2 = b2 * c * c - b1 * c + b0;
  const d0 = a2 * c * c + a1 * c + a0;
  const d1 = -2 * a2 * c * c + 2 * a0;
  const d2 = a2 * c * c - a1 * c + a0;
  return { b0: n0 / d0, b1: n1 / d0, b2: n2 / d0, a1: d1 / d0, a2: d2 / d0 };
}

function magAt(sections, f, rate) {
  const w = (TAU * f) / rate;
  const cr = Math.cos(w);
  const ci = -Math.sin(w);
  const c2r = Math.cos(2 * w);
  const c2i = -Math.sin(2 * w);
  let mag = 1;
  for (const s of sections) {
    const nr = s.b0 + s.b1 * cr + s.b2 * c2r;
    const ni = s.b1 * ci + s.b2 * c2i;
    const dr = 1 + s.a1 * cr + s.a2 * c2r;
    const di = s.a1 * ci + s.a2 * c2i;
    mag *= Math.hypot(nr, ni) / Math.hypot(dr, di);
  }
  return mag;
}

export function aWeight(samples, rate) {
  const [w1, w2, w3, w4] = [20.598997, 107.65265, 737.86223, 12194.217].map((f) => TAU * f);
  const sections = [
    bilinear2(1, 0, 0, 1, 2 * w1, w1 * w1, rate),
    bilinear2(1, 0, 0, 1, w2 + w3, w2 * w3, rate),
    bilinear2(0, 0, 1, 1, 2 * w4, w4 * w4, rate),
  ];
  const norm = 1 / magAt(sections, 1000, rate);
  let x = Float64Array.from(samples);
  for (const c of sections) {
    const y = new Float64Array(x.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
      y[i] = v;
    }
    x = y;
  }
  for (let i = 0; i < x.length; i++) x[i] *= norm;
  return x;
}

// 가장 센 200ms 창의 A 가중 평균 제곱 레벨(dB, 1kHz 정현파는 자기 RMS dB 와 같다)
export function loudnessA200(channels, rate, windowMs = 200) {
  return 10 * Math.log10(Math.max(1e-20, loudestMeanSquare(channels.map((c) => aWeight(c, rate)), rate, windowMs)));
}

// 파일 전체 평균(게이팅 없음) LUFS. 정현파 검증용
export function loudnessIntegrated(channels, rate) {
  const weighted = channels.map((c) => kWeight(c, rate));
  let sum = 0;
  for (const w of weighted) for (let i = 0; i < w.length; i++) sum += (w[i] * w[i]) / w.length;
  return -0.691 + 10 * Math.log10(Math.max(1e-20, sum));
}

// ---------- 참 피크(8배 오버샘플, Hann 창 sinc 48탭) ----------
const TP_HALF = 24;
const TP_FRACS = [1, 2, 3, 4, 5, 6, 7].map((k) => k / 8);
const TP_KERNEL = TP_FRACS.map((frac) =>
  Float64Array.from({ length: TP_HALF * 2 }, (_, j) => {
    const t = j - TP_HALF + 1 - frac;
    const s = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    return s * (0.5 + 0.5 * Math.cos((Math.PI * t) / (TP_HALF + 1)));
  }),
);

export function truePeak(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
    for (const kernel of TP_KERNEL) {
      let acc = 0;
      for (let j = 0; j < kernel.length; j++) {
        const idx = i + j - TP_HALF + 1;
        if (idx >= 0 && idx < samples.length) acc += samples[idx] * kernel[j];
      }
      peak = Math.max(peak, Math.abs(acc));
    }
  }
  return peak;
}

// ---------- WAV ----------
export function writeWavPcm16(file, channels, rate, { ditherSeed = 1, dither = true } = {}) {
  const n = channels[0].length;
  const ch = channels.length;
  const buf = Buffer.alloc(44 + n * ch * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * ch * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * ch * 2, 40);
  const rand = mulberry32(ditherSeed);
  const guard = Math.min(48, n >> 2);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      // TPDF 디더(±1 LSB). 앞뒤 가장자리는 정확히 0 에 닿도록 디더를 끈다
      const edge = i < guard || n - 1 - i < guard;
      const d = dither && !edge ? rand() - rand() : 0;
      const v = Math.round(clamp(channels[c][i], -1, 1) * 32767 + d);
      buf.writeInt16LE(clamp(v, -32768, 32767), 44 + (i * ch + c) * 2);
    }
  }
  writeFileSync(file, buf);
}

export function readWav(file) {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: WAV 가 아닙니다`);
  let pos = 12;
  let fmt = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === 'data') {
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error(`${file}: 16비트 PCM 만 읽습니다`);
      const frames = Math.floor(Math.min(size, buf.length - body) / (2 * fmt.channels));
      const channels = Array.from({ length: fmt.channels }, () => new Float64Array(frames));
      for (let i = 0; i < frames; i++) for (let c = 0; c < fmt.channels; c++) channels[c][i] = buf.readInt16LE(body + (i * fmt.channels + c) * 2) / 32768;
      return { channels, rate: fmt.rate };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${file}: data 청크가 없습니다`);
}
