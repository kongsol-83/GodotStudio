// 사용법: node tools/dev/sfx-math.mjs make <레시피 json> <출력 폴더> [--register <slug>] [--only <id,id>]
//
// 수학으로 짓는 효과음 합성기(스테레오 44.1kHz 16비트). 소리를 "물리 모델 + 음정 격자"로 정의하고, 레시피는 그 식의 매개변수만 적는다.
// 음 높이는 숫자 Hz 이거나 "A4*3/2" 처럼 12평균율 기준음에 정수비를 곱한 식이다(순정률 간격이 레시피에 그대로 보인다).
//
// 모델(event.model)
//   modal   : 모드 합성. 보(bar: 자유-자유 보 β_nL 의 근과 타격점의 모드 형상), 판(plate: 단순 지지 직사각형 판 f_mn∝m²+(n/ar)², 타격점 (x0,y0)의
//             모드 형상 sin(mπx0)sin(nπy0)), 막(membrane: 베셀 영점), 정수배(harmonic), 목록(list).
//             충돌 시간 contact_ms 의 반 정현 펄스 스펙트럼 cos(πfT)/(1-4f²T²)으로 모드 진폭을 가중하고, 모드 어택은 contact_ms 의 절반이다.
//   bubble  : 미네르트 기포 f0 = √(3γp0/ρ)/(2πr), 감쇠 d = 0.043f0 + 0.0014f0^1.5, 상승 chirp f(t)=f0(1+0.1·d·t)(van den Doel 2005).
//             f(음 높이 식)를 주면 그 값이 "들리는 평균 주파수"(진폭 가중 평균 f0(1+0.1/damp_mult))가 되도록 시작음을 낮춘다.
//   bubbles : 기포 구름. 반지름 멱법칙 p(r)∝r^-k, 시각 절단 지수 분포, 음 높이를 지정한 음집합에 양자화.
//   voice   : 성문 원천(고조파 h^-tilt, 지터·시머·부화음·숨소리) → 시변 병렬 포먼트(RBJ 대역통과, Klatt 식 교대 부호). f0 윤곽은 로그 영역 보간.
//   texture : 색 잡음(white|pink|brown) + 시변 필터 + dB 포락선, 또는 푸아송 알갱이 구름(grains).
//   thump   : 지수로 내려앉는 사인 f(t)=f∞+(f0-f∞)e^(-t/τ) (+ 정수배 배음).
//   rap     : (전개기) 판 모드 타격 + 몸통 울림 + 클릭 + 손가락 뗌을 한 이벤트로.
//   caw     : (전개기) 까마귀 '깍' 꼬리(거친 성문 + /a/ 포먼트 + 부화음 상승).
// 소리마다 선택(없으면 건조): room(스테레오 4선 FDN + 황금비 초기 반사), width(중앙은 그대로 두고 올패스로 풀어낸 옆소리를 더함), eq, lufs(소형 스피커 모델 + K 가중, 가장 센 200ms),
//           tp_db(8배 오버샘플 참 피크 상한), variants(같은 소리의 변형 풀: 이벤트 인덱스별 패치).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  Biquad, PHI, TAU, clamp, db, filterInPlace, fnv1a, gaussian, hz, lin, loudness200, mulberry32, smoothstep, truePeak, writeWavPcm16, readWav,
} from '../lib/dsp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_LICENSE = '자체 합성 (제3자 음원 없음)';
const T60_K = 3 * Math.log(10); // 진폭 60 dB 감쇠 = e^-6.9078

export function contourAt(keys, tMs, mode = 'lin', ease = 'smooth') {
  if (tMs <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (tMs >= last[0]) return last[1];
  let i = 1;
  while (keys[i][0] < tMs) i++;
  const [t0, v0] = keys[i - 1];
  const [t1, v1] = keys[i];
  let x = (tMs - t0) / (t1 - t0);
  if (ease === 'smooth') x = smoothstep(x);
  return mode === 'log' ? Math.exp(Math.log(v0) + (Math.log(v1) - Math.log(v0)) * x) : v0 + (v1 - v0) * x;
}

function smoothNoise(rand, rate, cutoffHz) {
  const a = Math.exp((-TAU * cutoffHz) / rate);
  const norm = Math.sqrt((3 * (1 + a)) / (1 - a)); // 균등 잡음(분산 1/3)을 1극 저역통과한 뒤 실효값 1 로 맞춘다
  let y = 0;
  return () => {
    y = a * y + (1 - a) * (rand() * 2 - 1);
    return y * norm;
  };
}

const nSamples = (ms, rate) => Math.max(1, Math.round((ms / 1000) * rate));
const raisedCos = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));

function peakNormalize(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  if (p > 0) for (let i = 0; i < x.length; i++) x[i] /= p;
  return x;
}

