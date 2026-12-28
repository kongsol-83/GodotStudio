// 사용법: node tools/dev/sfx-analyze.mjs <wav 파일 또는 폴더...> [--recipe <레시피 json>] [--png <출력 폴더>] [--brief]
// 합성 소리를 수치로 감사한다. 음 높이는 사람이 귀로 듣지 않고도 "격자에서 몇 센트 벗어났는가"로 검증한다.
//   - 파일 위생(좌·우 채널 각각): 길이, 샘플 피크, 참 피크(8배 오버샘플), 200ms 창 라우드니스(소형 스피커 모델 + K 가중), K 가중 단독·A 가중 라우드니스, 크레스트, DC, 클리핑, 앞뒤 표본, 시작 점프
//   - 포락선: 어택(0.25ms 해상도, 첫 타격만), 피크 뒤 -20dB 까지의 시간
//   - 스펙트럼: 질량 중심(전체 파일 파워), 150Hz 이상 에너지 비, 구간별 봉우리의 Hz, 12평균율 오차, A 순정 격자(A·B·D·E = 1, 9/8, 4/3, 3/2)와의 센트 오차
//   - 스테레오: 좌우 상관 계수
//   - 레시피의 expect 항목(partials, ratios, lattice_peaks, f0, pulse_hz, length_ms, lufs200 ...)을 자동 대조해 통과/실패를 낸다
//   - --png: 로그 주파수 스펙트로그램 + 파형 + 음 격자 겹침(A·B·D·E) + 3x3 접촉 시트
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  cents, db, fft, hann, hz, loudness200, loudnessA200, magnitudeSpectrumDb, nextPow2, readWav, spectralPeaks, truePeak,
} from '../lib/dsp.mjs';
import { encodePng } from '../lib/png.mjs';
import { contourAt, expandEvents, expandVariants } from './sfx-math.mjs';

const LATTICE = [['A', 1, 0], ['B', 9 / 8, 0], ['D', 4 / 3, 1], ['E', 3 / 2, 1]]; // [음이름, 비, 과학적 음높이 표기의 옥타브 보정(C 경계)]
const A_BASE = 55;

export function nearestLattice(f) {
  let best = null;
  for (let oct = 0; oct < 8; oct++) for (const [name, ratio, shift] of LATTICE) {
    const cand = A_BASE * ratio * 2 ** oct;
    const c = cents(f / cand);
    if (!best || Math.abs(c) < Math.abs(best.cents)) best = { note: `${name}${oct + 1 + shift}`, hz: cand, cents: c };
  }
  return best;
}

export function nearestEqualTemperament(f) {
  const midi = 69 + 12 * Math.log2(f / 440);
  const nearest = Math.round(midi);
  return { midi: nearest, cents: (midi - nearest) * 100 };
}

function mono(channels) {
  const n = channels[0].length;
  const m = new Float64Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) m[i] += c[i] / channels.length;
  return m;
}

function correlation(a, b) {
  let sa = 0;
  let sb = 0;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  const n = a.length;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; sab += a[i] * b[i]; saa += a[i] * a[i]; sbb += b[i] * b[i]; }
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  return va <= 0 || vb <= 0 ? 1 : cov / Math.sqrt(va * vb);
}

