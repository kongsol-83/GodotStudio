import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PHI, TAU, cents, db, fft, fnv1a, hz, loudness200, loudnessIntegrated, readWav, spectralPeaks, truePeak, writeWavPcm16 } from '../tools/lib/dsp.mjs';
import { BAR_BETA, MINNAERT, barModes, contactWeight, expandEvents, plateModes, renderBubble, renderSound, soundSeed } from '../tools/dev/sfx-math.mjs';
import { analyze, nearestLattice, recipeSounds } from '../tools/dev/sfx-analyze.mjs';

const RATE = 44100;
const sine = (f, amp, seconds) => Float64Array.from({ length: Math.round(RATE * seconds) }, (_, i) => amp * Math.sin((TAU * f * i) / RATE));

test('음 높이 식: 12평균율 기준음과 순정 정수비를 곱해 읽는다', () => {
  assert.equal(hz('A4'), 440);
  assert.ok(Math.abs(hz('A5') - 880) < 1e-9);
  assert.ok(Math.abs(hz('A4*3/2') - 660) < 1e-9);
  assert.ok(Math.abs(hz('A5*4/3') - 1173.3333333) < 1e-6);
  assert.ok(Math.abs(hz('A3*3/4*8/9') - 146.6666667) < 1e-6);
  assert.throws(() => hz('H9'));
});

test('FFT: 순수 정현파는 해당 빈에만 에너지가 몰리고 봉우리는 센트 단위로 복원된다', () => {
  const x = sine(1000, 0.5, 0.2);
  const peaks = spectralPeaks(x, RATE, 0, 4096, { count: 1 });
  assert.ok(Math.abs(cents(peaks[0].f / 1000)) < 2);
  assert.ok(Math.abs(peaks[0].db - 20 * Math.log10(0.5)) < 0.5);
  const re = Float64Array.from([1, 0, 0, 0, 0, 0, 0, 0]);
  const im = new Float64Array(8);
  fft(re, im);
  assert.ok(re.every((v) => Math.abs(v - 1) < 1e-12), '임펄스의 스펙트럼은 평탄하다');
});

test('BS.1770 K 가중: 997Hz 만점 정현파는 약 -3.0 LUFS 이다', () => {
  const lufs = loudnessIntegrated([sine(997, 1, 1)], RATE);
  assert.ok(Math.abs(lufs - -3.01) < 0.15, `${lufs}`);
  const quieter = loudnessIntegrated([sine(997, 0.5, 1)], RATE);
  assert.ok(Math.abs(lufs - quieter - 6.02) < 0.02);
});

test('참 피크: 표본 사이로 솟는 정현파 정점을 4배 오버샘플로 잡는다', () => {
  const x = Float64Array.from({ length: 512 }, (_, i) => Math.sin((TAU * 11025 * i) / RATE + Math.PI / 4));
  const sampled = Math.max(...x.map(Math.abs));
  assert.ok(truePeak(x) > sampled + 0.2, `표본 피크 ${sampled} < 참 피크 ${truePeak(x)}`);
  assert.ok(truePeak(x) < 1.03);
});

test('보 모드: β_nL 근의 제곱비가 1 : 2.756 : 5.404 : 8.933 : 13.34', () => {
  const ratios = BAR_BETA.slice(0, 5).map((b) => (b / BAR_BETA[0]) ** 2);
  [1, 2.756, 5.404, 8.933, 13.344].forEach((want, i) => assert.ok(Math.abs(ratios[i] - want) < 0.003, `${i}: ${ratios[i]}`));
  const modes = barModes(0.5);
  assert.equal(modes.length, BAR_BETA.length);
  assert.ok(modes[0].a > 0.5, '중앙 타격에서 기본 모드가 충분히 울린다');
  assert.ok(modes[1].a < 0.01 && modes[3].a < 0.01, '중앙은 2·4차 모드의 마디라 울리지 않는다');
  assert.ok(barModes(0.2)[0].a < 0.15, '0.224L 근처는 기본 모드의 마디다');
});

