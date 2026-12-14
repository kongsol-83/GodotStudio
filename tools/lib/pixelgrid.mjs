import { fail } from './cli.mjs';
import { parseCsv } from './csv.mjs';

export const ALPHA_THRESHOLD = 128;
const MIN_PERIOD = 2.2;
const MAX_PERIOD = 48;
const HARMONIC_SHARE = 0.65;
const SPACING_SPAN = 3;
const INSET_FROM = 4;
const AXIS_TOLERANCE = 1.15;
const PART_TOLERANCE = 0.06;
const SQUARE_WITHIN = 1.05;
const RUN_EDGE = 24;
const RUN_MIN = 3;
const RUN_MAX = 96;
const MODES = ['sprite', 'cover'];
const ANCHORS = ['center', 'bottom'];

export function makeImage(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function thresholdAlpha(img, threshold = ALPHA_THRESHOLD) {
  const out = makeImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] < threshold) continue;
    out.data[i] = img.data[i];
    out.data[i + 1] = img.data[i + 1];
    out.data[i + 2] = img.data[i + 2];
    out.data[i + 3] = 255;
  }
  return out;
}

export function usedRect(img) {
  let x0 = img.width;
  let y0 = img.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export function coverRect(width, height, ratioW, ratioH) {
  let w = width;
  let h = Math.round((width * ratioH) / ratioW);
  if (h > height) {
    h = height;
    w = Math.round((height * ratioW) / ratioH);
  }
  w = Math.max(1, Math.min(width, w));
  h = Math.max(1, Math.min(height, h));
  return { x: Math.floor((width - w) / 2), y: Math.floor((height - h) / 2), width: w, height: h };
}

export function crop(img, rect) {
  const out = makeImage(rect.width, rect.height);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.y + y) * img.width + rect.x) * 4;
    out.data.set(img.data.subarray(from, from + rect.width * 4), y * rect.width * 4);
  }
  return out;
}

export function edgeProfile(img, axis) {
  const { width, height, data } = img;
  const along = axis === 'x' ? width : height;
  const across = axis === 'x' ? height : width;
  const step = (axis === 'x' ? 1 : width) * 4;
  const profile = new Float64Array(along);
  for (let j = 0; j < across; j++) {
    for (let i = 1; i < along; i++) {
      const at = (axis === 'x' ? j * width + i : i * width + j) * 4;
      const before = at - step;
      profile[i] += Math.abs(data[at] - data[before]) + Math.abs(data[at + 1] - data[before + 1]) + Math.abs(data[at + 2] - data[before + 2]) + Math.abs(data[at + 3] - data[before + 3]);
    }
  }
  return profile;
}

function spectrum(profile) {
  const n = profile.length;
  // 실루엣처럼 큰 가장자리 몇 개가 주기를 정하지 않게 제곱근으로 눌러 작은 가장자리도 같이 세게 한다
  const flat = Float64Array.from(profile, Math.sqrt);
  let mean = 0;
  for (const v of flat) mean += v;
  mean /= n;
  const windowed = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const weight = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n);
    windowed[i] = (flat[i] - mean) * weight;
    total += flat[i] * weight;
  }
  // 돌려주는 값은 그 주기의 격자에 실린 가장자리의 몫이다(0~1). 길이가 다른 두 축을 같은 눈금으로 견준다
  return (frequency) => {
    let re = 0;
    let im = 0;
    const w = 2 * Math.PI * frequency;
    for (let i = 0; i < n; i++) {
      re += windowed[i] * Math.cos(w * i);
      im += windowed[i] * Math.sin(w * i);
    }
    return Math.hypot(re, im) / total;
  };
}