export function analyze(file, soundDef = null) {
  const expect = soundDef?.expect ?? null;
  const { channels, rate } = readWav(file);
  const n = channels[0].length;
  const m = mono(channels);
  let peak = 0;
  let clip = 0;
  let sumSq = 0;
  for (const c of channels) for (let i = 0; i < n; i++) {
    peak = Math.max(peak, Math.abs(c[i]));
    if (Math.abs(c[i]) >= 32767 / 32768) clip++;
    sumSq += c[i] * c[i];
  }
  const rms = Math.sqrt(sumSq / (n * channels.length));
  const tp = Math.max(...channels.map((c) => truePeak(c)));

  // 어택: 0.25ms 블록 포락선. 온셋(피크의 5%)에서 첫 국소 최대까지 오르는 동안 90% 에 닿는 시간
  const block = Math.max(1, Math.round(rate / 4000));
  const env = [];
  for (let i = 0; i < n; i += block) {
    let p = 0;
    for (let j = i; j < Math.min(n, i + block); j++) p = Math.max(p, Math.abs(m[j]));
    env.push(p);
  }
  const envPeak = Math.max(...env);
  const iPeak = env.indexOf(envPeak);
  const onset = env.findIndex((v) => v >= 0.05 * envPeak);
  let iFirst = Math.max(0, onset);
  const look = 8;
  while (iFirst + look < env.length && Math.max(...env.slice(iFirst + 1, iFirst + 1 + look)) >= env[iFirst]) iFirst++;
  const t90 = onset < 0 ? -1 : env.findIndex((v, idx) => idx >= onset && v >= 0.9 * env[iFirst]);
  let tDecay20 = null;
  for (let i = iPeak; i < env.length; i++) if (env[i] <= 0.1 * envPeak) { tDecay20 = i - iPeak; break; }
  const blockMs = (block / rate) * 1000;
  let jump = 0;
  for (const c of channels) for (let i = 1; i < Math.min(48, n); i++) jump = Math.max(jump, Math.abs(c[i] - c[i - 1]));

  // 전체 파일 파워 스펙트럼: 질량 중심과 저·중역 에너지 비
  let lfE = 0;
  let loE = 0;
  let allE = 0;
  let num = 0;
  let den = 0;
  {
    const big = nextPow2(n * 2);
    const re = new Float64Array(big);
    const im = new Float64Array(big);
    for (let i = 0; i < n; i++) re[i] = m[i];
    fft(re, im);
    for (let k = 1; k < big / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const f = (k * rate) / big;
      allE += p;
      num += f * p;
      den += p;
      if (f < 300) lfE += p;
      if (f < 150) loE += p;
    }
  }
  const centroid = den > 0 ? num / den : 0;

  const windows = expect?.windows ?? [{ name: 'all', ms: [0, (n / rate) * 1000] }];
  const spectra = windows.map((w) => {
    const a = Math.round((w.ms[0] / 1000) * rate);
    const b = Math.min(n, Math.round((w.ms[1] / 1000) * rate));
    const len = Math.max(256, b - a);
    const peaks = spectralPeaks(m, rate, a, len, { floorDb: w.floor_db ?? -58, count: w.count ?? 6, minSepHz: w.min_sep_hz ?? 30, fMin: w.f_min ?? 40 }).map((p) => ({
      f: Math.round(p.f * 100) / 100,
      db: Math.round(p.db * 10) / 10,
      et_cents: Math.round(nearestEqualTemperament(p.f).cents * 10) / 10,
      lattice: nearestLattice(p.f).note,
      lattice_cents: Math.round(nearestLattice(p.f).cents * 10) / 10,
    }));
    return { name: w.name, ms: w.ms, peaks };
  });

  const lufs = loudness200(channels, rate, 200, { speaker: true });
  const result = {
    file: path.basename(file),
    rate,
    channels: channels.length,
    length_ms: Math.round((n / rate) * 100000) / 100,
    peak_db: Math.round(db(peak) * 100) / 100,
    true_peak_db: Math.round(db(tp) * 100) / 100,
    rms_db: Math.round(db(rms) * 100) / 100,
    lufs200: Math.round(lufs * 100) / 100,
    lufs200_k: Math.round(loudness200(channels, rate) * 100) / 100,
    lufs200_a: Math.round(loudnessA200(channels, rate) * 100) / 100,
    crest_db: Math.round((db(peak) - db(rms)) * 100) / 100,
    dc: channels.map((c) => Math.round((c.reduce((s, v) => s + v, 0) / n) * 1e6) / 1e6),
    clipped_samples: clip,
    first_sample_16: channels.map((c) => Math.round(c[0] * 32768)),
    last_sample_16: channels.map((c) => Math.round(c[n - 1] * 32768)),
    start_jump_16: Math.round(jump * 32768),
    attack_ms: t90 >= 0 && onset >= 0 ? Math.round(Math.max(0, t90 - onset) * blockMs * 100) / 100 : null,
    decay20_ms: tDecay20 === null ? null : Math.round(tDecay20 * blockMs),
    centroid_hz: Math.round(centroid),
    lf_ratio: allE > 0 ? Math.round((lfE / allE) * 1000) / 1000 : 0,
    above150_ratio: allE > 0 ? Math.round((1 - loE / allE) * 1000) / 1000 : 0,
    stereo_corr: channels.length > 1 ? Math.round(correlation(channels[0], channels[1]) * 1000) / 1000 : 1,
    spectra,
  };
  result.checks = expect ? runChecks(result, expect, spectra, m, rate, soundDef) : [];
  return result;
}