test('판 모드: (2,2) 모드는 언제나 기본 모드의 정확히 4배이고 비율은 오름차순이다', () => {
  const modes = plateModes(0.8, 3);
  assert.ok(modes.some((m) => Math.abs(m.r - 4) < 1e-9));
  assert.ok(Math.abs(modes[0].r - 1) < 1e-9);
  for (let i = 1; i < modes.length; i++) assert.ok(modes[i].r > modes[i - 1].r);
});

test('반정현 충돌 스펙트럼: 짧은 충돌일수록 높은 주파수를 더 많이 남긴다', () => {
  assert.ok(Math.abs(contactWeight(0, 1) - 1) < 1e-12);
  assert.ok(contactWeight(3000, 0.12) > contactWeight(3000, 1.2));
  assert.ok(Math.abs(contactWeight(500, 1) - Math.PI / 4) < 1e-6, 'x=2fT=1 의 극한값은 π/4');
});

test('미네르트 기포: 반지름 1mm 는 약 3.3kHz, 3mm 는 약 1.1kHz', () => {
  assert.ok(Math.abs(MINNAERT / 0.001 - 3287) < 15);
  assert.ok(Math.abs(MINNAERT / 0.003 - 1096) < 6);
});

test('음 격자: A·B·D·E 순정 비(1, 9/8, 4/3, 3/2)와의 센트 오차를 구한다', () => {
  assert.equal(nearestLattice(880).note, 'A5');
  assert.ok(Math.abs(nearestLattice(hz('A5*4/3')).cents) < 1e-6);
  assert.ok(Math.abs(nearestLattice(hz('A4*9/8')).cents) < 1e-6);
  assert.ok(PHI > 1.618 && PHI < 1.6181);
});

test('레시피 렌더링은 결정론적이고 앞뒤 표본이 0 이며 라우드니스 목표에 닿는다', () => {
  const recipe = JSON.parse(readFileSync(new URL('../projects/crow-hoard/.studio/sfx-src/crow_moments_sfx_v2.json', import.meta.url), 'utf8'));
  const sound = recipe.sounds.sfx_mimic_chime;
  const seed = soundSeed(recipe.seed, 'sfx_mimic_chime');
  const a = renderSound('sfx_mimic_chime', sound, RATE, seed);
  const b = renderSound('sfx_mimic_chime', sound, RATE, seed);
  assert.deepEqual(Array.from(a.L.slice(0, 2000)), Array.from(b.L.slice(0, 2000)));
  assert.equal(a.L.length, b.L.length);
  assert.equal(a.L[0], 0);
  assert.ok(Math.abs(a.L[a.L.length - 1]) < 1e-9);
  const target = loudness200([a.L, a.R], RATE, 200, { speaker: true });
  assert.ok(Math.abs(target - (sound.lufs ?? -20)) < 0.1, `${target}`);
  assert.ok(Math.max(truePeak(a.L), truePeak(a.R)) <= 10 ** (-1.4 / 20));
});

test('레시피 안 모든 음 높이 식은 hz() 로 읽히고 20Hz 보다 높다(격자 소속은 아래 전수 테스트가 맡는다)', () => {
  const recipe = JSON.parse(readFileSync(new URL('../projects/crow-hoard/.studio/sfx-src/crow_moments_sfx_v2.json', import.meta.url), 'utf8'));
  const pitchExprs = [];
  const walk = (v, key = '') => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k));
    else if (typeof v === 'string' && ['f0', 'f', 'f_inf', 'quantize'].includes(key)) pitchExprs.push(v);
    else if (typeof v === 'string' && /^[A-G][#b]?\d(\*|\/|$)/.test(v)) pitchExprs.push(v);
  };
  walk(recipe.sounds);
  assert.ok(pitchExprs.length > 20);
  for (const e of pitchExprs) assert.ok(Number.isFinite(hz(e)) && hz(e) > 20, e);
});