// ---------- 모드 목록 ----------
export const BAR_BETA = [4.730040745, 7.853204624, 10.99560784, 14.13716549, 17.27875966, 20.42035225];
const MEMBRANE_J = [2.404825558, 3.831705970, 5.135622302, 5.520078110, 6.380161896, 7.015586670, 7.588342435, 8.417244140];

export function barModes(strike) {
  const out = [];
  for (let k = 0; k < BAR_BETA.length; k++) {
    const bl = BAR_BETA[k];
    const sigma = (Math.cosh(bl) - Math.cos(bl)) / (Math.sinh(bl) - Math.sin(bl));
    const x = bl * strike;
    const shape = Math.cosh(x) + Math.cos(x) - sigma * (Math.sinh(x) + Math.sin(x));
    out.push({ r: (bl / BAR_BETA[0]) ** 2, a: Math.abs(shape) / 2 });
  }
  return out;
}

// 단순 지지 직사각형 판: f_mn/f_11 = (m²+(n/ar)²)/(1+1/ar²), 타격점 (x0,y0)의 모드 형상 |sin(mπx0)·sin(nπy0)|
export function plateModes(ar, maxM, strike = [0.37, 0.41]) {
  const base = 1 + 1 / (ar * ar);
  const [x0, y0] = strike;
  const seen = new Map();
  for (let m = 1; m <= maxM; m++) for (let n = 1; n <= maxM; n++) {
    const r = (m * m + (n / ar) ** 2) / base;
    const key = r.toFixed(4);
    const a = Math.max(0.04, Math.abs(Math.sin(m * Math.PI * x0) * Math.sin(n * Math.PI * y0)));
    if (!seen.has(key)) seen.set(key, { r, a });
  }
  return [...seen.values()].sort((x, y) => x.r - y.r).slice(0, 10);
}

function resolveModes(ev) {
  const p = ev.modes ?? 'harmonic';
  if (Array.isArray(p)) return p.map((m) => ({ r: m.r, a: m.a ?? 1, t60: m.t60 }));
  if (p === 'bar') return barModes(ev.strike ?? 0.22);
  if (p === 'plate') return plateModes(ev.aspect ?? 0.8, ev.plate_max ?? 3, Array.isArray(ev.strike) ? ev.strike : [0.37, 0.41]);
  if (p === 'membrane') return MEMBRANE_J.map((j) => ({ r: j / MEMBRANE_J[0], a: 1 }));
  const count = ev.count ?? 8;
  return Array.from({ length: count }, (_, i) => ({ r: i + 1, a: 1 }));
}

export function contactWeight(f, contactMs) {
  const T = contactMs / 1000;
  const x = 2 * f * T;
  const den = 1 - x * x;
  if (Math.abs(den) < 1e-6) return Math.PI / 4;
  return Math.abs(Math.cos(Math.PI * f * T) / den);
}

function renderModal(ev, rate, rand) {
  const f0 = hz(ev.f0);
  const modes = resolveModes(ev);
  const t60 = ev.t60_ms ?? 200;
  const dampExp = ev.damp_exp ?? 0.6;
  const tilt = ev.tilt ?? 0;
  const contact = ev.contact_ms ?? 0.3;
  const attackMs = ev.attack_ms ?? Math.max(0.04, contact * 0.5);
  const splitCents = ev.split_cents ?? 0;
  const dur = ev.dur_ms ?? t60 * 1.1;
  const n = nSamples(dur, rate);
  const out = new Float64Array(n);
  const attack = Math.max(2, Math.round((attackMs / 1000) * rate));
  for (const mode of modes) {
    const f = f0 * mode.r;
    if (f >= rate * 0.45) continue;
    const amp = mode.a * contactWeight(f, contact) * mode.r ** -tilt;
    const tau60 = (mode.t60 ?? t60 * mode.r ** -dampExp) / 1000;
    const decay = T60_K / (tau60 * rate);
    const parts = splitCents > 0 ? [-splitCents / 2, splitCents / 2] : [0];
    for (const c of parts) {
      const w = (TAU * f * 2 ** (c / 1200)) / rate;
      const ph = rand() * TAU;
      const a = amp / parts.length;
      for (let i = 0; i < n; i++) {
        const env = (i < attack ? raisedCos(i / attack) : 1) * Math.exp(-decay * i);
        out[i] += a * env * Math.sin(w * i + ph);
      }
    }
  }
  return peakNormalize(out);
}

// ---------- 기포 ----------
const GAMMA = 1.4;
const P_ATM = 101325;
const RHO_WATER = 998;
export const MINNAERT = Math.sqrt((3 * GAMMA * P_ATM) / RHO_WATER) / (2 * Math.PI); // Hz·m