// 이웃한 봉우리 사이 거리의 중앙값. 칸은 이것의 몇 배를 넘지 않는다. 물체의 윤곽이 만드는 긴 굴곡을 칸으로 잡지 않게 훑을 범위를 여기서 끊는다
function peakSpacing(profile) {
  const n = profile.length;
  let mean = 0;
  for (const v of profile) mean += v;
  mean /= n;
  const gaps = [];
  let last = -1;
  for (let i = 1; i < n; i++) {
    if (profile[i] <= mean || profile[i] <= profile[i - 1] || (i + 1 < n && profile[i] < profile[i + 1])) continue;
    if (last >= 0) gaps.push(i - last);
    last = i;
  }
  if (gaps.length < 3) return null;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

function peakNear(magnitude, center, halfWidth, step) {
  let best = { frequency: center, value: magnitude(center) };
  for (let f = center - halfWidth; f <= center + halfWidth; f += step) {
    if (f <= 0) continue;
    const value = magnitude(f);
    if (value > best.value) best = { frequency: f, value };
  }
  return best;
}

// 두 축의 칸은 몇 % 만 다르다. 한 축만 보면 작은 그림에서 칸의 절반이나 무늬를 칸으로 잡으므로, 두 축의 스펙트럼을 같은 주기 근처에서 더해 주기를 고르고 축마다 다듬는다
function jointPeriods(profiles) {
  const axes = [];
  let longest = MAX_PERIOD;
  profiles.forEach((profile, axis) => {
    if (profile.length / 4 <= MIN_PERIOD * 2 || !profile.some((v) => v > 0)) return;
    const spacing = peakSpacing(profile);
    longest = Math.min(longest, profile.length / 4, spacing ? spacing * SPACING_SPAN : MAX_PERIOD);
    axes.push({ axis, n: profile.length, at: spectrum(profile) });
  });
  if (!axes.length || longest <= MIN_PERIOD) return null;
  const step = 1 / (4 * Math.max(...axes.map((a) => a.n)));
  const first = 1 / longest;
  const count = Math.floor((1 / MIN_PERIOD - first) / step) + 1;
  for (const a of axes) a.values = Float64Array.from({ length: count }, (_, k) => a.at(first + k * step));
  const reach = (k) => Math.round(((first + k * step) * (AXIS_TOLERANCE - 1)) / 2 / step);
  const peak = (a, k) => {
    let top = k;
    for (let i = Math.max(0, k - reach(k)); i <= Math.min(count - 1, k + reach(k)); i++) if (a.values[i] > a.values[top]) top = i;
    return top;
  };
  const joint = (k) => axes.reduce((sum, a) => sum + a.values[peak(a, k)], 0);
  let best = 0;
  for (let k = 1; k < count; k++) if (joint(k) > joint(best)) best = k;
  // 가장자리가 날카롭거나 칸 안에 번진 띠가 있으면 칸의 1/2, 1/3 에도 비슷한 높이의 봉우리가 선다. 배수 자리에 그만한 봉우리가 있으면 긴 쪽이 칸이다
  let chosen = best;
  for (const multiple of [2, 3, 4]) {
    const k = Math.round(((first + best * step) / multiple - first) / step);
    if (k < 0) break;
    if (joint(k) >= joint(best) * HARMONIC_SHARE) chosen = k;
  }
  const found = [];
  for (const a of axes) {
    const frequency = first + peak(a, chosen) * step;
    const fine = peakNear(a.at, frequency, step, step / 32);
    found[a.axis] = { period: 1 / fine.frequency, score: Math.round(fine.value * 100) / 100 };
  }
  return profiles.map((_, i) => found[i] ?? found.find(Boolean));
}

// 한 줄에서 색이 바뀌는 자리 사이의 거리 가운데 가장 흔한 값. 외곽선의 굵기에 가깝다. 칸을 못 믿을 때 눈으로 잴 값의 어림으로 낸다
export function commonRun(img, axis) {
  const { width, height, data } = img;
  const along = axis === 'x' ? width : height;
  const across = axis === 'x' ? height : width;
  const step = (axis === 'x' ? 1 : width) * 4;
  const counts = new Float64Array(RUN_MAX + 2);
  const diffs = new Float64Array(along + 1);
  for (let j = 0; j < across; j++) {
    for (let i = 1; i < along; i++) {
      const at = (axis === 'x' ? j * width + i : i * width + j) * 4;
      const before = at - step;
      diffs[i] = Math.abs(data[at] - data[before]) + Math.abs(data[at + 1] - data[before + 1]) + Math.abs(data[at + 2] - data[before + 2]) + Math.abs(data[at + 3] - data[before + 3]);
    }
    let last = -1;
    for (let i = 1; i < along; i++) {
      if (diffs[i] < RUN_EDGE || diffs[i] <= diffs[i - 1] || diffs[i] < diffs[i + 1]) continue;
      if (last >= 0 && i - last <= RUN_MAX) counts[i - last]++;
      last = i;
    }
  }
  let top = 0;
  const around = (d) => counts[d - 1] + counts[d] + counts[d + 1];
  for (let d = RUN_MIN; d <= RUN_MAX; d++) if (!top || around(d) > around(top)) top = d;
  return around(top) > 0 ? top : null;
}

// 그림 전체에서 찾은 값을 반쪽 넷(위, 아래, 왼쪽, 오른쪽)에서 따로 찾은 값과 대 본다. 물체 하나짜리 그림과 작은 그림은 반쪽마다 다른 값이 나오고, 그때의 값은 절반이나 엉뚱한 주기일 때가 많았다.
// 믿을 수 있으면 reliable 이 true 다. 두 축의 차이가 SQUARE_WITHIN 을 넘으면 그림의 비율이 눌리지 않게 두 축의 기하평균 하나를 쓴다
export function findCell(img) {
  const whole = jointPeriods([edgeProfile(img, 'x'), edgeProfile(img, 'y')]);
  if (!whole) fail('픽셀 한 칸의 크기를 못 찾았습니다. 그림이 너무 작거나 색이 한 가지입니다. --cell <화소> 로 주세요');
  const [x, y] = whole;
  const halfW = img.width >> 1;
  const halfH = img.height >> 1;
  const halves = [
    [x, edgeProfile(crop(img, { x: 0, y: 0, width: img.width, height: halfH }), 'x')],
    [x, edgeProfile(crop(img, { x: 0, y: halfH, width: img.width, height: img.height - halfH }), 'x')],
    [y, edgeProfile(crop(img, { x: 0, y: 0, width: halfW, height: img.height }), 'y')],
    [y, edgeProfile(crop(img, { x: halfW, y: 0, width: img.width - halfW, height: img.height }), 'y')],
  ];
  const round = (v) => Math.round(v * 100) / 100;
  const parts = halves.map(([, profile]) => jointPeriods([profile])?.[0].period ?? null);
  const reliable = parts.every((part, i) => part !== null && Math.abs(part / halves[i][0].period - 1) <= PART_TOLERANCE);
  const mean = Math.sqrt(x.period * y.period);
  const square = Math.max(x.period, y.period) / Math.min(x.period, y.period) > SQUARE_WITHIN;
  const runs = { x: commonRun(img, 'x'), y: commonRun(img, 'y') };
  const candidates = [...new Set([mean, ...parts.filter((v) => v !== null), runs.x, runs.y].filter((v) => v !== null).map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b);
  return {
    x: square ? mean : x.period,
    y: square ? mean : y.period,
    score: { x: x.score, y: y.score },
    reliable,
    measured: { x: round(x.period), y: round(y.period), halves: parts.map((v) => (v === null ? null : round(v))), runs },
    candidates,
  };
}

export function cellDoubt(found) {
  const { measured } = found;
  const halves = measured.halves.map((v) => v ?? '못 찾음').join(', ');
  return `칸 크기를 믿을 만하게 못 찾았습니다. 그림 전체에서는 가로 ${measured.x}, 세로 ${measured.y} 인데 반쪽(위, 아래, 왼쪽, 오른쪽)에서는 ${halves} 입니다. 가장 흔한 선 굵기는 가로 ${measured.runs.x ?? '?'}, 세로 ${measured.runs.y ?? '?'} 화소입니다. 원본을 키워 외곽선이나 계단 한 단의 화소 수를 재서 --cell <화소> 로 주세요. 후보: ${found.candidates.join(', ')}`;
}

export function gridLines(profile, period) {
  const n = profile.length;
  if (n < 2 || period >= n) return [0, n];
  let mean = 0;
  for (const v of profile) mean += v;
  mean /= n;
  const radius = period / 3;
  // 번진 가장자리는 두세 화소에 걸친 턱이 된다. 이웃까지 더한 값으로 비교해 턱의 가운데를 고른다
  const spread = (i) => profile[i] + (i > 1 ? profile[i - 1] : 0) + (i + 1 < n ? profile[i + 1] : 0);
  const stronger = (i, than) => than < 0 || spread(i) > spread(than) || (spread(i) === spread(than) && profile[i] > profile[than]);
  const snap = (expected) => {
    let at = -1;
    for (let i = Math.max(1, Math.ceil(expected - radius)); i <= Math.min(n - 1, Math.floor(expected + radius)); i++) {
      if (stronger(i, at)) at = i;
    }
    return at >= 0 && profile[at] > mean ? at : expected;
  };
  let seed = 1;
  for (let i = 2; i < n; i++) if (stronger(i, seed)) seed = i;
  const lines = [seed];
  for (let e = seed + period; e < n - period / 2; ) {
    const s = snap(e);
    lines.push(s);
    e = s + period;
  }
  for (let e = seed - period; e > period / 2; ) {
    const s = snap(e);
    lines.unshift(s);
    e = s - period;
  }
  if (lines[0] < period / 2) lines.shift();
  if (lines.length && n - lines[lines.length - 1] < period / 2) lines.pop();
  const out = [0];
  for (const line of [...lines, n]) {
    const at = Math.min(n, Math.round(line));
    if (at > out[out.length - 1]) out.push(at);
  }
  return out;
}

export function fitLines(lines, count) {
  const cells = lines.length - 1;
  if (count >= cells) return lines;
  const out = [];
  for (let j = 0; j <= count; j++) out.push(lines[Math.round((j * cells) / count)]);
  return out;
}

export function cellColors(img, xs, ys) {
  const out = makeImage(xs.length - 1, ys.length - 1);
  const counts = new Uint32Array(4096);
  const sums = new Float64Array(4096 * 3);
  const touched = [];
  for (let cy = 0; cy < out.height; cy++) {
    for (let cx = 0; cx < out.width; cx++) {
      let total = 0;
      let clear = 0;
      touched.length = 0;
      // 번짐은 칸의 가장자리에 몰린다. 칸이 넉넉하면 테두리 한 화소를 빼고 센다
      const insetX = xs[cx + 1] - xs[cx] >= INSET_FROM ? 1 : 0;
      const insetY = ys[cy + 1] - ys[cy] >= INSET_FROM ? 1 : 0;
      for (let y = ys[cy] + insetY; y < ys[cy + 1] - insetY; y++) {
        for (let x = xs[cx] + insetX; x < xs[cx + 1] - insetX; x++) {
          const at = (y * img.width + x) * 4;
          total++;
          if (img.data[at + 3] < ALPHA_THRESHOLD) {
            clear++;
            continue;
          }
          const key = ((img.data[at] >> 4) << 8) | ((img.data[at + 1] >> 4) << 4) | (img.data[at + 2] >> 4);
          if (counts[key]++ === 0) touched.push(key);
          sums[key * 3] += img.data[at];
          sums[key * 3 + 1] += img.data[at + 1];
          sums[key * 3 + 2] += img.data[at + 2];
        }
      }
      let top = -1;
      for (const key of touched) if (top < 0 || counts[key] > counts[top]) top = key;
      if (top >= 0 && clear * 2 <= total) {
        const to = (cy * out.width + cx) * 4;
        out.data[to] = Math.round(sums[top * 3] / counts[top]);
        out.data[to + 1] = Math.round(sums[top * 3 + 1] / counts[top]);
        out.data[to + 2] = Math.round(sums[top * 3 + 2] / counts[top]);
        out.data[to + 3] = 255;
      }
      for (const key of touched) {
        counts[key] = 0;
        sums[key * 3] = 0;
        sums[key * 3 + 1] = 0;
        sums[key * 3 + 2] = 0;
      }
    }
  }
  return out;
}

// 칸 격자를 정수배가 아닌 비율로 더 줄인다. 묶인 칸들에서 가장 많은 색을 고르고, 수가 같으면 어두운 쪽을 골라 한 칸 굵기의 외곽선을 남긴다
export function shrinkGrid(grid, width, height) {
  const xs = fitLines(Array.from({ length: grid.width + 1 }, (_, i) => i), width);
  const ys = fitLines(Array.from({ length: grid.height + 1 }, (_, i) => i), height);
  const out = makeImage(xs.length - 1, ys.length - 1);
  for (let cy = 0; cy < out.height; cy++) {
    for (let cx = 0; cx < out.width; cx++) {
      const buckets = new Map();
      let total = 0;
      let clear = 0;
      for (let y = ys[cy]; y < ys[cy + 1]; y++) {
        for (let x = xs[cx]; x < xs[cx + 1]; x++) {
          const at = (y * grid.width + x) * 4;
          total++;
          if (grid.data[at + 3] === 0) {
            clear++;
            continue;
          }
          const key = ((grid.data[at] >> 4) << 8) | ((grid.data[at + 1] >> 4) << 4) | (grid.data[at + 2] >> 4);
          const bucket = buckets.get(key) ?? { count: 0, sum: [0, 0, 0] };
          bucket.count++;
          for (let c = 0; c < 3; c++) bucket.sum[c] += grid.data[at + c];
          buckets.set(key, bucket);
        }
      }
      if (clear * 2 > total) continue;
      let top = null;
      for (const bucket of buckets.values()) {
        bucket.luma = (0.299 * bucket.sum[0] + 0.587 * bucket.sum[1] + 0.114 * bucket.sum[2]) / bucket.count;
        if (!top || bucket.count > top.count || (bucket.count === top.count && bucket.luma < top.luma)) top = bucket;
      }
      const to = (cy * out.width + cx) * 4;
      for (let c = 0; c < 3; c++) out.data[to + c] = Math.round(top.sum[c] / top.count);
      out.data[to + 3] = 255;
    }
  }
  return out;
}

function linear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function oklab(r, g, b) {
  const lr = linear(r);
  const lg = linear(g);
  const lb = linear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

const fromHex = (hex) => [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
const toHex = (rgb) => rgb.map((c) => c.toString(16).padStart(2, '0')).join('');

export function mapToPalette(img, palette) {
  const colors = palette.map(fromHex);
  const labs = colors.map((c) => oklab(...c));
  const cache = new Map();
  const out = makeImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) continue;
    const key = (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
    let nearest = cache.get(key);
    if (nearest === undefined) {
      const lab = oklab(img.data[i], img.data[i + 1], img.data[i + 2]);
      let least = Infinity;
      labs.forEach((p, index) => {
        const d = (p[0] - lab[0]) ** 2 + (p[1] - lab[1]) ** 2 + (p[2] - lab[2]) ** 2;
        if (d < least) {
          least = d;
          nearest = index;
        }
      });
      cache.set(key, nearest);
    }
    out.data[i] = colors[nearest][0];
    out.data[i + 1] = colors[nearest][1];
    out.data[i + 2] = colors[nearest][2];
    out.data[i + 3] = img.data[i + 3];
  }
  return out;
}

export function countColors(img) {
  const seen = new Set();
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] !== 0) seen.add((img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2]);
  }
  return seen.size;
}

