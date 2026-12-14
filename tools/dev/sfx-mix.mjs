// 사용법: node tools/dev/sfx-mix.mjs <wav>[:음량 퍼센트[:시작 ms]] ...   효과음 WAV(16비트 PCM) 여럿을 그 음량과 시작 때로 겹쳐 더한 소리의 피크와 피크가 오는 때, 가장 센 100ms 의 RMS 를 낸다. 같은 순간에 나는 소리들이 넘치는지(0dBFS)를 귀 대신 셈으로 볼 때 쓴다. 높이의 흔들림은 넣지 않는다
import { readFileSync } from 'node:fs';

const WINDOW_MS = 100;
const db = (v) => (v > 0 ? Math.round(200 * Math.log10(v)) / 10 : null);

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
      if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error(`${file}: 16비트 PCM 만 읽습니다`);
      const frames = Math.floor(Math.min(size, buf.length - body) / (2 * fmt.channels));
      const samples = new Float64Array(frames);
      for (let i = 0; i < frames; i++) samples[i] = buf.readInt16LE(body + i * fmt.channels * 2) / 32768;
      return { samples, rate: fmt.rate };
    }
    pos = body + size + (size % 2);
  }
  throw new Error(`${file}: data 청크가 없습니다`);
}

const args = process.argv.slice(2);
if (!args.length) {
  console.error('사용법: node tools/dev/sfx-mix.mjs <wav>[:음량 퍼센트[:시작 ms]] ...');
  process.exit(2);
}
const parts = args.map((arg) => {
  const twoNumbers = /^(.*):(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(arg);
  const oneNumber = /^(.*):(\d+(?:\.\d+)?)$/.exec(arg);
  const [file, gain, start] = twoNumbers ? [twoNumbers[1], twoNumbers[2], twoNumbers[3]] : oneNumber ? [oneNumber[1], oneNumber[2], 0] : [arg, 100, 0];
  return { file, gain: Number(gain) / 100, start: Number(start), ...readWav(file) };
});
const rate = parts[0].rate;
if (parts.some((p) => p.rate !== rate)) throw new Error('샘플레이트가 서로 다릅니다');
const total = Math.max(...parts.map((p) => Math.round((p.start / 1000) * rate) + p.samples.length));
const mix = new Float64Array(total);
for (const p of parts) {
  const offset = Math.round((p.start / 1000) * rate);
  for (let i = 0; i < p.samples.length; i++) mix[offset + i] += p.samples[i] * p.gain;
}
let peak = 0;
let peakAt = 0;
const win = Math.min(total, Math.round((WINDOW_MS / 1000) * rate));
let acc = 0;
let loud = 0;
for (let i = 0; i < total; i++) {
  const a = Math.abs(mix[i]);
  if (a > peak) {
    peak = a;
    peakAt = i;
  }
  acc += mix[i] * mix[i];
  if (i >= win) acc -= mix[i - win] * mix[i - win];
  if (i >= win - 1 && acc > loud) loud = acc;
}
console.log(JSON.stringify({
  parts: parts.map((p) => ({ file: p.file, volume_pct: Math.round(p.gain * 100), start_ms: p.start })),
  length_ms: Math.round((total / rate) * 1000),
  peak_db: db(peak),
  peak_at_ms: Math.round((peakAt / rate) * 10000) / 10,
  loud_100ms_db: db(Math.sqrt(loud / win)),
  over: peak >= 1,
}));