export function renderBubble(ev, rate) {
  const damp = ev.damp_mult ?? 1;
  // f 를 주면 그 값은 "귀에 들리는 평균 주파수"다. 지수 감쇠 d 와 상승 ξ=0.1·d_phys 아래 진폭 가중 평균은 f0(1+ξ/d)=f0(1+0.1/damp) 이므로 시작음을 그만큼 낮춘다
  const f0 = ev.f !== undefined ? hz(ev.f) / (1 + 0.1 / damp) : MINNAERT / (ev.r_mm / 1000);
  const dPhys = 0.043 * f0 + 0.0014 * f0 ** 1.5; // van den Doel 2005 의 감쇠율(1/s)
  const d = dPhys * damp; // 연출용 추가 감쇠(목구멍·점막이 소리를 더 죽인다)는 감쇠에만 걸고
  const xi = 0.1 * dPhys; // 기포가 떠오르며 음이 오르는 chirp 은 물리값을 그대로 둔다
  const dur = clamp(ev.dur_ms ?? (T60_K / d) * 1000, 12, 260);
  const n = nSamples(dur, rate);
  const out = new Float64Array(n);
  const attack = Math.max(2, Math.round(0.0003 * rate));
  const release = Math.min(n >> 1, Math.round(0.003 * rate));
  let phase = ev.phase ?? 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const f = f0 * (1 + xi * t);
    phase += (TAU * f) / rate;
    const tail = n - 1 - i < release ? raisedCos((n - 1 - i) / release) : 1;
    out[i] = Math.sin(phase) * Math.exp(-d * t) * (i < attack ? raisedCos(i / attack) : 1) * tail;
  }
  return out;
}

function expandBubbles(ev, rand) {
  const k = ev.exponent ?? 3.5;
  const [rMin, rMax] = ev.r_mm;
  const set = ev.quantize ? ev.quantize.map(hz) : null;
  const pitches = [];
  if (set) for (let oct = -3; oct <= 4; oct++) for (const f of set) pitches.push(f * 2 ** oct);
  const events = [];
  for (let i = 0; i < ev.count; i++) {
    const u = rand();
    const r = ((1 - u) * rMin ** (1 - k) + u * rMax ** (1 - k)) ** (1 / (1 - k));
    let f = MINNAERT / (r / 1000);
    if (set) {
      let best = pitches[0];
      for (const p of pitches) if (Math.abs(Math.log(p / f)) < Math.abs(Math.log(best / f))) best = p;
      f = best;
    }
    const rEff = (MINNAERT / f) * 1000;
    const tau = ev.rate_tau_ms ?? 40;
    const span = ev.span_ms ?? 120;
    const t = -tau * Math.log(1 - rand() * (1 - Math.exp(-span / tau)));
    const p = ev.amp_exp ?? 1.5;
    events.push({
      model: 'bubble', f, at: (ev.at ?? 0) + t, gain_db: (ev.gain_db ?? 0) + 20 * p * Math.log10(rEff / rMax),
      pan: (rand() * 2 - 1) * (ev.pan ?? 0.6), damp_mult: ev.damp_mult ?? 1, dur_ms: ev.dur_ms,
    });
  }
  return events;
}