export function medianCut(pixels, count) {
  const range = (box) => {
    let widest = { channel: 0, span: -1 };
    for (let channel = 0; channel < 3; channel++) {
      let low = Infinity;
      let high = -Infinity;
      for (const p of box) {
        if (p.lab[channel] < low) low = p.lab[channel];
        if (p.lab[channel] > high) high = p.lab[channel];
      }
      if (high - low > widest.span) widest = { channel, span: high - low };
    }
    return widest;
  };
  const all = pixels.map((rgb) => ({ rgb, lab: oklab(...rgb) }));
  let boxes = all.length ? [{ pixels: all, ...range(all) }] : [];
  while (boxes.length < count) {
    let target = null;
    for (const box of boxes) if (box.span > 0 && (!target || box.span > target.span)) target = box;
    if (!target) break;
    const sorted = [...target.pixels].sort((a, b) => a.lab[target.channel] - b.lab[target.channel]);
    // 같은 색이 두 통으로 갈리지 않게, 가운데에서 가장 가까운 값이 바뀌는 자리에서 가른다
    const value = (i) => sorted[i].lab[target.channel];
    const middle = sorted.length >> 1;
    let half = middle;
    for (let d = 0; d < sorted.length; d++) {
      if (middle - d > 0 && value(middle - d - 1) !== value(middle - d)) {
        half = middle - d;
        break;
      }
      if (middle + d < sorted.length && middle + d > 0 && value(middle + d - 1) !== value(middle + d)) {
        half = middle + d;
        break;
      }
    }
    const parts = [sorted.slice(0, half), sorted.slice(half)];
    boxes = boxes.filter((box) => box !== target).concat(parts.map((part) => ({ pixels: part, ...range(part) })));
  }
  const seen = new Set();
  const out = [];
  for (const box of boxes) {
    const sum = [0, 0, 0];
    for (const p of box.pixels) for (let c = 0; c < 3; c++) sum[c] += p.rgb[c];
    const hex = toHex(sum.map((v) => Math.round(v / box.pixels.length)));
    if (!seen.has(hex)) {
      seen.add(hex);
      out.push(hex);
    }
  }
  return out.sort((a, b) => oklab(...fromHex(a))[0] - oklab(...fromHex(b))[0]);
}