// YIN 기본 주파수 추정(de Cheveigné 2002). t 를 가운데로 하는 창에서 차분 함수를 누적 평균 정규화하고 문턱 아래 첫 골짜기를 포물선 보간한다
export function yinF0(m, rate, tMs, { win = 768, fMin = 90, threshold = 0.2 } = {}) {
  const center = Math.round((tMs / 1000) * rate);
  const a = Math.max(0, center - (win >> 1));
  const tauMax = Math.min(Math.floor(rate / fMin), Math.floor(m.length - a - win - 1));
  if (tauMax < 8) return null;
  const d = new Float64Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let j = 0; j < win; j++) { const diff = (m[a + j] ?? 0) - (m[a + j + tau] ?? 0); s += diff * diff; }
    d[tau] = s;
  }
  const cm = new Float64Array(tauMax + 1);
  cm[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; cm[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
  let tau = 2;
  for (; tau < tauMax; tau++) if (cm[tau] < threshold) { while (tau + 1 < tauMax && cm[tau + 1] < cm[tau]) tau++; break; }
  if (tau >= tauMax) { tau = cm.indexOf(Math.min(...cm.slice(2))); }
  const x0 = cm[tau - 1];
  const x1 = cm[tau];
  const x2 = cm[Math.min(tauMax, tau + 1)];
  const den = x0 - 2 * x1 + x2;
  const off = den === 0 ? 0 : (0.5 * (x0 - x2)) / den;
  return rate / (tau + off);
}

// 맥동(골골) 빈도: 정류한 포락선의 자기상관 최대 지점
export function pulseRate(m, rate, fLo = 12, fHi = 45) {
  const env = new Float64Array(m.length);
  const a = Math.exp((-2 * Math.PI * 150) / rate);
  let y = 0;
  for (let i = 0; i < m.length; i++) { y = a * y + (1 - a) * Math.abs(m[i]); env[i] = y; }
  const mean = env.reduce((s, v) => s + v, 0) / env.length;
  for (let i = 0; i < env.length; i++) env[i] -= mean;
  let best = 0;
  let bestLag = 0;
  for (let lag = Math.floor(rate / fHi); lag <= Math.floor(rate / fLo); lag++) {
    let s = 0;
    for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    s /= env.length - lag;
    if (s > best) { best = s; bestLag = lag; }
  }
  return bestLag ? rate / bestLag : null;
}

function runChecks(r, expect, spectra, m, rate, soundDef) {
  const out = [];
  const add = (name, ok, detail) => out.push({ name, ok, detail });
  add('stereo 44.1k 16bit', r.channels === 2 && r.rate === 44100, `${r.channels}ch ${r.rate}Hz`);
  add('클리핑 0', r.clipped_samples === 0, `${r.clipped_samples}`);
  add('DC |x|<0.0005', r.dc.every((d) => Math.abs(d) < 0.0005), r.dc.join(','));
  add('앞 표본 0±2LSB(전 채널)', r.first_sample_16.every((v) => Math.abs(v) <= 2), r.first_sample_16.join(','));
  add('끝 표본 0±2LSB(전 채널)', r.last_sample_16.every((v) => Math.abs(v) <= 2), r.last_sample_16.join(','));
  add('시작 48표본 내 최대 점프 <= 0.6 FS(전 채널)', r.start_jump_16 <= 0.6 * 32768, `${r.start_jump_16}`);
  add('참 피크 <= -1.0 dBTP', r.true_peak_db <= -1.0, `${r.true_peak_db}`);
  if (expect.length_ms) add(`길이 ${expect.length_ms[0]}-${expect.length_ms[1]}ms`, r.length_ms >= expect.length_ms[0] && r.length_ms <= expect.length_ms[1], `${r.length_ms}`);
  if (expect.lufs200) add(`LUFS200 ${expect.lufs200[0]}~${expect.lufs200[1]}`, r.lufs200 >= expect.lufs200[0] && r.lufs200 <= expect.lufs200[1], `${r.lufs200}`);
  if (expect.corr_max !== undefined) add(`좌우 상관 <= ${expect.corr_max}`, r.stereo_corr <= expect.corr_max, `${r.stereo_corr}`);
  if (expect.above150_min !== undefined) add(`150Hz 이상 에너지 비율 >= ${expect.above150_min}`, r.above150_ratio >= expect.above150_min, `${r.above150_ratio}`);
  if (expect.a_vs_k_db) {
    const diff = Math.round((r.lufs200_a - r.lufs200_k) * 100) / 100;
    add(`A 가중 - K 가중 라우드니스 ${expect.a_vs_k_db[0]}~${expect.a_vs_k_db[1]}dB`, diff >= expect.a_vs_k_db[0] && diff <= expect.a_vs_k_db[1], `${diff}`);
  }
  if (expect.attack_ms_max !== undefined) add(`어택 <= ${expect.attack_ms_max}ms`, r.attack_ms !== null && r.attack_ms <= expect.attack_ms_max, `${r.attack_ms}`);
  for (const p of expect.partials ?? []) {
    const win = spectra.find((s) => s.name === p.window);
    const target = hz(p.f) * 2 ** ((p.bias_cents ?? 0) / 1200); // bias_cents: 정의(평균 주파수)와 해닝 봉우리 읽기의 알려진 차이(기포 chirp)
    let best = null;
    for (const pk of win?.peaks ?? []) {
      const c = cents(pk.f / target);
      if (!best || Math.abs(c) < Math.abs(best.c)) best = { c, f: pk.f, db: pk.db };
    }
    add(`부분음 ${p.f}${p.bias_cents ? ` +${p.bias_cents}센트 읽기` : ''}(${Math.round(target * 100) / 100}Hz) @${p.window} ±${p.tol_cents}센트`, !!best && Math.abs(best.c) <= p.tol_cents, best ? `${best.f}Hz ${Math.round(best.c * 10) / 10}센트 ${best.db}dB` : '봉우리 없음');
  }
  for (const q of expect.lattice_peaks ?? []) {
    const win = spectra.find((s) => s.name === q.window);
    const top = (win?.peaks ?? []).slice(0, q.top ?? 3);
    const worst = top.reduce((w, pk) => Math.max(w, Math.abs(pk.lattice_cents)), 0);
    add(`격자 봉우리 @${q.window} 상위 ${q.top ?? 3}개 모두 ±${q.tol_cents}센트`, top.length > 0 && worst <= q.tol_cents, top.map((pk) => `${pk.f}Hz(${pk.lattice} ${pk.lattice_cents}c)`).join(' '));
  }
  for (const q of expect.f0 ?? []) {
    const got = yinF0(m, rate, q.t_ms);
    let target;
    if (q.contour_of !== undefined && soundDef) {
      const ev = expandEvents(soundDef.events, 1)[q.contour_of];
      target = contourAt(ev.f0.map(([t, f]) => [t, hz(f)]), q.t_ms - (ev.at ?? 0), 'log');
    } else target = hz(q.f);
    const err = got ? cents(got / target) : NaN;
    add(`f0 ${q.contour_of !== undefined ? `설계 윤곽 ${Math.round(target)}Hz` : q.f} @${q.t_ms}ms ±${q.tol_cents}센트`, Number.isFinite(err) && Math.abs(err) <= q.tol_cents, got ? `${Math.round(got * 10) / 10}Hz ${Math.round(err)}센트` : '추정 실패');
  }
  if (expect.caw_f0 && soundDef) {
    // 까마귀 깍 꼬리(전개된 voice 이벤트 중 caw 표지가 붙은 것)의 시작 직후 f0 가 설계 윤곽을 따르는가
    for (const e of expandEvents(soundDef.events, 1).filter((x) => x.caw)) {
      const tAbs = e.at + expect.caw_f0.t_ms;
      const target = contourAt(e.f0.map(([t, f]) => [t, hz(f)]), expect.caw_f0.t_ms, 'log');
      const got = yinF0(m, rate, tAbs);
      const err = got ? cents(got / target) : NaN;
      add(`깍 f0 ${Math.round(target)}Hz @${tAbs}ms ±${expect.caw_f0.tol_cents}센트`, Number.isFinite(err) && Math.abs(err) <= expect.caw_f0.tol_cents, got ? `${Math.round(got * 10) / 10}Hz ${Math.round(err)}센트` : '추정 실패');
    }
  }
  if (expect.pulse_hz) {
    const pr = pulseRate(m, rate);
    add(`맥동 ${expect.pulse_hz[0]}~${expect.pulse_hz[1]}Hz`, pr !== null && pr >= expect.pulse_hz[0] && pr <= expect.pulse_hz[1], `${pr ? Math.round(pr * 10) / 10 : '-'}`);
  }
  for (const q of expect.ratios ?? []) {
    const win = spectra.find((s) => s.name === q.window);
    const fa = hz(q.a);
    const fb = hz(q.b);
    const near = (target) => (win?.peaks ?? []).reduce((b, pk) => (!b || Math.abs(cents(pk.f / target)) < Math.abs(cents(b.f / target)) ? pk : b), null);
    const pa = near(fa);
    const pb = near(fb);
    const measured = pa && pb ? pb.f / pa.f : NaN;
    const err = cents(measured / (q.ratio ?? fb / fa));
    add(`비율 ${q.a}:${q.b} = ${(q.ratio ?? fb / fa).toFixed(4)} ±${q.tol_cents}센트`, Number.isFinite(err) && Math.abs(err) <= q.tol_cents, `${Math.round(measured * 10000) / 10000} (${Math.round(err * 10) / 10}센트)`);
  }
  return out;
}

// ---------- PNG ----------
const STOPS = [[0, [8, 6, 24]], [0.18, [46, 16, 94]], [0.38, [150, 36, 110]], [0.58, [226, 84, 62]], [0.8, [250, 172, 50]], [1, [255, 246, 190]]];
function ramp(x) {
  const t = Math.min(1, Math.max(0, x));
  for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) {
    const [t0, c0] = STOPS[i - 1];
    const [t1, c1] = STOPS[i];
    const u = (t - t0) / (t1 - t0);
    return c0.map((v, k) => Math.round(v + (c1[k] - v) * u));
  }
  return STOPS[STOPS.length - 1][1];
}