// ---------- 목소리(성문 원천 + 병렬 포먼트) ----------
function renderVoice(ev, rate, rand) {
  const dur = ev.dur_ms;
  const n = nSamples(dur, rate);
  const f0Keys = ev.f0.map(([t, f]) => [t, hz(f)]);
  const ampKeys = ev.amp ?? [[0, -60], [6, 0], [dur - 12, 0], [dur, -60]];
  const formKeys = ev.formants.map((k) => ({ t: k.t, F: k.F.map(hz), B: k.B, G: k.G ?? k.F.map((_, i) => -4 * i) }));
  const tilt = ev.tilt ?? 1.6;
  const jitter = ev.jitter ?? 0;
  const shimmer = ev.shimmer ?? 0;
  const breath = ev.breath ?? 0;
  const voiced = ev.voiced ?? 1;
  const vib = ev.vibrato ?? null;
  const subKeys = ev.subharm ?? null;
  const maxH = ev.max_harm ?? 220;
  const table = new Float64Array(maxH + 1);
  const prefix = new Float64Array(maxH + 1);
  for (let h = 1; h <= maxH; h++) {
    table[h] = h ** -tilt;
    prefix[h] = prefix[h - 1] + table[h] * table[h] * 0.5;
  }
  const jn = smoothNoise(rand, rate, 90);
  const sn = smoothNoise(rand, rate, 60);
  const K = formKeys[0].F.length;
  const filters = Array.from({ length: K }, () => new Biquad('bp', 500, 5, 0, rate));
  const out = new Float64Array(n);
  let phase = 0;
  let gains = new Array(K).fill(1);
  for (let i = 0; i < n; i++) {
    const t = (i / rate) * 1000;
    let f0 = contourAt(f0Keys, t, 'log');
    if (jitter) f0 *= 1 + jitter * jn();
    if (vib) f0 *= 2 ** ((vib.cents / 1200) * Math.sin((TAU * vib.hz * t) / 1000));
    phase += (TAU * f0) / rate;
    if (i % 16 === 0) {
      const lo = formKeys.length === 1 ? 0 : formKeys.findIndex((k, j) => t < k.t || j === formKeys.length - 1);
      const a = formKeys.length === 1 ? formKeys[0] : formKeys[Math.max(0, lo - 1)];
      const b = formKeys.length === 1 ? formKeys[0] : formKeys[Math.max(0, lo)];
      const x = formKeys.length === 1 || b.t === a.t ? 0 : smoothstep((t - a.t) / (b.t - a.t));
      gains = [];
      for (let k = 0; k < K; k++) {
        const F = Math.exp(Math.log(a.F[k]) + (Math.log(b.F[k]) - Math.log(a.F[k])) * x);
        const B = a.B[k] + (b.B[k] - a.B[k]) * x;
        filters[k].set('bp', F, F / B, 0);
        gains.push((k % 2 === 0 ? 1 : -1) * lin(a.G[k] + (b.G[k] - a.G[k]) * x)); // Klatt 식: 이웃 포먼트의 부호를 번갈아 사이 골의 위상 상쇄를 피한다
      }
    }
    const H = Math.min(maxH, Math.floor((rate * 0.45) / f0));
    let s = 0;
    for (let h = 1; h <= H; h++) s += Math.sin(h * phase) * table[h];
    s /= Math.sqrt(prefix[H]);
    const sub = subKeys ? (typeof subKeys === 'number' ? subKeys : contourAt(subKeys, t)) : 0;
    if (sub) s *= 1 + sub * Math.cos(phase * 0.5);
    const noise = (rand() * 2 - 1) * Math.sqrt(3) * (0.65 + 0.35 * Math.cos(phase));
    let src = voiced * s + breath * noise;
    if (shimmer) src *= 1 + shimmer * sn();
    let y = 0;
    for (let k = 0; k < K; k++) y += gains[k] * filters[k].process(src);
    const ampDb = contourAt(ampKeys, t, 'lin', 'linear');
    out[i] = ampDb < -78 ? 0 : y * lin(ampDb);
  }
  return peakNormalize(out);
}

// ---------- 질감 ----------
function pinkSource(rand) {
  const rows = new Float64Array(12);
  let running = 0;
  let counter = 0;
  for (let i = 0; i < rows.length; i++) {
    rows[i] = rand() * 2 - 1;
    running += rows[i];
  }
  return () => {
    counter++;
    const row = Math.min(rows.length - 1, Math.log2(counter & -counter) | 0);
    running -= rows[row];
    rows[row] = rand() * 2 - 1;
    running += rows[row];
    return (running + (rand() * 2 - 1)) / 4;
  };
}

function colorSource(color, rand) {
  if (color === 'pink') return pinkSource(rand);
  if (color === 'brown') {
    let y = 0;
    return () => {
      y = clamp(y * 0.998 + (rand() * 2 - 1) * 0.06, -1, 1);
      return y * 3;
    };
  }
  return () => rand() * 2 - 1;
}

function renderTexture(ev, rate, rand) {
  const dur = ev.dur_ms;
  const n = nSamples(dur, rate);
  const out = new Float64Array(n);
  const src = colorSource(ev.color ?? 'white', rand);
  const filt = (ev.filters ?? []).map((f) => ({ ...f, bq: new Biquad(f.type, hz(f.f), f.q ?? Math.SQRT1_2, f.g ?? 0, rate) }));
  const attack = Math.max(2, Math.round(((ev.attack_ms ?? 1) / 1000) * rate));
  const decay = ev.t60_ms ? T60_K / ((ev.t60_ms / 1000) * rate) : 0;
  const envKeys = ev.env ?? null;
  for (let i = 0; i < n; i++) {
    const x = i / n;
    if (i % 8 === 0) {
      for (const f of filt) if (f.f1 !== undefined) f.bq.set(f.type, hz(f.f) * (hz(f.f1) / hz(f.f)) ** x, f.q ?? Math.SQRT1_2, f.g ?? 0);
    }
    let v = src();
    for (const f of filt) v = f.bq.process(v);
    const env = envKeys ? lin(contourAt(envKeys, (i / rate) * 1000, 'lin', 'linear')) : (i < attack ? raisedCos(i / attack) : 1) * Math.exp(-decay * i);
    out[i] = v * env;
  }
  return peakNormalize(out);
}