function cellOf(img, given, strict) {
  if (given) return { x: given.x, y: given.y, score: null, reliable: true };
  const found = findCell(img);
  if (strict && !found.reliable) fail(cellDoubt(found));
  return found;
}

export function parseCell(text) {
  const parts = String(text).split('x').map(Number);
  if (parts.length > 2 || parts.some((v) => !Number.isFinite(v) || v < 1)) fail(`--cell 은 1 이상의 화소 수입니다(소수 가능. 축마다 다르면 5.75x5.57): ${text}`);
  return { x: parts[0], y: parts[1] ?? parts[0] };
}

export function extractPalette(src, count, { cell } = {}) {
  let img = thresholdAlpha(src);
  const rect = usedRect(img);
  if (!rect) fail('보이는 화소가 없어 팔레트를 못 뽑습니다');
  img = crop(img, rect);
  // 팔레트는 칸이 조금 어긋나도 색이 거의 같게 나온다. 못 믿는 값이어도 멈추지 않고 부르는 쪽이 알리게 돌려준다
  const found = cellOf(img, cell, false);
  const grid = cellColors(img, gridLines(edgeProfile(img, 'x'), found.x), gridLines(edgeProfile(img, 'y'), found.y));
  const pixels = [];
  for (let i = 0; i < grid.data.length; i += 4) {
    if (grid.data[i + 3] !== 0) pixels.push([grid.data[i], grid.data[i + 1], grid.data[i + 2]]);
  }
  if (!pixels.length) fail('보이는 화소가 없어 팔레트를 못 뽑습니다');
  return { colors: medianCut(pixels, count), cell: found, grid: { width: grid.width, height: grid.height } };
}