export function renderSpectrogram(file, W = 640, H = 288, waveH = 64) {
  const { channels, rate } = readWav(file);
  const m = mono(channels);
  const n = m.length;
  const win = 1024;
  const w = hann(win);
  const fMin = 40;
  const fMax = 16000;
  const img = new Uint8Array(W * (H + waveH) * 4);
  const set = (x, y, c, a = 1) => {
    if (x < 0 || y < 0 || x >= W || y >= H + waveH) return;
    const i = (y * W + x) * 4;
    img[i] = Math.round(img[i] * (1 - a) + c[0] * a);
    img[i + 1] = Math.round(img[i + 1] * (1 - a) + c[1] * a);
    img[i + 2] = Math.round(img[i + 2] * (1 - a) + c[2] * a);
    img[i + 3] = 255;
  };
  for (let y = 0; y < H + waveH; y++) for (let x = 0; x < W; x++) set(x, y, [8, 6, 24]);
  const mags = [];
  let gmax = 1e-9;
  for (let x = 0; x < W; x++) {
    const center = Math.round(((x + 0.5) / W) * n);
    const re = new Float64Array(win * 2);
    const im = new Float64Array(win * 2);
    for (let i = 0; i < win; i++) { const idx = center - win / 2 + i; re[i] = idx >= 0 && idx < n ? m[idx] * w[i] : 0; }
    fft(re, im);
    const col = new Float64Array(win);
    for (let k = 0; k < win; k++) { col[k] = Math.hypot(re[k], im[k]); gmax = Math.max(gmax, col[k]); }
    mags.push(col);
  }
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const f = fMin * (fMax / fMin) ** (1 - y / (H - 1));
    const k = (f * win * 2) / rate;
    const k0 = Math.floor(k);
    const v = mags[x][Math.min(win - 1, k0)] * (1 - (k - k0)) + mags[x][Math.min(win - 1, k0 + 1)] * (k - k0);
    set(x, y, ramp((db(v / gmax) + 78) / 78));
  }
  for (let oct = 0; oct < 8; oct++) for (const [, ratio] of LATTICE) {
    const f = A_BASE * ratio * 2 ** oct;
    if (f < fMin || f > fMax) continue;
    const y = Math.round((1 - Math.log(f / fMin) / Math.log(fMax / fMin)) * (H - 1));
    for (let x = 0; x < W; x += 3) set(x, y, [80, 230, 220], 0.42);
  }
  for (let ms = 0; ms * rate / 1000 < n; ms += 50) {
    const x = Math.round(((ms * rate) / 1000 / n) * W);
    for (let y = H - 5; y < H; y++) set(x, y, [255, 255, 255], 0.8);
  }
  const mid = H + Math.floor(waveH / 2);
  for (let x = 0; x < W; x++) {
    const a = Math.floor((x / W) * n);
    const b = Math.max(a + 1, Math.floor(((x + 1) / W) * n));
    let lo = 0;
    let hi = 0;
    for (let i = a; i < b && i < n; i++) { lo = Math.min(lo, m[i]); hi = Math.max(hi, m[i]); }
    const y0 = Math.round(mid - hi * (waveH / 2 - 2));
    const y1 = Math.round(mid - lo * (waveH / 2 - 2));
    for (let y = y0; y <= y1; y++) set(x, y, [120, 230, 255]);
  }
  return { width: W, height: H + waveH, data: img };
}

