#!/usr/bin/env node
// 사용법: node tools/dev/make-habit-smooth-gif.mjs <slug> [form_id...]
/**
 * 단순 프레임 이어붙기가 아닌, 실제 인게임 액션 타이밍(예비동작 → 스냅 가속 → 포물선 도약 → 착지 스쿼시/반동 → 코믹 홀드)과
 * 캐릭터 기존 9프레임(IDLE/WALK/FLY/SLEEP/PECK/HAPPY)을 중간 브리지 프레임으로 엮어 20fps(50ms 틱) 부드러운
 * 픽셀 애니메이션 GIF89a를 생성한다.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { parseCsv } from '../lib/csv.mjs';
import { crop, parsePalette } from '../lib/pixelgrid.mjs';
import { decodePng } from '../lib/png.mjs';
import { requireProject } from '../lib/project.mjs';

const SLUG = process.argv[2] || '';
if (!SLUG) {
  console.error('사용법: node tools/dev/make-habit-smooth-gif.mjs <slug> [form_id...]');
  process.exit(1);
}
const CELL = 128;
const STAGE_W = 176;
const STAGE_H = 176;
const TICK_MS = 50; // 20fps 부드러운 인게임 물리 보간!
const TICK_CS = 5;  // GIF delay = 5 * 10ms = 50ms
const LOOP_TICKS = 48; // 2.4초 완성 액션 사이클!

const FONT = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  'A': ['.#.', '#.#', '###', '#.#', '#.#'],
  'B': ['##.', '#.#', '##.', '#.#', '##.'],
  'C': ['###', '#..', '#..', '#..', '###'],
  'D': ['##.', '#.#', '#.#', '#.#', '##.'],
  'E': ['###', '#..', '##.', '#..', '###'],
  'F': ['###', '#..', '##.', '#..', '#..'],
  'G': ['###', '#..', '#.#', '#.#', '###'],
  'H': ['#.#', '#.#', '###', '#.#', '#.#'],
  'I': ['###', '.#.', '.#.', '.#.', '###'],
  'K': ['#.#', '#.#', '##.', '#.#', '#.#'],
  'L': ['#..', '#..', '#..', '#..', '###'],
  'M': ['#.#', '###', '###', '#.#', '#.#'],
  'N': ['#.#', '###', '###', '###', '#.#'],
  'O': ['###', '#.#', '#.#', '#.#', '###'],
  'P': ['###', '#.#', '###', '#..', '#..'],
  'R': ['##.', '#.#', '##.', '#.#', '#.#'],
  'S': ['###', '#..', '###', '..#', '###'],
  'T': ['###', '.#.', '.#.', '.#.', '.#.'],
  'U': ['#.#', '#.#', '#.#', '#.#', '###'],
  'W': ['#.#', '#.#', '###', '###', '#.#'],
  'Y': ['#.#', '#.#', '.#.', '.#.', '.#.'],
  'Z': ['###', '..#', '.#.', '#..', '###'],
  ' ': ['...', '...', '...', '...', '...'],
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const arc = (t, h) => -Math.round(Math.sin(clamp(t, 0, 1) * Math.PI) * h);

// 10종 버릇 각각을 0.0~1.0 (2.4초, 48틱 @ 20fps) 실제 물리·연기 타임라인으로 정의!
// sprite 키: 'base_0'(IDLE), 'base_blink', 'base_happy', 'base_walk0', 'base_walk1', 'base_fly0', 'base_fly1', 'base_sleep', 'base_peck'
//            또는 신규 전용 30컷 'h03_0'..'h25_2'
const ACTIONS = [
  {
    label: 'H03 BARTER',
    sample(t) {
      // 실제 인게임 연출: 종종걸음 접근 → 동전 공손히 내밀기(호흡 보간) → 반 발 물러나 기대 → 거래 성사 포물선 환호 점프 → 착지 쿠션
      if (t < 0.14) {
        const u = t / 0.14;
        return { sp: u < 0.5 ? 'base_walk0' : 'base_walk1', dx: lerp(-12, 6, easeOut(u)), dy: arc((u * 2) % 1, 3), tilt: 2 };
      }
      if (t < 0.42) {
        const u = (t - 0.14) / 0.28;
        const bob = Math.sin(u * Math.PI * 2) * 1.5;
        return { sp: 'h03_0', dx: 8 + Math.sin(u * Math.PI) * 3, dy: 0, tilt: 3 + bob, sq: u < 0.15 ? 2 : 0 };
      }
      if (t < 0.66) {
        const u = (t - 0.42) / 0.24;
        return { sp: 'h03_1', dx: lerp(8, -2, easeInOut(Math.min(1, u * 1.6))), dy: arc(Math.max(0, (u - 0.4) / 0.6), 3), tilt: -1 };
      }
      if (t < 0.72) {
        // 도약 전 예비 웅크림(Anticipation!)
        return { sp: 'h03_1', dx: -2, dy: 0, sq: 2, tilt: 1 };
      }
      if (t < 0.90) {
        const u = (t - 0.72) / 0.18;
        return { sp: 'h03_2', dx: lerp(-2, 0, u), dy: arc(u, 15), tilt: Math.sin(u * Math.PI * 2) * 3 };
      }
      const u = (t - 0.90) / 0.10;
      return { sp: u < 0.6 ? 'h03_2' : 'base_happy', dx: 0, dy: 0, sq: u < 0.45 ? 2 : 0 };
    },
  },
  {
    label: 'H04 WAIT',
    sample(t) {
      // 실제 인게임 연출: 꼿꼿 정지 → 미세 부들부들 가속 → 유혹에 못 이겨 쓱 쏠림(침 뚝!) → 급제동 헉! → 완주 대점프 착지
      if (t < 0.34) {
        const u = t / 0.34;
        const vib = u > 0.2 ? Math.round(Math.sin(u * Math.PI * 10) * (1.2 + u * 1.8)) : 0;
        return { sp: 'h04_0', dx: vib, dy: 0, sq: (u > 0.75) ? 2 : 0, tilt: vib * 0.6 };
      }
      if (t < 0.62) {
        const u = (t - 0.34) / 0.28;
        const lean = easeOut(Math.min(1, u * 1.5));
        return { sp: 'h04_1', dx: lerp(0, 11, lean), dy: Math.sin(u * Math.PI * 3) * -1.2, tilt: lerp(0, 5, lean) };
      }
      if (t < 0.72) {
        // 참아야 해! 급제동 반동 + 도약 웅크림
        const u = (t - 0.62) / 0.10;
        return { sp: 'h04_0', dx: lerp(11, -3, easeOut(u)), dy: arc(u, 5), tilt: -4, sq: u > 0.6 ? 2 : 0 };
      }
      if (t < 0.92) {
        const u = (t - 0.72) / 0.20;
        return { sp: 'h04_2', dx: lerp(-3, 0, u), dy: arc(u, 17), tilt: Math.sin(u * Math.PI) * 2 };
      }
      const u = (t - 0.92) / 0.08;
      return { sp: 'h04_2', dx: 0, dy: 0, sq: u < 0.5 ? 2 : 0 };
    },
  },
  {
    label: 'H09 CORNER',
    sample(t) {
      // 실제 인게임 연출: 삐져서 총총 구석 이동 → 벽 보고 쭈글(한숨 호흡 홀드) → 찔끔 움찔 → 어깨 너머 눈치 힐끔 홀드 → 다시 휙 벽!
      if (t < 0.20) {
        const u = t / 0.20;
        return { sp: 'h09_0', dx: lerp(8, -10, easeInOut(u)), dy: arc((u * 2) % 1, 3), tilt: -2 };
      }
      if (t < 0.52) {
        const u = (t - 0.20) / 0.32;
        const sigh = u > 0.45 && u < 0.65 ? 2 : 0;
        return { sp: 'h09_1', dx: -10, dy: 0, sq: (u < 0.12 || sigh > 0) ? 2 : 0, tilt: -1 };
      }
      if (t < 0.56) {
        // 움찔 예비동작
        return { sp: 'h09_1', dx: -9, dy: -2, tilt: 1 };
      }
      if (t < 0.84) {
        const u = (t - 0.56) / 0.28;
        const pop = u < 0.18 ? arc(u / 0.18, 4) : 0;
        return { sp: 'h09_2', dx: lerp(-9, -6, easeOut(Math.min(1, u * 3))), dy: pop, tilt: 2 };
      }
      // 들킬라 다시 휙 벽 보기!
      const u = (t - 0.84) / 0.16;
      return { sp: 'h09_1', dx: lerp(-6, -10, easeOut(Math.min(1, u * 2.5))), dy: arc(Math.min(1, u * 2), 3), sq: u > 0.4 && u < 0.7 ? 2 : 0 };
    },
  },
  {
    label: 'H11 NUZZLE',
    sample(t) {
      // 실제 인게임 연출: 총총 다가오기 → 고개 푹 숙여 정수리 배달 → 부비부비 리듬 2회 → 쓰담 완료 황홀 폴짝 → 쿠션 착지
      if (t < 0.16) {
        const u = t / 0.16;
        return { sp: u < 0.5 ? 'base_walk0' : 'base_walk1', dx: lerp(-10, 4, easeOut(u)), dy: arc((u * 2) % 1, 3), tilt: 2 };
      }
      if (t < 0.36) {
        const u = (t - 0.16) / 0.20;
        return { sp: 'h11_0', dx: lerp(4, 10, easeInOut(u)), dy: 0, tilt: lerp(2, 5, u), sq: u > 0.7 ? 2 : 0 };
      }
      if (t < 0.70) {
        const u = (t - 0.36) / 0.34;
        const rub = Math.sin(u * Math.PI * 4) * 2.5;
        return { sp: 'h11_1', dx: 12 + rub, dy: 0, tilt: 5 + rub * 0.6, sq: (Math.sin(u * Math.PI * 4) > 0.3) ? 2 : 0 };
      }
      if (t < 0.90) {
        const u = (t - 0.70) / 0.20;
        return { sp: 'h11_2', dx: lerp(12, 4, easeOut(u)), dy: arc(u, 11), tilt: lerp(2, -1, u) };
      }
      const u = (t - 0.90) / 0.10;
      return { sp: 'h11_2', dx: 4, dy: 0, sq: u < 0.5 ? 2 : 0 };
    },
  },
  {
    label: 'H12 DIZZY',
    sample(t) {
      // 실제 인게임 연출: 좌우 과장 비틀거림(사인파!) → 철푸덕 쓰러짐(쿠션) → 기절 척 홀드 → 실눈 슬쩍 훔쳐보기 홀드 → 들킬라 도로 기절 척!
      if (t < 0.32) {
        const u = t / 0.32;
        const sway = Math.sin(u * Math.PI * 2);
        return { sp: 'h12_0', dx: sway * 11, dy: -Math.abs(sway) * 4, flip: sway > 0.15, tilt: sway * 5 };
      }
      if (t < 0.54) {
        const u = (t - 0.32) / 0.22;
        return { sp: 'h12_1', dx: lerp(4, 0, easeOut(Math.min(1, u * 3))), dy: 0, sq: u < 0.28 ? 2 : 0 };
      }
      if (t < 0.86) {
        const u = (t - 0.54) / 0.32;
        const micro = Math.sin(u * Math.PI * 2) * 1.0;
        return { sp: 'h12_2', dx: 0, dy: micro < -0.5 ? -1 : 0, tilt: micro };
      }
      const u = (t - 0.86) / 0.14;
      return { sp: 'h12_1', dx: 0, dy: 0, sq: u < 0.4 ? 2 : 0 };
    },
  },
  {
    label: 'H14 FETCH',
    sample(t) {
      // 실제 인게임 연출: 사냥 웅크림(예비 꼬리/몸 떨림) → 고속 포물선 비행 대시(단추 물고!) → 브레이크 착지 스쿼시 → 뿌듯 배달 폴짝!
      if (t < 0.24) {
        const u = t / 0.24;
        const coil = easeInOut(u);
        return { sp: 'h14_0', dx: lerp(-6, -15, coil), dy: 0, sq: u > 0.45 ? 2 : 0, tilt: lerp(0, -4, coil) };
      }
      if (t < 0.56) {
        const u = (t - 0.24) / 0.32;
        return { sp: 'h14_1', dx: lerp(-14, 13, easeOut(u)), dy: arc(u, 16), tilt: lerp(6, 2, u) };
      }
      if (t < 0.68) {
        const u = (t - 0.56) / 0.12;
        return { sp: 'h14_2', dx: lerp(13, 8, easeOut(u)), dy: 0, sq: u < 0.6 ? 2 : 0, tilt: lerp(-3, 0, u) };
      }
      if (t < 0.88) {
        const u = (t - 0.68) / 0.20;
        return { sp: 'h14_2', dx: 8, dy: arc(u, 8), tilt: Math.sin(u * Math.PI) * 2 };
      }
      const u = (t - 0.88) / 0.12;
      return { sp: 'h14_2', dx: 8, dy: 0, sq: u < 0.45 ? 2 : 0 };
    },
  },
  {
    label: 'H18 WINK',
    sample(t) {
      // 실제 인게임 연출: 슬쩍 기대며 '쉿' 윙크 홀드 → 능글맞은 공범 윙크 전환 → 예비 웅크림 → 쾌재 브이 윙크 점프 → 쿠션 착지
      if (t < 0.34) {
        const u = t / 0.34;
        const lean = easeOut(Math.min(1, u * 2.2));
        return { sp: 'h18_0', dx: lerp(0, 8, lean), dy: 0, tilt: lerp(0, 4, lean) };
      }
      if (t < 0.62) {
        const u = (t - 0.34) / 0.28;
        return { sp: 'h18_1', dx: lerp(8, 5, easeInOut(u)), dy: Math.sin(u * Math.PI) * -2, tilt: lerp(3, -1, u) };
      }
      if (t < 0.68) {
        return { sp: 'h18_1', dx: 5, dy: 0, sq: 2 };
      }
      if (t < 0.88) {
        const u = (t - 0.68) / 0.20;
        return { sp: 'h18_2', dx: lerp(5, 2, u), dy: arc(u, 13), tilt: Math.sin(u * Math.PI) * 3 };
      }
      const u = (t - 0.88) / 0.12;
      return { sp: 'h18_2', dx: 2, dy: 0, sq: u < 0.45 ? 2 : 0 };
    },
  },
  {
    label: 'H20 RUNWAY',
    sample(t) {
      // 실제 인게임 연출: 당당한 캣워크 워킹(2보) → 스냅 턴 어깨 너머 포즈 홀드 → 예비 → 쇼스토퍼 피날레 대점프 → 착지 포즈!
      if (t < 0.30) {
        const u = t / 0.30;
        return { sp: 'h20_0', dx: lerp(-12, 6, easeInOut(u)), dy: arc((u * 2) % 1, 4), tilt: lerp(-2, 3, u) };
      }
      if (t < 0.60) {
        const u = (t - 0.30) / 0.30;
        const pop = u < 0.16 ? arc(u / 0.16, 5) : 0;
        return { sp: 'h20_1', dx: lerp(6, 10, easeOut(Math.min(1, u * 2))), dy: pop, tilt: -2 };
      }
      if (t < 0.66) {
        return { sp: 'h20_1', dx: 8, dy: 0, sq: 2 };
      }
      if (t < 0.88) {
        const u = (t - 0.66) / 0.22;
        return { sp: 'h20_2', dx: lerp(8, 0, easeOut(u)), dy: arc(u, 16), tilt: Math.sin(u * Math.PI) * 2 };
      }
      const u = (t - 0.88) / 0.12;
      return { sp: 'h20_2', dx: 0, dy: 0, sq: u < 0.45 ? 2 : 0 };
    },
  },
  {
    label: 'H24 MIME',
    sample(t) {
      // 실제 인게임 연출: 발끝 살금살금 2보 → 과장된 입 뻐끔 무성 외침(파닥 흔들) → 우아한 극장 커튼콜 인사 홀드!
      if (t < 0.32) {
        const u = t / 0.32;
        return { sp: 'h24_0', dx: lerp(-12, 2, easeInOut(u)), dy: -3 + arc((u * 2) % 1, 4), tilt: lerp(-4, 4, u) };
      }
      if (t < 0.64) {
        const u = (t - 0.32) / 0.32;
        const shake = Math.sin(u * Math.PI * 6) * 2.5;
        return { sp: 'h24_1', dx: 4 + shake, dy: -Math.abs(Math.sin(u * Math.PI * 3)) * 5, tilt: shake * 1.2 };
      }
      const u = (t - 0.64) / 0.36;
      const bow = easeOut(Math.min(1, u * 2.0));
      return { sp: 'h24_2', dx: lerp(4, 0, bow), dy: 0, sq: (u > 0.12 && u < 0.45) ? 2 : 0, tilt: lerp(0, 4, bow) };
    },
  },
  {
    label: 'H25 MIMIC',
    sample(t) {
      // 실제 인게임 연출: 3종 성대모사 각각 리듬감 있게 (고양이 냥냥 꾹꾹이 → 폭풍 타자 연타 → 동전 짤랑 좌우 댄스!)
      if (t < 0.34) {
        const u = t / 0.34;
        const purr = Math.sin(u * Math.PI * 3);
        return { sp: 'h25_0', dx: purr * 3, dy: purr > 0 ? -Math.round(purr * 4) : 0, sq: purr < -0.3 ? 2 : 0, tilt: purr * 2 };
      }
      if (t < 0.67) {
        const u = (t - 0.34) / 0.33;
        const tap = Math.sin(u * Math.PI * 10);
        return { sp: 'h25_1', dx: 4 + (tap > 0 ? 2 : 0), dy: tap > 0 ? -3 : 0, sq: tap <= 0 ? 2 : 0, tilt: 3 + tap * 1.5 };
      }
      const u = (t - 0.67) / 0.33;
      const hop = Math.sin(u * Math.PI * 2);
      return { sp: 'h25_2', dx: hop * 9, dy: -Math.abs(hop) * 11, flip: u >= 0.5, tilt: hop * 4 };
    },
  },
];

function hexToRgb(hex) {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function buildGifPalette(paletteHex) {
  const colors = [];
  const map = new Map();
  const add = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    if (map.has(key)) return map.get(key);
    const idx = colors.length;
    colors.push([r, g, b]);
    map.set(key, idx);
    return idx;
  };
  add(0x12, 0x11, 0x2a); // 0
  add(0x1c, 0x1b, 0x37); // 1
  add(0x25, 0x23, 0x48); // 2
  add(0x4d, 0x4b, 0x94); // 3
  add(0x0d, 0x0c, 0x27); // 4
  add(0xf5, 0xf3, 0xf0); // 5
  add(0xfd, 0xd6, 0x36); // 6
  for (const hex of paletteHex) add(...hexToRgb(hex));
  let sizePow = 2;
  while (sizePow < colors.length) sizePow <<= 1;
  while (colors.length < sizePow) colors.push([0, 0, 0]);
  return { colors, map, bits: Math.round(Math.log2(sizePow)) };
}

function nearestIndex(pal, r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const hit = pal.map.get(key);
  if (hit !== undefined) return hit;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < pal.colors.length; i++) {
    const c = pal.colors[i];
    const d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  pal.map.set(key, best);
  return best;
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();
  const bytes = [];
  let bitBuf = 0, bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) { bytes.push(bitBuf & 0xff); bitBuf >>= 8; bitCount -= 8; }
  };
  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 12) | k;
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
    } else {
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clearCode);
        dict = new Map();
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
      }
      prefix = k;
    }
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);
  const out = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    out.push(chunk.length, ...chunk);
  }
  out.push(0x00);
  return Buffer.from(out);
}

function encodeGif(width, height, pal, framesIndices, delayCs) {
  const parts = [];
  const header = Buffer.alloc(13);
  header.write('GIF89a', 0, 'ascii');
  header.writeUInt16LE(width, 6);
  header.writeUInt16LE(height, 8);
  header[10] = 0x80 | ((pal.bits - 1) << 4) | (pal.bits - 1);
  parts.push(header);
  const gct = Buffer.alloc(pal.colors.length * 3);
  for (let i = 0; i < pal.colors.length; i++) {
    gct[i * 3] = pal.colors[i][0]; gct[i * 3 + 1] = pal.colors[i][1]; gct[i * 3 + 2] = pal.colors[i][2];
  }
  parts.push(gct);
  parts.push(Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0'), 0x03, 0x01, 0x00, 0x00, 0x00]));
  const minCodeSize = Math.max(2, pal.bits);
  for (const idxBuf of framesIndices) {
    const gce = Buffer.alloc(8);
    gce[0] = 0x21; gce[1] = 0xf9; gce[2] = 0x04; gce[3] = 0x04;
    gce.writeUInt16LE(delayCs, 4);
    parts.push(gce);
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c; desc.writeUInt16LE(width, 5); desc.writeUInt16LE(height, 7);
    parts.push(desc);
    parts.push(lzwEncode(idxBuf, minCodeSize));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function drawText(buf, w, h, text, x0, y0, sc, colorIdx) {
  let cx = x0;
  for (const ch of text.toUpperCase()) {
    const g = FONT[ch] ?? FONT[' '];
    for (let gy = 0; gy < g.length; gy++) {
      for (let gx = 0; gx < g[gy].length; gx++) {
        if (g[gy][gx] !== '#') continue;
        for (let dy = 0; dy < sc; dy++) for (let dx = 0; dx < sc; dx++) {
          const x = cx + gx * sc + dx, y = y0 + gy * sc + dy;
          if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = colorIdx;
        }
      }
    }
    cx += 4 * sc;
  }
}

function drawShadow(buf, w, h, cx, footY, dy, sq, shadowIdx) {
  const scale = sq ? 1.12 : Math.max(0.60, 1.0 + (dy * 0.5) * 0.045);
  const rx = Math.max(12, Math.round(32 * scale));
  const ry = 3;
  for (let oy = -ry; oy <= ry; oy++) {
    for (let ox = -rx; ox <= rx; ox++) {
      if ((ox * ox) / (rx * rx) + (oy * oy) / ((ry + 1) * (ry + 1)) <= 1.0) {
        const x = cx + ox, y = footY + oy;
        if (x >= 0 && x < w && y >= 0 && y < h) buf[y * w + x] = shadowIdx;
      }
    }
  }
}

function blitSprite(buf, bw, bh, sprite, pal, dstX, dstY, flip, sq, tiltPx, clipX0, clipX1) {
  const sw = sprite.width;
  const sh = sprite.height;
  const ankleY = sh - 16;
  const footY = sh - 4;
  for (let y = 0; y < sh; y++) {
    const sy = sq ? (y > ankleY ? y : y - 2) : y;
    if (sy < 0 || sy >= sh) continue;
    const ty = dstY + y;
    if (ty < 0 || ty >= bh) continue;
    const ratio = clamp((footY - y) / Math.max(1, sh - 16), 0, 1);
    const leanShift = Math.round(tiltPx * ratio);
    for (let x = 0; x < sw; x++) {
      const sx = flip ? sw - 1 - x : x;
      const so = (sy * sw + sx) * 4;
      if (sprite.data[so + 3] < 128) continue;
      const tx = dstX + x + leanShift;
      if (tx < clipX0 || tx >= clipX1 || tx < 0 || tx >= bw) continue;
      buf[ty * bw + tx] = nearestIndex(pal, sprite.data[so], sprite.data[so + 1], sprite.data[so + 2]);
    }
  }
}

function loadFormSprites(p, formId) {
  const sprites = {};
  const atlas = decodePng(readFileSync(path.join(p.game, 'assets', 'images', `hab_${formId}.png`)));
  const names = [
    ['h03_0', 'h03_1', 'h03_2', 'h04_0', 'h04_1', 'h04_2'],
    ['h09_0', 'h09_1', 'h09_2', 'h11_0', 'h11_1', 'h11_2'],
    ['h12_0', 'h12_1', 'h12_2', 'h14_0', 'h14_1', 'h14_2'],
    ['h18_0', 'h18_1', 'h18_2', 'h20_0', 'h20_1', 'h20_2'],
    ['h24_0', 'h24_1', 'h24_2', 'h25_0', 'h25_1', 'h25_2'],
  ];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) {
    sprites[names[r][c]] = crop(atlas, { x: c * CELL, y: r * CELL, width: CELL, height: CELL });
  }
  // 기존 9프레임도 브리지용으로 적재
  const rows = parseCsv(readFileSync(path.join(p.data, 'evolutions.csv'), 'utf8'));
  const hdr = rows[0].map((s) => s.trim());
  const row = rows.slice(1).find((r) => r[hdr.indexOf('id')]?.trim() === formId);
  if (row) {
    const mapCols = {
      base_0: 'asset_0', base_blink: 'asset_1', base_happy: 'asset_2',
      base_walk0: 'asset_walk_0', base_walk1: 'asset_walk_1',
      base_fly0: 'asset_fly_0', base_fly1: 'asset_fly_1',
      base_sleep: 'asset_sleep', base_peck: 'asset_peck',
    };
    for (const [k, col] of Object.entries(mapCols)) {
      const aid = row[hdr.indexOf(col)]?.trim();
      const fp = path.join(p.game, 'assets', 'images', `${aid}.png`);
      if (aid && existsSync(fp)) sprites[k] = decodePng(readFileSync(fp));
    }
  }
  return sprites;
}

function buildSmoothGif(p, formId, pal, outPath) {
  const sprites = loadFormSprites(p, formId);
  const cols = 5, rows = 2;
  const pad = 8, headH = 26;
  const w = cols * STAGE_W + (cols + 1) * pad;
  const h = headH + rows * STAGE_H + (rows + 1) * pad;
  const framesIndices = [];

  for (let f = 0; f < LOOP_TICKS; f++) {
    const t = f / LOOP_TICKS;
    const buf = new Uint8Array(w * h);
    buf.fill(0);
    drawText(buf, w, h, `${formId.replace(/_/g, ' ')}  20FPS SMOOTH ACTION`, 10, 8, 2, 6);
    for (let i = 0; i < ACTIONS.length; i++) {
      const act = ACTIONS[i];
      const gx = i % cols, gy = Math.floor(i / cols);
      const x0 = pad + gx * (STAGE_W + pad);
      const y0 = headH + pad + gy * (STAGE_H + pad);
      const bgIdx = ((gx + gy) % 2 === 0) ? 1 : 2;
      for (let y = y0; y < y0 + STAGE_H; y++) buf.fill(bgIdx, y * w + x0, y * w + x0 + STAGE_W);
      const footY = y0 + STAGE_H - 12;
      buf.fill(3, footY * w + x0 + 6, footY * w + x0 + STAGE_W - 6);
      drawText(buf, w, h, act.label, x0 + 8, y0 + 6, 2, 5);

      const s = act.sample(t);
      const sp = sprites[s.sp] ?? sprites.h03_0;
      const dx = Math.round(s.dx ?? 0);
      const dy = Math.round(s.dy ?? 0);
      const baseX = x0 + Math.floor((STAGE_W - CELL) / 2) + dx;
      const baseY = footY - CELL + 3 + dy;
      drawShadow(buf, w, h, baseX + Math.floor(CELL / 2), footY, dy, Boolean(s.sq), 4);
      blitSprite(buf, w, h, sp, pal, baseX, baseY, Boolean(s.flip), Boolean(s.sq), s.tilt ?? 0, x0 + 2, x0 + STAGE_W - 2);
    }
    framesIndices.push(buf);
  }
  mkdirSync(path.dirname(outPath), { recursive: true });
  const gif = encodeGif(w, h, pal, framesIndices, TICK_CS);
  writeFileSync(outPath, gif);
  return { formId, outPath, width: w, height: h, frames: LOOP_TICKS, fps: 1000 / TICK_MS, bytes: gif.length };
}

const p = requireProject(SLUG);
const pal = buildGifPalette(parsePalette(readFileSync(path.join(p.gdd, 'art', 'palette.hex'), 'utf8')));
const forms = process.argv.slice(2).length ? process.argv.slice(2) : ['evo_01_crow', 't3_oracle'];
const outDir = path.join(p.studio, 'evidence', 'habits');
const results = forms.map((f) => buildSmoothGif(p, f, pal, path.join(outDir, `pilot_${f}_smooth.gif`)));
console.log(JSON.stringify(results, null, 2));