export function prepImage(src, { kind, palette = null, cell = null }) {
  let img = thresholdAlpha(src);
  let found;
  if (kind.mode === 'cover') {
    // 칸이 정사각형이 아니어서 상자의 비율은 칸 수로 맞춘다. 칸 크기는 자르기 전의 그림 전체에서 잰다
    found = cellOf(img, cell, true);
    img = crop(img, coverRect(img.width, img.height, kind.width * found.x, kind.height * found.y));
  } else {
    const rect = usedRect(img);
    if (!rect) fail('원본에 보이는 화소가 없습니다');
    img = crop(img, rect);
    found = cellOf(img, cell, true);
  }
  const xs = gridLines(edgeProfile(img, 'x'), found.x);
  const ys = gridLines(edgeProfile(img, 'y'), found.y);
  const grid = { width: xs.length - 1, height: ys.length - 1 };
  let width = Math.min(grid.width, kind.width);
  let height = Math.min(grid.height, kind.height);
  if (kind.mode === 'sprite') {
    const shrink = Math.max(grid.width / kind.width, grid.height / kind.height, 1);
    width = Math.max(1, Math.min(kind.width, Math.round(grid.width / shrink)));
    height = Math.max(1, Math.min(kind.height, Math.round(grid.height / shrink)));
  }
  let image = cellColors(img, xs, ys);
  if (width < grid.width || height < grid.height) image = shrinkGrid(image, width, height);
  if (palette) image = mapToPalette(image, palette);
  return {
    image,
    cell: { x: Math.round(found.x * 100) / 100, y: Math.round(found.y * 100) / 100 },
    score: found.score,
    span: { width: img.width, height: img.height },
    grid,
    shrink: { x: Math.round((grid.width / width) * 100) / 100, y: Math.round((grid.height / height) * 100) / 100 },
    size: { width, height },
    colors: countColors(image),
  };
}