// ---------- 2차 검증(감독 지적 반영): 레시피 전수 순회, 출하 WAV 골든, 시드·왕복, 기포·충돌 수학, 분석기 위양성 ----------
const RECIPE_URL = new URL('../projects/crow-hoard/.studio/sfx-src/crow_moments_sfx_v2.json', import.meta.url);
const AUDIO_DIR = fileURLToPath(new URL('../projects/crow-hoard/game/assets/audio/', import.meta.url));
const loadRecipe = () => JSON.parse(readFileSync(RECIPE_URL, 'utf8'));
const NOTE_RE = /^[A-G][#b]?\d(\s*[*/]\s*[\d.]+)*$/;

// expect 블록은 \"측정 표적\"이라 따로 두고, 소리를 짓는 값(이벤트·eq·room)에 들어간 음 높이 식만 모은다
function collectPitchExprs(sounds) {
  const found = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k !== 'expect' && k !== 'math' && k !== 'role') walk(x, `${path}.${k}`); }
    else if (typeof v === 'string' && NOTE_RE.test(v.trim())) found.push({ path, expr: v });
  };
  walk(sounds, 'sounds');
  return found;
}

test('레시피 전수: 소리를 짓는 모든 음 높이 식이 A·B·D·E 순정 격자 ±1센트 위에 있다', () => {
  const exprs = collectPitchExprs(loadRecipe().sounds);
  assert.ok(exprs.length > 60, `음 높이 식 ${exprs.length}개`);
  const off = exprs.filter(({ expr }) => Math.abs(nearestLattice(hz(expr)).cents) > 1);
  assert.deepEqual(off, [], `격자를 벗어난 식: ${JSON.stringify(off)}`);
});

test('레시피 전수: 숫자 f0 는 맥동(40Hz 미만)이나 물리 모델(기포·판·막)에서만 쓰고 그 밖의 숫자 음높이는 없다', () => {
  const bad = [];
  const walk = (v, path, ctx) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, ctx));
    else if (v && typeof v === 'object') { const c = { ...ctx, model: v.model ?? ctx.model }; for (const [k, x] of Object.entries(v)) { if (k !== 'expect') walk(x, `${path}.${k}`, c); } }
    else if (typeof v === 'number' && /\.(f0|f|f_inf)$/.test(path) && v >= 40 && ctx.model !== 'texture') bad.push(`${path}=${v}`);
  };
  walk(loadRecipe().sounds, 'sounds', {});
  assert.deepEqual(bad, []);
});

// ---------- 출하 WAV 와 레시피 ----------
const shippedIds = () => [...recipeSounds(loadRecipe()).keys()];

test('출하 WAV 전부가 있고, 분석기의 expect 검사를 100% 통과한다', () => {
  const defs = recipeSounds(loadRecipe());
  assert.ok(defs.size >= 25, `출하 WAV 정의가 25개 이상이어야 한다 (현재 ${defs.size}개)`);
  const failures = [];
  for (const [id, def] of defs) {
    const file = `${AUDIO_DIR}${id}.wav`;
    assert.ok(existsSync(file), `${id}.wav 없음`);
    const r = analyze(file, def);
    assert.ok(r.checks.length >= 10, `${id}: 검사 ${r.checks.length}개뿐`);
    for (const c of r.checks) if (!c.ok) failures.push(`${id}: ${c.name} -> ${c.detail}`);
  }
  assert.deepEqual(failures, []);
});