// 푸아송 알갱이 구름: 0.1ms 정수 스텝마다 p = 1-exp(-λ(t)Δt) 의 확률로 알갱이 하나(한 알갱이는 해닝 창을 씌운 대역 잡음)
function renderGrains(ev, rate, rand) {
  const dur = ev.dur_ms;
  const n = nSamples(dur, rate);
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const [lo, hi] = ev.band_hz;
  const [len0, len1] = ev.len_ms ?? [1, 3];
  const stepMs = 0.1;
  const steps = Math.floor(dur / stepMs);
  for (let s = 0; s < steps; s++) {
    const ms = s * stepMs;
    const lambda = ev.rate0 * Math.exp(-ms / ev.tau_ms);
    if (rand() >= 1 - Math.exp((-lambda * stepMs) / 1000)) continue;
    const start = Math.round((ms / 1000) * rate);
    const len = Math.min(nSamples(len0 + rand() * (len1 - len0), rate), n - start);
    if (len < 4) continue;
    const fc = lo * (hi / lo) ** rand();
    const amp = Math.exp((ev.sigma ?? 0.7) * gaussian(rand));
    const bq = new Biquad('bp', fc, ev.q ?? 1.4, 0, rate);
    const pan = (rand() * 2 - 1) * (ev.pan ?? 0.6);
    const gl = Math.cos(((pan + 1) * Math.PI) / 4);
    const gr = Math.sin(((pan + 1) * Math.PI) / 4);
    for (let j = 0; j < len; j++) {
      const w = 0.5 - 0.5 * Math.cos((TAU * (j + 0.5)) / len);
      const v = bq.process(rand() * 2 - 1) * w * amp;
      L[start + j] += v * gl;
      R[start + j] += v * gr;
    }
  }
  let p = 0;
  for (let i = 0; i < n; i++) p = Math.max(p, Math.abs(L[i]), Math.abs(R[i]));
  if (p > 0) for (let i = 0; i < n; i++) { L[i] /= p; R[i] /= p; }
  return { L, R };
}

function renderThump(ev, rate) {
  const f0 = hz(ev.f0);
  const fInf = hz(ev.f_inf);
  const tauF = ev.tau_f_ms / 1000;
  const n = nSamples(ev.dur_ms ?? ev.t60_ms * 1.1, rate);
  const out = new Float64Array(n);
  const decay = T60_K / ((ev.t60_ms / 1000) * rate);
  const attack = Math.max(2, Math.round(((ev.attack_ms ?? 1.2) / 1000) * rate));
  const harmonics = (ev.harmonics ?? []).map(([h, g]) => [h, lin(g)]);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (TAU * (fInf + (f0 - fInf) * Math.exp(-t / tauF))) / rate;
    let s = Math.sin(phase);
    for (const [h, g] of harmonics) s += g * Math.sin(h * phase);
    out[i] = s * Math.exp(-decay * i) * (i < attack ? raisedCos(i / attack) : 1);
  }
  return peakNormalize(out);
}

// ---------- 전개기 ----------
// 타격 한 번: 판 모드 + 몸통 울림 + 클릭 (+ 손가락 뗌). 소리마다 판의 크기·재질·타격점만 다르다
function expandRap(ev) {
  const at = ev.at ?? 0;
  const pan = ev.pan ?? 0;
  const g = ev.gain_db ?? 0;
  const t60 = ev.t60_ms ?? 50;
  const contact = ev.contact_ms ?? 0.25;
  const out = [{
    model: 'modal', at, f0: ev.f0, modes: 'plate', aspect: ev.aspect ?? 0.8, strike: ev.strike ?? [0.37, 0.41], plate_max: 3, t60_ms: t60,
    damp_exp: ev.damp_exp ?? 0.55, tilt: ev.tilt ?? 1.0, contact_ms: contact, split_cents: ev.split_cents ?? 0, gain_db: g, pan,
  }];
  if (ev.thump) out.push({ model: 'thump', at, f0: ev.thump.f0, f_inf: ev.thump.f_inf, tau_f_ms: ev.thump.tau_f_ms ?? 8, t60_ms: ev.thump.t60_ms ?? 40, harmonics: ev.thump.harmonics, gain_db: g + (ev.thump.gain_db ?? -6), pan });
  if (ev.click) {
    out.push({
      model: 'texture', at, dur_ms: ev.click.dur_ms ?? 6, color: 'white', gain_db: g + (ev.click.gain_db ?? -9), attack_ms: 0.2, t60_ms: ev.click.t60_ms ?? 3.5,
      filters: [{ type: 'hp', f: ev.click.hp ?? 2500 }, { type: 'lp', f: ev.click.lp ?? 9000 }], pan,
    });
  }
  if (ev.release) {
    out.push({
      model: 'modal', at: at + (ev.release.gap_ms ?? 38), f0: ev.release.f0 ?? ev.f0, modes: 'plate', aspect: ev.aspect ?? 0.8, strike: ev.strike ?? [0.37, 0.41], plate_max: 3,
      t60_ms: t60 * 0.45, damp_exp: ev.damp_exp ?? 0.55, tilt: ev.tilt ?? 1.0, contact_ms: contact * 0.7, gain_db: g + (ev.release.gain_db ?? -17), pan,
    });
  }
  return out;
}