export function parsePalette(text, name = 'palette.hex') {
  const colors = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/^\ufeff/, '').trim();
    if (!line || line.startsWith('#')) return;
    if (!/^[0-9a-f]{6}$/i.test(line)) fail(`${name} ${index + 1}번째 줄이 rrggbb 가 아닙니다: ${line}`);
    colors.push(line.toLowerCase());
  });
  if (!colors.length) fail(`${name} 에 색이 없습니다. 한 줄에 rrggbb 하나를 적으세요(# 으로 시작하는 줄은 설명입니다)`);
  return colors;
}

export function parseKinds(text, name = 'sprite-kinds.csv') {
  const rows = parseCsv(text);
  const header = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const idx = Object.fromEntries(['kind', 'width', 'height', 'mode', 'anchor'].map((h) => [h, header.indexOf(h)]));
  if (Object.values(idx).some((i) => i < 0)) fail(`${name} 의 열이 kind,width,height,mode,anchor 가 아닙니다`);
  return rows.slice(1).map((row) => {
    const kind = { kind: (row[idx.kind] ?? '').trim(), width: Number(row[idx.width]), height: Number(row[idx.height]), mode: (row[idx.mode] ?? '').trim(), anchor: (row[idx.anchor] ?? '').trim() };
    const where = `${name} ${row.line}번째 줄`;
    if (!kind.kind) fail(`${where}: kind 가 비었습니다`);
    if (!Number.isInteger(kind.width) || !Number.isInteger(kind.height) || kind.width < 1 || kind.height < 1) fail(`${where}: width 와 height 는 1 이상의 정수입니다`);
    if (!MODES.includes(kind.mode)) fail(`${where}: mode 는 ${MODES.join(', ')} 중 하나입니다`);
    if (!ANCHORS.includes(kind.anchor)) fail(`${where}: anchor 는 ${ANCHORS.join(', ')} 중 하나입니다`);
    return kind;
  });
}
