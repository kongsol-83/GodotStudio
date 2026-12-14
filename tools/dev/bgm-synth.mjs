// 사용법: node tools/dev/bgm-synth.mjs <곡 json> <출력 폴더> [--register <slug>]   곡 json(박자, 트랙, 음표)대로 이음매 없이 되풀이되는 배경음 WAV(16비트 모노, smpl 반복 구간 포함)를 합성하고 길이, 피크, RMS, 이음매의 샘플 차를 잰다. --register 를 주면 tools/audio.mjs add 로 assets.csv 에 올린다
//
// 곡: { "id": "<에셋 ID>", "rate": 22050, "bpm": 96, "beats_per_bar": 4, "bars": 8, "rms_db": -16, "peak_db": -3, "license": "<라이선스>", "tracks": [ <트랙> ] }
// 트랙: name, wave(sine|triangle|square|saw|noise), duty(square 의 폭 0~1), gain, attack(ms), decay(진폭이 1/e 로 주는 ms. 없으면 유지), gate(음표 길이 가운데 울리는 비율), release(ms), bend 와 bend_ms(시작 음 높이의 배율과 그 배율이 풀리는 시간), hp, lp(Hz), seed, notes
// notes: 마디마다 문자열 하나인 배열. 음표는 "<음>:<박>" 을 빈칸으로 잇는다. 음은 C4, F#3, Bb2 처럼 쓰고 화음은 C4+E4+G4, 쉼표는 - 다. 배열이 곡보다 짧으면 길이가 나누어떨어질 때 되풀이한다
// 끝을 넘는 음의 꼬리는 처음으로 돌아가 섞이고 필터도 한 바퀴 돌려 상태를 맞추므로 끝과 처음이 이어진다
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_LICENSE = '자체 합성 (제3자 음원 없음)';
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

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

function pitchHz(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`음 이름을 읽지 못했습니다: ${name}`);
  const midi = (Number(m[3]) + 1) * 12 + SEMITONES[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * 2 ** ((midi - 69) / 12);
}

function parseNotes(track, totalBeats) {
  const tokens = track.notes.join(' ').split(/\s+/).filter(Boolean);
  const once = [];
  let beats = 0;
  for (const token of tokens) {
    const [pitch, len] = token.split(':');
    const dur = Number(len);
    if (!(dur > 0)) throw new Error(`트랙 ${track.name}: 음표 ${token} 의 길이가 없습니다`);
    if (pitch !== '-') once.push({ at: beats, dur, freqs: track.wave === 'noise' ? [0] : pitch.split('+').map(pitchHz) });
    beats += dur;
  }
  const times = totalBeats / beats;
  if (Math.abs(times - Math.round(times)) > 1e-6) throw new Error(`트랙 ${track.name}: 음표의 합 ${beats} 박이 곡 ${totalBeats} 박을 나누지 못합니다`);
  const all = [];
  for (let k = 0; k < Math.round(times); k++) for (const n of once) all.push({ ...n, at: n.at + k * beats });
  return all;
}

function biquadLoop(samples, rate, type, cutoff) {
  const w = (2 * Math.PI * Math.min(cutoff, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  const b1 = (type === 'lp' ? 1 - cos : -(1 + cos)) / a0;
  const b0 = (type === 'lp' ? (1 - cos) / 2 : (1 + cos) / 2) / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  const out = new Float64Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      out[i] = y;
    }
  }
  samples.set(out);
}

function renderTrack(track, song, total, index) {
  const rate = song.rate;
  const perBeat = (60 / song.bpm) * rate;
  const buf = new Float64Array(total);
  const rand = mulberry32(track.seed ?? index + 1);
  const attack = Math.max(1, Math.round(((track.attack ?? 4) / 1000) * rate));
  const decay = track.decay ? (track.decay / 1000) * rate : 0;
  const release = Math.max(1, Math.round(((track.release ?? 30) / 1000) * rate));
  const bend = track.bend ?? 1;
  const bendLen = ((track.bend_ms ?? 30) / 1000) * rate;
  const duty = track.duty ?? 0.5;
  for (const note of parseNotes(track, song.bars * song.beats_per_bar)) {
    const start = Math.round(note.at * perBeat);
    const gate = Math.max(attack, Math.round(note.dur * perBeat * (track.gate ?? 0.9)));
    const scale = 1 / Math.sqrt(note.freqs.length);
    for (const freq of note.freqs) {
      let phase = 0;
      for (let i = 0; i < gate + release; i++) {
        let v;
        if (track.wave === 'noise') v = rand() * 2 - 1;
        else {
          phase += (freq * (1 + (bend - 1) * Math.exp(-i / bendLen))) / rate;
          const p = phase - Math.floor(phase);
          if (track.wave === 'square') v = p < duty ? 1 : -1;
          else if (track.wave === 'saw') v = 2 * p - 1;
          else if (track.wave === 'triangle') v = 1 - 4 * Math.abs(p - 0.5);
          else v = Math.sin(2 * Math.PI * p);
        }
        let env = i < attack ? i / attack : 1;
        if (decay && i >= attack) env *= Math.exp(-(i - attack) / decay);
        if (i >= gate) env *= 1 - (i - gate) / release;
        buf[(start + i) % total] += v * env * scale;
      }
    }
  }
  if (track.hp) biquadLoop(buf, rate, 'hp', track.hp);
  if (track.lp) biquadLoop(buf, rate, 'lp', track.lp);
  const gain = track.gain ?? 1;
  for (let i = 0; i < total; i++) buf[i] *= gain;
  return buf;
}