// 까마귀 '깍' 꼬리: 거친 성문 + /a/ 포먼트 + 시간에 따라 커지는 부화음
function expandCaw(ev) {
  const dur = ev.dur_ms ?? 140;
  return [{
    model: 'voice', caw: true, at: ev.at ?? 0, dur_ms: dur, gain_db: ev.gain_db ?? -5, pan: ev.pan ?? 0,
    f0: [[0, ev.f_start], [dur, ev.f_end]],
    amp: [[0, -60], [8, -4], [30, 0], [Math.max(34, dur - 40), -4], [dur, -40]],
    formants: [{ t: 0, F: [750, 1200, 2600], B: [120, 160, 280], G: [0, -3, -9] }],
    tilt: 1.0, jitter: ev.jitter ?? 0.03, shimmer: 0.15, breath: 0.12, subharm: [[0, 0.15], [dur, 0.55]],
  }];
}

export function expandEvents(events, seed) {
  const out = [];
  events.forEach((ev, i) => {
    if (ev.model === 'bubbles') out.push(...expandBubbles(ev, mulberry32((seed + i * 6151 + 5) >>> 0)));
    else if (ev.model === 'rap') out.push(...expandRap(ev));
    else if (ev.model === 'caw') out.push(...expandCaw(ev));
    else out.push(ev);
  });
  return out;
}

// ---------- 이벤트 → 스테레오 ----------
const panGains = (pan) => [Math.cos(((clamp(pan, -1, 1) + 1) * Math.PI) / 4), Math.sin(((clamp(pan, -1, 1) + 1) * Math.PI) / 4)];

function renderEvent(ev, rate, seed) {
  const rand = mulberry32(seed >>> 0);
  let mono = null;
  let stereo = null;
  switch (ev.model) {
    case 'modal': mono = renderModal(ev, rate, rand); break;
    case 'bubble': mono = renderBubble(ev, rate); break;
    case 'voice': mono = renderVoice(ev, rate, rand); break;
    case 'texture': if (ev.grains) stereo = renderGrains({ ...ev.grains, dur_ms: ev.dur_ms }, rate, rand); else mono = renderTexture(ev, rate, rand); break;
    case 'thump': mono = renderThump(ev, rate); break;
    default: throw new Error(`모르는 모델: ${ev.model}`);
  }
  const g = lin(ev.gain_db ?? 0);
  if (stereo) return { L: stereo.L.map((v) => v * g), R: stereo.R.map((v) => v * g) };
  const [gl, gr] = panGains(ev.pan ?? 0);
  return { L: mono.map((v) => v * g * gl), R: mono.map((v) => v * g * gr) };
}

// ---------- 폭(중앙은 그대로, 올패스로 풀어낸 옆소리를 더한다 → 모노 합산에서 원음이 변하지 않는다) ----------
function allpass(x, delay, g) {
  const y = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const xd = i >= delay ? x[i - delay] : 0;
    const yd = i >= delay ? y[i - delay] : 0;
    y[i] = -g * x[i] + xd + g * yd;
  }
  return y;
}

function applyWidth(L, R, amount) {
  const n = L.length;
  const mid = new Float64Array(n);
  const side = new Float64Array(n);
  for (let i = 0; i < n; i++) { mid[i] = (L[i] + R[i]) * 0.5; side[i] = (L[i] - R[i]) * 0.5; }
  let wide = mid;
  for (const [d, g] of [[311, 0.5], [479, 0.5], [701, 0.5]]) wide = allpass(wide, d, g);
  const outL = new Float64Array(n);
  const outR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = side[i] + amount * wide[i];
    outL[i] = mid[i] + s;
    outR[i] = mid[i] - s;
  }
  return { L: outL, R: outR };
}

