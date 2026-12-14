// 사용법: node tools/dev/sfx-synth.mjs make <레시피 json> <출력 폴더> [--register <slug>] | measure <wav 파일...>   레시피대로 효과음 WAV(16비트 모노)를 합성하고 길이, 피크와 피크가 오는 때, RMS, 가장 센 100ms 의 RMS, 앞뒤 무음, 첫 표본과 끝 표본의 값(16비트. 0 에서 멀면 틱이 난다)을 잰다. --register 를 주면 tools/audio.mjs add 로 assets.csv 에 올린다
//
// 레시피: { "rate": 44100, "license": "<라이선스>", "sounds": { "<에셋 ID>": { "rms_db": -16, "peak_db": -3, "layers": [ <겹> ] } } }
// 겹: wave(sine|square|saw|triangle|noise), f0, f1(끝 주파수. 없으면 f0), start, dur, attack, decay(진폭이 1/e 로 주는 시간. 없으면 끝까지 유지), gain, hp, lp, seed. 시간은 전부 ms, 주파수는 Hz
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SILENCE_DB = -50;
const TRIM_DB = -66;
const FADE_OUT_MS = 4;
const LOUD_WINDOW_MS = 100;
const DEFAULT_LICENSE = '자체 합성 (제3자 음원 없음)';

const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
const lin = (d) => 10 ** (d / 20);
const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function biquad(samples, rate, type, cutoff) {
  const w = (2 * Math.PI * Math.min(cutoff, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b1 = (type === 'lp' ? 1 - cos : -(1 + cos)) / a0;
  const b0 = (type === 'lp' ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    samples[i] = y;
  }
}

function renderLayer(layer, rate, index) {
  const n = Math.max(1, Math.round((layer.dur / 1000) * rate));
  const out = new Float64Array(n);
  const f0 = layer.f0 ?? 440;
  const f1 = layer.f1 ?? f0;
  const rand = mulberry32(layer.seed ?? index + 1);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const f = f0 * (f1 / f0) ** t;
    phase += f / rate;
    const p = phase - Math.floor(phase);
    if (layer.wave === 'noise') out[i] = rand() * 2 - 1;
    else if (layer.wave === 'square') out[i] = p < 0.5 ? 1 : -1;
    else if (layer.wave === 'saw') out[i] = 2 * p - 1;
    else if (layer.wave === 'triangle') out[i] = 1 - 4 * Math.abs(p - 0.5);
    else out[i] = Math.sin(2 * Math.PI * p);
  }
  if (layer.hp) biquad(out, rate, 'hp', layer.hp);
  if (layer.lp) biquad(out, rate, 'lp', layer.lp);
  const attack = Math.max(1, Math.round(((layer.attack ?? 2) / 1000) * rate));
  const decay = layer.decay ? (layer.decay / 1000) * rate : 0;
  const gain = layer.gain ?? 1;
  const release = Math.min(n, Math.round((FADE_OUT_MS / 1000) * rate));
  for (let i = 0; i < n; i++) {
    let env = i < attack ? i / attack : 1;
    if (decay && i >= attack) env *= Math.exp(-(i - attack) / decay);
    if (n - 1 - i < release) env *= (n - 1 - i) / release;
    out[i] *= env * gain;
  }
  return out;
}

function describe(layer) {
  const parts = [layer.wave];
  if (layer.wave !== 'noise') parts.push(layer.f1 && layer.f1 !== layer.f0 ? `${layer.f0}~${layer.f1}Hz` : `${layer.f0}Hz`);
  if (layer.hp) parts.push(`hp${layer.hp}`);
  if (layer.lp) parts.push(`lp${layer.lp}`);
  parts.push(`@${layer.start ?? 0}ms`, `${layer.dur}ms`, `a${layer.attack ?? 2}`);
  if (layer.decay) parts.push(`d${layer.decay}`);
  parts.push(`g${layer.gain ?? 1}`);
  if (layer.wave === 'noise') parts.push(`seed${layer.seed ?? '-'}`);
  return parts.join(' ');
}

function measure(samples, rate) {
  const threshold = lin(SILENCE_DB);
  let peak = 0;
  let peakAt = 0;
  let sum = 0;
  let first = -1;
  let last = -1;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) {
      peak = a;
      peakAt = i;
    }
    sum += samples[i] * samples[i];
    if (a >= threshold) {
      if (first < 0) first = i;
      last = i;
    }
  }
  const ms = (count) => round1((count / rate) * 1000);
  const win = Math.min(samples.length, Math.round((LOUD_WINDOW_MS / 1000) * rate));
  let acc = 0;
  let loud = 0;
  for (let i = 0; i < samples.length; i++) {
    acc += samples[i] * samples[i];
    if (i >= win) acc -= samples[i - win] * samples[i - win];
    if (i >= win - 1 && acc > loud) loud = acc;
  }
  return {
    length_ms: ms(samples.length),
    peak_db: round1(db(peak)),
    peak_at_ms: ms(peakAt),
    rms_db: round1(db(Math.sqrt(sum / Math.max(1, samples.length)))),
    loud_100ms_db: round1(db(Math.sqrt(loud / Math.max(1, win)))),
    lead_silence_ms: first < 0 ? null : ms(first),
    tail_silence_ms: last < 0 ? null : ms(samples.length - 1 - last),
    first_sample_16: samples.length ? Math.round(samples[0] * 32768) : null,
    last_sample_16: samples.length ? Math.round(samples[samples.length - 1] * 32768) : null,
  };
}