function writeLoopWav(file, samples, rate) {
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize + 68);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(buf.length - 8, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  let pos = 44 + dataSize;
  buf.write('smpl', pos);
  buf.writeUInt32LE(60, pos + 4);
  buf.writeUInt32LE(Math.round(1e9 / rate), pos + 16);
  buf.writeUInt32LE(60, pos + 20);
  buf.writeUInt32LE(1, pos + 36);
  pos += 44;
  buf.writeUInt32LE(0, pos + 8);
  buf.writeUInt32LE(samples.length - 1, pos + 12);
  writeFileSync(file, buf);
}

function measure(samples, rate) {
  let peak = 0;
  let sum = 0;
  let step = 0;
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
    sum += samples[i] * samples[i];
    if (i > 0) step = Math.max(step, Math.abs(samples[i] - samples[i - 1]));
  }
  return {
    length_sec: Math.round((samples.length / rate) * 100) / 100,
    peak_db: round1(db(peak)),
    rms_db: round1(db(Math.sqrt(sum / samples.length))),
    seam_step_db: round1(db(Math.max(Math.abs(samples[0] - samples[samples.length - 1]), 1 / 65536))),
    max_step_db: round1(db(step)),
  };
}

const args = process.argv.slice(2);
const registerAt = args.indexOf('--register');
const slug = registerAt >= 0 ? args[registerAt + 1] : null;
const [songFile, outDir] = args.filter((_, i) => registerAt < 0 || (i !== registerAt && i !== registerAt + 1));
if (!songFile || !outDir || (registerAt >= 0 && !slug)) {
  console.error('사용법: node tools/dev/bgm-synth.mjs <곡 json> <출력 폴더> [--register <slug>]');
  process.exit(2);
}
const song = JSON.parse(readFileSync(songFile, 'utf8'));
song.rate ??= 22050;
song.beats_per_bar ??= 4;
const total = Math.round(((song.bars * song.beats_per_bar * 60) / song.bpm) * song.rate);
const mix = new Float64Array(total);
song.tracks.forEach((track, i) => {
  const buf = renderTrack(track, song, total, i);
  for (let k = 0; k < total; k++) mix[k] += buf[k];
});
let peak = 0;
let sum = 0;
for (const v of mix) {
  peak = Math.max(peak, Math.abs(v));
  sum += v * v;
}
if (peak === 0) throw new Error('곡이 비었습니다');
let gain = lin(song.rms_db ?? -16) / Math.sqrt(sum / total);
if (peak * gain > lin(song.peak_db ?? -3)) gain = lin(song.peak_db ?? -3) / peak;
const quantized = new Float64Array(total);
for (let i = 0; i < total; i++) quantized[i] = Math.round(mix[i] * gain * 32767) / 32767;
mkdirSync(outDir, { recursive: true });
const file = path.resolve(outDir, `${song.id}.wav`);
writeLoopWav(file, quantized, song.rate);
const tracks = song.tracks.map((t) => `${t.name} ${t.wave}`).join(', ');
const source = `합성 tools/dev/bgm-synth.mjs ${song.rate}Hz 16bit mono ${song.bpm}bpm ${song.bars}마디 반복; 트랙 ${tracks}; 곡 ${path.relative(ROOT, path.resolve(songFile)).replaceAll('\\', '/')}`;
console.log(JSON.stringify({ id: song.id, file, loop: [0, total - 1], ...measure(quantized, song.rate), source }));
if (slug) {
  const r = spawnSync(process.execPath, ['tools/audio.mjs', 'add', slug, song.id, file, '--source', source, '--license', song.license ?? DEFAULT_LICENSE], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) {
    console.error(`FAIL register ${song.id}: ${r.stderr || r.stdout}`);
    process.exitCode = 1;
  }
}