// ---------- 방(스테레오 FDN + 황금비 초기 반사) ----------
function applyRoom(L, R, rate, room) {
  const tail = Math.round(((room.rt60_ms ?? 200) / 1000) * rate * 0.9);
  const n = L.length + tail;
  const outL = new Float64Array(n);
  const outR = new Float64Array(n);
  outL.set(L);
  outR.set(R);
  const er = room.early;
  if (er) {
    for (let k = 0; k < (er.count ?? 6); k++) {
      const delay = Math.round(((er.t0_ms ?? 1.7) * PHI ** k / 1000) * rate);
      const g = (er.gain ?? 0.5) * (er.decay ?? 0.72) ** k * lin(room.er_db ?? -10);
      const toL = k % 2 === 0;
      for (let i = 0; i + delay < n && i < L.length; i++) {
        const m = (L[i] + R[i]) * 0.5 * g;
        if (toL) { outL[i + delay] += m; outR[i + delay] += m * 0.45; } else { outR[i + delay] += m; outL[i + delay] += m * 0.45; }
      }
    }
  }
  if (room.rt60_ms) {
    const scale = rate / 44100;
    const delays = (room.delays ?? [499, 631, 787, 937]).map((d) => Math.round(d * scale));
    const bufs = delays.map((d) => new Float64Array(d));
    const ptr = delays.map(() => 0);
    const damp = Math.exp((-TAU * (room.damp_hz ?? 5200)) / rate);
    const lp = [0, 0, 0, 0];
    const g = delays.map((d) => 10 ** ((-3 * d) / (rate * (room.rt60_ms / 1000))));
    const wet = lin(room.wet_db ?? -20);
    const pre = Math.round(((room.predelay_ms ?? 6) / 1000) * rate);
    const sgn = [1, -1, 1, -1];
    for (let i = 0; i < n; i++) {
      const src = i - pre >= 0 && i - pre < L.length ? (L[i - pre] + R[i - pre]) * 0.5 : 0;
      const y = bufs.map((b, k) => b[ptr[k]]);
      for (let k = 0; k < 4; k++) lp[k] = (1 - damp) * y[k] + damp * lp[k];
      const v = lp.map((z, k) => z * g[k]);
      const half = (v[0] + v[1] + v[2] + v[3]) * 0.5;
      for (let k = 0; k < 4; k++) bufs[k][ptr[k]] = src * 0.5 * sgn[k] + (v[k] - half);
      for (let k = 0; k < 4; k++) ptr[k] = (ptr[k] + 1) % delays[k];
      outL[i] += wet * 0.5 * (y[0] + y[1] - y[2] - y[3]);
      outR[i] += wet * 0.5 * (y[0] - y[1] + y[2] - y[3]);
    }
  }
  return { L: outL, R: outR };
}

// 소리 하나의 시드: 레시피 시드와 소리 ID 의 32비트 해시(레시피의 키 순서·--only 와 무관)
export function soundSeed(recipeSeed, id) {
  return fnv1a(`${recipeSeed ?? 1}:${id}`);
}

export function renderSound(id, sound, rate, baseSeed) {
  const events = expandEvents(sound.events, baseSeed);
  let total = 0;
  const parts = events.map((ev, i) => {
    const at = Math.round(((ev.at ?? 0) / 1000) * rate);
    const r = renderEvent(ev, rate, (baseSeed + i * 7919 + 13) >>> 0);
    total = Math.max(total, at + r.L.length);
    return { at, ...r };
  });
  let L = new Float64Array(total);
  let R = new Float64Array(total);
  for (const p of parts) for (let i = 0; i < p.L.length; i++) { L[p.at + i] += p.L[i]; R[p.at + i] += p.R[i]; }
  for (const e of sound.eq ?? []) { filterInPlace(L, rate, e.type, hz(e.f), e.q ?? Math.SQRT1_2, e.g ?? 0); filterInPlace(R, rate, e.type, hz(e.f), e.q ?? Math.SQRT1_2, e.g ?? 0); }
  if (sound.width) ({ L, R } = applyWidth(L, R, sound.width));
  if (sound.room) ({ L, R } = applyRoom(L, R, rate, sound.room));
  filterInPlace(L, rate, 'hp', 20, 0.7071);
  filterInPlace(R, rate, 'hp', 20, 0.7071);

  let peak = 0;
  for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  if (peak === 0) throw new Error(`${id}: 소리가 비었습니다`);
  const floor = peak * lin(sound.trim_db ?? -64);
  let end = L.length;
  while (end > 1 && Math.abs(L[end - 1]) < floor && Math.abs(R[end - 1]) < floor) end--;
  const fade = Math.min(end, nSamples(sound.fade_ms ?? 12, rate));
  end = Math.min(L.length, end + fade);
  L = L.slice(0, end);
  R = R.slice(0, end);
  const head = Math.min(L.length, 4);
  for (let i = 0; i < head; i++) { const w = smoothstep(i / head); L[i] *= w; R[i] *= w; }
  for (let i = 0; i < fade; i++) {
    const w = 0.5 + 0.5 * Math.cos((Math.PI * (i + 1)) / fade); // 끝 표본은 정확히 0
    const idx = L.length - fade + i;
    L[idx] *= w;
    R[idx] *= w;
  }

  const ld = loudness200([L, R], rate, 200, { speaker: true });
  let gain = lin((sound.lufs ?? -20) - ld);
  const cap = lin(sound.tp_db ?? -1.5);
  const tp = Math.max(truePeak(L), truePeak(R)) * gain;
  let limited = false;
  if (tp > cap) { gain *= cap / tp; limited = true; }
  for (let i = 0; i < L.length; i++) { L[i] *= gain; R[i] *= gain; }
  return { L, R, limited };
}