function renderSound(sound, rate) {
  let total = 0;
  const rendered = sound.layers.map((layer, i) => {
    const data = renderLayer(layer, rate, i);
    const offset = Math.round(((layer.start ?? 0) / 1000) * rate);
    total = Math.max(total, offset + data.length);
    return { data, offset };
  });
  const mix = new Float64Array(total);
  for (const { data, offset } of rendered) for (let i = 0; i < data.length; i++) mix[offset + i] += data[i];

  let peak = 0;
  for (const v of mix) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) throw new Error('소리가 비었습니다');
  const floor = peak * lin(TRIM_DB);
  let end = mix.length;
  while (end > 1 && Math.abs(mix[end - 1]) < floor) end--;
  const fade = Math.round((FADE_OUT_MS / 1000) * rate);
  const cut = mix.subarray(0, Math.min(mix.length, end + fade));
  for (let i = 0; i < Math.min(fade, cut.length); i++) cut[cut.length - 1 - i] *= i / fade;

  let sum = 0;
  for (const v of cut) sum += v * v;
  const rms = Math.sqrt(sum / cut.length);
  let gain = lin(sound.rms_db ?? -16) / rms;
  const cap = lin(sound.peak_db ?? -3);
  if (peak * gain > cap) gain = cap / peak;
  for (let i = 0; i < cut.length; i++) cut[i] *= gain;
  return cut;
}

function writeWav(file, samples, rate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  writeFileSync(file, buf);
}

function readWav(file) {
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
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error(`${file}: 16비트 PCM 만 잽니다`);
      const frames = Math.floor(Math.min(size, buf.length - body) / (2 * fmt.channels));
      const samples = new Float64Array(frames);
      for (let i = 0; i < frames; i++) {
        let peak = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const v = buf.readInt16LE(body + (i * fmt.channels + c) * 2) / 32768;
          if (Math.abs(v) > Math.abs(peak)) peak = v;
        }
        samples[i] = peak;
      }
      return { samples, rate: fmt.rate, channels: fmt.channels };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${file}: data 청크가 없습니다`);
}

function usage() {
  console.error('사용법: node tools/dev/sfx-synth.mjs make <레시피 json> <출력 폴더> [--register <slug>] | measure <wav 파일...>');
  process.exit(2);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'measure') {
  if (!rest.length) usage();
  for (const file of rest) {
    const { samples, rate, channels } = readWav(file);
    console.log(JSON.stringify({ file, rate, channels, ...measure(samples, rate) }));
  }
} else if (command === 'make') {
  const registerAt = rest.indexOf('--register');
  const slug = registerAt >= 0 ? rest[registerAt + 1] : null;
  const [recipeFile, outDir] = rest.filter((_, i) => registerAt < 0 || (i !== registerAt && i !== registerAt + 1));
  if (!recipeFile || !outDir || (registerAt >= 0 && !slug)) usage();
  const recipe = JSON.parse(readFileSync(recipeFile, 'utf8'));
  const rate = recipe.rate ?? 44100;
  mkdirSync(outDir, { recursive: true });
  let code = 0;
  for (const [id, sound] of Object.entries(recipe.sounds)) {
    const samples = renderSound(sound, rate);
    const file = path.resolve(outDir, `${id}.wav`);
    writeWav(file, samples, rate);
    const measured = measure(readWav(file).samples, rate);
    const source = `합성 tools/dev/sfx-synth.mjs ${rate}Hz 16bit mono ${measured.length_ms}ms: ${sound.layers.map(describe).join('; ')}`;
    console.log(JSON.stringify({ id, file, ...measured, source }));
    if (slug) {
      const r = spawnSync(process.execPath, ['tools/audio.mjs', 'add', slug, id, file, '--source', source, '--license', recipe.license ?? DEFAULT_LICENSE], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) {
        console.error(`FAIL register ${id}: ${r.stderr || r.stdout}`);
        code = 1;
      }
    }
  }
  process.exitCode = code;
} else usage();