export function contactSheet(images, cols) {
  const cw = images[0].width;
  const ch = images[0].height;
  const rows = Math.ceil(images.length / cols);
  const W = cols * cw + (cols + 1) * 4;
  const H = rows * ch + (rows + 1) * 4;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 2; data[i + 1] = 2; data[i + 2] = 10; data[i + 3] = 255; }
  images.forEach((im, idx) => {
    const ox = 4 + (idx % cols) * (cw + 4);
    const oy = 4 + Math.floor(idx / cols) * (ch + 4);
    for (let y = 0; y < ch; y++) data.set(im.data.subarray(y * cw * 4, (y + 1) * cw * 4), ((oy + y) * W + ox) * 4);
  });
  return { width: W, height: H, data };
}

// 레시피의 모든 소리·변형을 ID → 정의로 펼친다
export function recipeSounds(recipe) {
  const map = new Map();
  for (const [id, sound] of Object.entries(recipe.sounds)) for (const [vid, def] of expandVariants(id, sound)) map.set(vid, def);
  return map;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const recipeFile = flag('--recipe');
  const pngDir = flag('--png');
  const brief = args.includes('--brief');
  const inputs = args.filter((a, i) => !['--recipe', '--png', '--brief'].includes(a) && !['--recipe', '--png'].includes(args[i - 1]));
  if (!inputs.length) { console.error('사용법: node tools/dev/sfx-analyze.mjs <wav|폴더...> [--recipe r.json] [--png 폴더] [--brief]'); process.exit(2); }
  const files = [];
  for (const p of inputs) {
    if (statSync(p).isDirectory()) { for (const f of readdirSync(p).sort()) if (f.endsWith('.wav')) files.push(path.join(p, f)); } else files.push(p);
  }
  const defs = recipeFile ? recipeSounds(JSON.parse(readFileSync(recipeFile, 'utf8'))) : new Map();
  if (pngDir) mkdirSync(pngDir, { recursive: true });
  const sheet = [];
  let failed = 0;
  for (const f of files) {
    const id = path.basename(f, '.wav');
    const r = analyze(f, defs.get(id) ?? null);
    const bad = r.checks.filter((c) => !c.ok);
    failed += bad.length;
    console.log(brief
      ? `${id.padEnd(20)} ${String(r.length_ms).padStart(7)}ms LUFS200 ${String(r.lufs200).padStart(6)} (K ${String(r.lufs200_k).padStart(6)} A ${String(r.lufs200_a).padStart(6)}) TP ${String(r.true_peak_db).padStart(6)} crest ${String(r.crest_db).padStart(5)} attack ${String(r.attack_ms).padStart(5)}ms >150Hz ${String(r.above150_ratio).padStart(5)} corr ${r.stereo_corr} checks ${r.checks.filter((c) => c.ok).length}/${r.checks.length}`
      : JSON.stringify(r));
    if (brief) for (const c of r.checks) if (c.name.includes('부분음') || c.name.includes('f0') || c.name.includes('비율') || c.name.includes('맥동') || c.name.includes('격자') || !c.ok) console.log(`    ${c.ok ? 'ok  ' : 'FAIL'} ${c.name} -> ${c.detail}`);
    for (const c of bad) console.error(`FAIL ${id}: ${c.name} -> ${c.detail}`);
    if (pngDir) {
      const img = renderSpectrogram(f);
      writeFileSync(path.join(pngDir, `${id}.png`), encodePng(img));
      sheet.push(img);
    }
  }
  if (pngDir && sheet.length) writeFileSync(path.join(pngDir, 'sfx_sheet.png'), encodePng(contactSheet(sheet, 3)));
  if (failed) { console.error(`검사 실패 ${failed}건`); process.exitCode = 1; }
}