// 변형 풀: 같은 레시피의 이벤트 인덱스별 패치(음 높이는 격자 안에서, 리듬·판 크기·시드만 바꾼다)
export function expandVariants(id, sound) {
  const out = [[id, sound]];
  for (const v of sound.variants ?? []) {
    const s = JSON.parse(JSON.stringify(sound));
    delete s.variants;
    for (const [idx, patch] of Object.entries(v.replace ?? {})) Object.assign(s.events[Number(idx)], patch);
    s.math = v.math ?? s.math;
    if (v.expect) s.expect = v.expect;
    else if (s.expect) {
      const generic = { ...s.expect };
      for (const key of ['partials', 'ratios', 'f0', 'windows', 'lattice_peaks', 'pulse_hz']) delete generic[key];
      s.expect = generic;
    }
    out.push([`${id}${v.suffix}`, s]);
  }
  return out;
}

function describe(sound) {
  if (sound.math) return sound.math;
  return sound.events.map((e) => e.model).join(' + ');
}

// Godot 가 만든 .wav.import 가 있으면 무손실(PCM16, compress/mode=0) 로 바로잡는다. 없으면 false
export function ensureLossless(slug, id) {
  const file = path.join(ROOT, 'projects', slug, 'game', 'assets', 'audio', `${id}.wav.import`);
  if (!existsSync(file)) return false;
  const text = readFileSync(file, 'utf8');
  if (!/^compress\/mode=\d+[ \t\r]*$/m.test(text)) return false; // 임포트 형식을 모르면 조용히 통과시키지 않는다
  if (/^compress\/mode=0[ \t\r]*$/m.test(text)) return true;
  writeFileSync(file, text.replace(/^compress\/mode=\d+/m, 'compress/mode=0'));
  return true;
}

function usage() {
  console.error('사용법: node tools/dev/sfx-math.mjs make <레시피 json> <출력 폴더> [--register <slug>] [--only <id,id>]');
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isMain) {
  // 라이브러리로 불러왔을 때는 명령줄을 돌리지 않는다
} else if (command === 'make') {
  const args = [...rest];
  const take = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return null;
    const value = args[i + 1] ?? '';
    args.splice(i, 2);
    return value;
  };
  const slug = take('--register');
  const onlyRaw = take('--only');
  if (slug === '' || onlyRaw === '') usage();
  const only = onlyRaw ? onlyRaw.split(',') : null;
  const [recipeFile, outDir] = args;
  if (!recipeFile || !outDir) usage();
  const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
  const rate = recipe.rate ?? 44100;
  mkdirSync(outDir, { recursive: true });
  let code = 0;
  let rendered = 0;
  for (const [baseId, baseSound] of Object.entries(recipe.sounds)) {
    for (const [id, sound] of expandVariants(baseId, baseSound)) {
      if (only && !only.includes(id)) continue;
      rendered++;
      const seed = soundSeed(recipe.seed, id);
      const { L, R, limited } = renderSound(id, sound, rate, seed);
      const file = path.resolve(outDir, `${id}.wav`);
      writeWavPcm16(file, [L, R], rate, { ditherSeed: fnv1a(`dither:${recipe.seed ?? 1}:${id}`) });
      const back = readWav(file);
      const ld = loudness200(back.channels, rate, 200, { speaker: true });
      const tp = Math.max(truePeak(back.channels[0]), truePeak(back.channels[1]));
      const info = { id, file, length_ms: Math.round((L.length / rate) * 1000 * 10) / 10, lufs200: Math.round(ld * 100) / 100, true_peak_db: Math.round(db(tp) * 100) / 100, tp_limited: limited };
      const source = `합성 tools/dev/sfx-math.mjs ${rate}Hz 16bit stereo ${info.length_ms}ms: ${describe(sound)}`.slice(0, 240);
      console.log(JSON.stringify({ ...info, source }));
      if (slug) {
        const r = spawnSync(process.execPath, ['tools/audio.mjs', 'add', slug, id, file, '--source', source, '--license', recipe.license ?? DEFAULT_LICENSE], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
        if (r.status !== 0) { console.error(`FAIL register ${id}: ${r.stderr || r.stdout}`); code = 1; }
        else if (!ensureLossless(slug, id)) console.error(`WARN ${id}: .wav.import 가 아직 없습니다. Godot 임포트(--import) 뒤 같은 명령을 다시 실행해 무손실(compress/mode=0)로 고정하세요`);
      }
    }
  }
  if (rendered === 0) { console.error('만들 소리가 없습니다(--only 가 레시피의 소리·변형 ID 와 맞지 않음)'); code = 2; }
  process.exitCode = code;
} else usage();