test('골든: 레시피를 다시 합성하면 출하 WAV 와 좌·우 모든 표본이 ±1 LSB 안에서 일치한다(레시피만 고치고 WAV 를 안 만든 상태를 잡는다)', () => {
  const recipe = loadRecipe();
  const dir = mkdtempSync(path.join(tmpdir(), 'sfx-golden-'));
  try {
    for (const [id, def] of recipeSounds(recipe)) {
      const { L, R } = renderSound(id, def, recipe.rate ?? 44100, soundSeed(recipe.seed, id));
      const tmp = path.join(dir, `${id}.wav`);
      writeWavPcm16(tmp, [L, R], recipe.rate ?? 44100, { ditherSeed: fnv1a(`dither:${recipe.seed ?? 1}:${id}`) });
      const a = readWav(tmp);
      const b = readWav(`${AUDIO_DIR}${id}.wav`);
      assert.equal(a.channels[0].length, b.channels[0].length, `${id}: 길이가 다름`);
      let worst = 0;
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < a.channels[ch].length; i++) worst = Math.max(worst, Math.abs(a.channels[ch][i] - b.channels[ch][i]) * 32768);
      assert.ok(worst <= 1.01, `${id}: 최대 표본 차이 ${worst.toFixed(2)} LSB`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('시드: 소리 ID 의 해시로 정해지므로 레시피 키 순서·이벤트 키 순서와 무관하고, 같은 레시피 시드면 ID 마다 다르다', () => {
  const recipe = loadRecipe();
  const id = 'sfx_crow_knock';
  const sound = recipe.sounds[id];
  const reversed = JSON.parse(JSON.stringify(sound, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
  const a = renderSound(id, sound, RATE, soundSeed(recipe.seed, id));
  const b = renderSound(id, reversed, RATE, soundSeed(recipe.seed, id));
  assert.equal(a.L.length, b.L.length);
  for (let i = 0; i < a.L.length; i += 97) assert.ok(Math.abs(a.L[i] - b.L[i]) < 1e-12);
  const ids = shippedIds();
  const seeds = new Set(ids.map((x) => soundSeed(recipe.seed, x)));
  assert.equal(seeds.size, ids.length, `${ids.length} 소리의 시드가 모두 달라야 한다`);
});

test('WAV 왕복: PCM16 로 쓰고 읽으면 TPDF 디더(±1 LSB) 안에서 원래 값이고 앞 48표본은 디더가 없다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sfx-wav-'));
  try {
    const x = Float64Array.from({ length: 4000 }, (_, i) => 0.4 * Math.sin((TAU * 441 * i) / RATE) * Math.min(1, i / 200));
    const file = path.join(dir, 'rt.wav');
    writeWavPcm16(file, [x, x], RATE, { ditherSeed: 5 });
    const back = readWav(file);
    assert.equal(back.rate, RATE);
    assert.equal(back.channels.length, 2);
    let worst = 0;
    for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(back.channels[0][i] - x[i]) * 32768);
    assert.ok(worst <= 2.6, `${worst} (TPDF ±1 LSB + 반올림 0.5 + 32767/32768 스케일 오차)`);
    for (let i = 0; i < 48; i++) assert.ok(Math.abs(back.channels[0][i] * 32768 - Math.round(x[i] * 32767)) < 1e-6, `앞 표본 ${i} 에 디더`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('음 높이 식 오류: 빈 문자열·0 으로 나누기·음수·알 수 없는 음이름은 던진다', () => {
  for (const bad of ['', 'A4/0', 'A4*-2', 'A4*', 'Z9', 0, -440, NaN]) assert.throws(() => hz(bad), undefined, String(bad));
});

// ---------- 기포 · 충돌 수학 ----------
// 영점 교차 사이 반주기마다 순간 주파수 1/(2Δt)를 구해 반주기 최대 진폭으로 가중 평균한다(스펙트럼 창 편향이 없는 \"들리는 평균 주파수\")
function weightedMeanFrequency(x, rate) {
  let last = null;
  let num = 0;
  let den = 0;
  let peak = 0;
  for (let i = 1; i < x.length; i++) {
    peak = Math.max(peak, Math.abs(x[i - 1]));
    if (x[i - 1] <= 0 && x[i] > 0 || x[i - 1] >= 0 && x[i] < 0) {
      const t = i - 1 + x[i - 1] / (x[i - 1] - x[i]);
      if (last !== null) { const dt = t - last; const f = rate / (2 * dt); num += f * peak * dt; den += peak * dt; }
      last = t;
      peak = 0;
    }
  }
  return num / den;
}

test('기포: f 로 지정한 음은 영점 교차 진폭 가중 평균 주파수로 ±12센트 안에서 들린다(상승 chirp 보정)', () => {
  for (const [f, damp] of [['A5', 1], ['A5*4/3', 1], ['A4*3/2', 2], ['A6', 0.5]]) {
    const x = renderBubble({ model: 'bubble', f, damp_mult: damp, dur_ms: 120 }, RATE);
    const got = weightedMeanFrequency(x, RATE);
    assert.ok(Math.abs(cents(got / hz(f))) <= 12, `${f} damp ${damp}: ${got.toFixed(1)}Hz ${cents(got / hz(f)).toFixed(1)}센트`);
  }
});

test('기포: r_mm 로 지정하면 Minnaert 주파수에서 시작하고 감쇠가 클수록 짧다', () => {
  const x = renderBubble({ model: 'bubble', r_mm: 1.5, dur_ms: 80 }, RATE);
  const got = weightedMeanFrequency(x.slice(0, Math.round(RATE * 0.02)), RATE);
  assert.ok(Math.abs(cents(got / ((MINNAERT / 0.0015) * 1.1))) <= 15, `${got}`);
  const slow = renderBubble({ model: 'bubble', f: 'A5', damp_mult: 0.5 }, RATE).length;
  const fast = renderBubble({ model: 'bubble', f: 'A5', damp_mult: 2 }, RATE).length;
  assert.ok(slow > fast);
});

// 한 이벤트 안에서 두 모드의 진폭비를 잰다(다른 모든 인자가 같으므로 접촉 시간만 비를 바꾼다)
function modeAmp(x, f) {
  let re = 0;
  let im = 0;
  const n = x.length;
  for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos((TAU * i) / n); re += w * x[i] * Math.cos((TAU * f * i) / RATE); im -= w * x[i] * Math.sin((TAU * f * i) / RATE); }
  return Math.hypot(re, im);
}

test('접촉 시간: 0.12ms 대 1.2ms 충돌의 고역(6배음) 대 기본음 비가 반정현 스펙트럼 식과 ±1dB 로 맞는다', () => {
  const mk = (contact) => renderSound('t', {
    events: [{ model: 'modal', f0: 'A4', modes: [{ r: 1, a: 1 }, { r: 6, a: 1 }], contact_ms: contact, t60_ms: 3000, damp_exp: 0, dur_ms: 400 }],
    lufs: -20, trim_db: -90, fade_ms: 5,
  }, RATE, 3).L;
  const ratioDb = (x) => db(modeAmp(x.slice(0, Math.round(RATE * 0.3)), hz('A4') * 6) / modeAmp(x.slice(0, Math.round(RATE * 0.3)), hz('A4')));
  const sharp = ratioDb(mk(0.12));
  const soft = ratioDb(mk(1.2));
  const expected = db((contactWeight(hz('A4') * 6, 0.12) / contactWeight(hz('A4'), 0.12)) / (contactWeight(hz('A4') * 6, 1.2) / contactWeight(hz('A4'), 1.2)));
  assert.ok(expected > 3, `식이 예측하는 차이 ${expected}dB 가 너무 작다`);
  assert.ok(Math.abs(sharp - soft - expected) <= 1, `측정 ${(sharp - soft).toFixed(2)}dB, 식 ${expected.toFixed(2)}dB`);
});

// ---------- 분석기 위양성 방지 ----------
test('분석기: 오른쪽 채널에만 있는 시작 클릭, 클리핑, 켜진 채 끝나는 소리를 놓치지 않는다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sfx-an-'));
  try {
    const n = Math.round(RATE * 0.2);
    const env = (i) => Math.sin((Math.PI * i) / n) ** 2;
    const clean = Float64Array.from({ length: n }, (_, i) => 0.3 * env(i) * Math.sin((TAU * 880 * i) / RATE));
    const def = { expect: { length_ms: [100, 400] } };
    const ok = path.join(dir, 'ok.wav');
    writeWavPcm16(ok, [clean, clean], RATE);
    assert.ok(analyze(ok, def).checks.every((c) => c.ok), '깨끗한 소리는 모두 통과해야 한다');

    const click = Float64Array.from(clean);
    click[0] = 0.9;
    const bad = path.join(dir, 'bad.wav');
    writeWavPcm16(bad, [clean, click], RATE, { dither: false });
    const failed = analyze(bad, def).checks.filter((c) => !c.ok).map((c) => c.name);
    assert.ok(failed.some((nme) => nme.includes('앞 표본')), `우채널 시작 클릭을 놓쳤다: ${failed}`);

    const abrupt = Float64Array.from({ length: n }, (_, i) => 0.3 * Math.sin((TAU * 880 * i) / RATE));
    const cut = path.join(dir, 'cut.wav');
    writeWavPcm16(cut, [abrupt, abrupt], RATE);
    assert.ok(analyze(cut, def).checks.some((c) => !c.ok && c.name.includes('끝 표본') || !c.ok && c.name.includes('앞 표본')), '끝이 잘린 소리를 놓쳤다');

    const hot = Float64Array.from(clean, (v) => Math.max(-1, Math.min(1, v * 6)));
    const clipped = path.join(dir, 'hot.wav');
    writeWavPcm16(clipped, [hot, hot], RATE);
    assert.ok(analyze(clipped, def).checks.some((c) => !c.ok && (c.name.includes('클리핑') || c.name.includes('참 피크'))), '클리핑을 놓쳤다');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('음 격자 이름: 옥타브 표기가 과학적 음높이 표기(A4=440)와 맞는다', () => {
  assert.equal(nearestLattice(440).note, 'A4');
  assert.equal(nearestLattice(660).note, 'E5');
  assert.equal(nearestLattice(hz('A5*4/3')).note, 'D6');
  assert.equal(nearestLattice(hz('A4*9/8')).note, 'B4');
  assert.equal(nearestLattice(hz('A3*3/4')).note, 'E3');
  assert.equal(nearestLattice(hz('A3*2/3')).note, 'D3');
});

// ---------- 게임 믹스 정책: sounds.csv 와 출하 파일 레벨 ----------
test('믹스: 각 소리의 실효 레벨(파일 L200 평균 + volume_db)은 -29~-22.5 LUFS 안이고 mimic 4종은 서로 ±1dB 이다', () => {
  const rows = readFileSync(new URL('../projects/crow-hoard/game/data/sounds.csv', import.meta.url), 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const byAsset = new Map(rows.map((c) => [c[1], { vol: Number(c[2]), jitter: Number(c[3]), variants: (c[5] ?? '').split('|').filter(Boolean) }]));
  const mimic = [];
  for (const base of ['crow_purr', 'crow_gulp', 'crow_thud', 'crow_splash', 'crow_knock', 'crow_tap', 'crow_stone', 'mimic_meow', 'mimic_typing', 'mimic_chime', 'mimic_cough']) {
    const row = byAsset.get(`sfx_${base}`);
    assert.ok(row, `sounds.csv 에 ${base} 없음`);
    const files = [`sfx_${base}`, ...row.variants];
    const mean = files.reduce((s, id) => s + analyze(`${AUDIO_DIR}${id}.wav`).lufs200, 0) / files.length;
    const effective = mean + row.vol;
    assert.ok(effective >= -29 && effective <= -22.5, `${base}: 실효 ${effective.toFixed(2)} LUFS`);
    if (base.startsWith('mimic_')) mimic.push(effective);
  }
  assert.ok(Math.max(...mimic) - Math.min(...mimic) <= 1, `mimic 4종 레벨 편차 ${mimic.map((v) => v.toFixed(1))}`);
});

test('믹스: 음정 있는 소리의 pitch_jitter 는 10센트 이하로 격자를 흐리지 않는다', () => {
  const rows = readFileSync(new URL('../projects/crow-hoard/game/data/sounds.csv', import.meta.url), 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  for (const c of rows) {
    if (!['crow_gulp', 'crow_knock', 'crow_tap', 'crow_splash', 'mimic_meow', 'mimic_chime', 'mimic_typing', 'mimic_cough'].includes(c[0])) continue;
    assert.ok(cents(1 + Number(c[3])) <= 10, `${c[0]} 지터 ${cents(1 + Number(c[3])).toFixed(1)}센트`);
  }
});

// 소형 스피커(저역을 못 내는) 청감: 같은 -20 LUFS 로 맞춘 소리라도 저역이 무거운 소리(골골·쿵)는 A 가중으로 훨씬 작게 들린다. 사람이 듣는 실효 A 레벨 편차를 중앙값 ±4dB 안에 가둔다
test('믹스: 실효 A 가중 레벨(변형 평균 A L200 + volume_db)이 11종 중앙값 ±3dB 안이다', () => {
  const rows = readFileSync(new URL('../projects/crow-hoard/game/data/sounds.csv', import.meta.url), 'utf8').trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const byAsset = new Map(rows.map((c) => [c[1], { vol: Number(c[2]), variants: (c[5] ?? '').split('|').filter(Boolean) }]));
  const levels = {};
  for (const base of ['crow_purr', 'crow_gulp', 'crow_thud', 'crow_splash', 'crow_knock', 'crow_tap', 'crow_stone', 'mimic_meow', 'mimic_typing', 'mimic_chime', 'mimic_cough']) {
    const row = byAsset.get(`sfx_${base}`);
    const files = [`sfx_${base}`, ...row.variants];
    levels[base] = files.reduce((s, id) => s + analyze(`${AUDIO_DIR}${id}.wav`).lufs200_a, 0) / files.length + row.vol;
  }
  const sorted = Object.values(levels).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  // 정당한 예외는 없다: 11종 모두 중앙값 ±3dB 안(저역이 무거운 골골·쿵은 volume_db 로 끌어올려 소형 스피커 체감을 맞춘다)
  for (const [name, v] of Object.entries(levels)) assert.ok(Math.abs(v - median) <= 3, `${name}: 실효 A 레벨 ${v.toFixed(1)} (중앙값 ${median.toFixed(1)}, 허용 ±3dB)`);
});

test('기포 양자화: splash·gulp 변형의 모든 기포 평균 주파수가 시드와 무관하게 A·B·D·E 격자 ±1센트 위에 놓인다(출하 시드로 펼친 결과를 직접 잠근다)', () => {
  const recipe = loadRecipe();
  const defs = recipeSounds(recipe);
  let total = 0;
  for (const id of ['sfx_crow_splash', 'sfx_crow_splash_b', 'sfx_crow_splash_c', 'sfx_crow_gulp', 'sfx_crow_gulp_b']) {
    const bubbles = expandEvents(defs.get(id).events, soundSeed(recipe.seed, id)).filter((e) => e.model === 'bubble');
    assert.ok(bubbles.length >= 2, `${id}: 기포 ${bubbles.length}개뿐`);
    for (const e of bubbles) {
      assert.ok(Math.abs(nearestLattice(hz(e.f)).cents) <= 1, `${id}: 기포 ${hz(e.f).toFixed(2)}Hz 가 격자 밖(${nearestLattice(hz(e.f)).cents.toFixed(1)}센트)`);
      total++;
    }
  }
  assert.ok(total >= 30, `기포 ${total}개`);
  for (const seed of [1, 7, 99, 2026]) for (const e of expandEvents(defs.get('sfx_crow_splash').events, seed).filter((x) => x.model === 'bubble')) assert.ok(Math.abs(nearestLattice(hz(e.f)).cents) <= 1, `시드 ${seed}`);
});
